import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { createMemoryStore } from '../backend/src/db.mjs';
import { createApp } from '../backend/src/router.mjs';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(new URL('../', import.meta.url).pathname);

const PNG_1X1 = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);
const MP4_TINY = Buffer.from('000000206674797069736f6d0000020069736f6d69736f32617663316d703431', 'hex');

async function runCli(scriptRel, args, { cwd, env }) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [path.join(ROOT, scriptRel), ...args], { cwd, env });
    return { code: 0, stdout, stderr };
  } catch (err) {
    return { code: err.code ?? 1, stdout: err.stdout ?? '', stderr: err.stderr ?? '' };
  }
}

test('skill onboarding, free export logging, and Pro ElevenLabs media CLI work against backend', async () => {
  const store = createMemoryStore();
  let imgSeq = 0;
  let capturedVideoBody = null;
  const mockFetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.endsWith('/v1/flows/image') && opts.method === 'POST') {
      imgSeq += 1;
      return new Response(JSON.stringify({ id: `el_cli_img_${imgSeq}`, status: 'pending' }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
    if (u.includes('/v1/flows/image/el_cli_img_')) {
      const id = u.split('/v1/flows/image/')[1];
      return new Response(JSON.stringify({ id, status: 'completed', image_url: `${u.split('/v1/')[0]}/mock.png` }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
    if (u.endsWith('/v1/flows/video') && opts.method === 'POST') {
      capturedVideoBody = JSON.parse(opts.body);
      return new Response(JSON.stringify({ id: 'el_cli_vid_1', status: 'pending' }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
    if (u.includes('/v1/flows/video/el_cli_vid_1')) {
      return new Response(JSON.stringify({ id: 'el_cli_vid_1', status: 'completed', video_url: `${u.split('/v1/')[0]}/mock.mp4` }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
  };

  const app = createApp({
    store,
    config: { jwtSecret: 'cli-test-secret', bootstrapFirstSuperadmin: true },
    fetchFn: mockFetch
  });

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const ch of req) chunks.push(ch);
    const body = Buffer.concat(chunks).toString('utf8');
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    if (u.pathname === '/mock.png') {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(PNG_1X1);
      return;
    }
    if (u.pathname === '/mock.mp4') {
      res.writeHead(200, { 'content-type': 'video/mp4' });
      res.end(MP4_TINY);
      return;
    }
    const out = await app.handleRequest({
      method: req.method,
      path: u.pathname,
      query: Object.fromEntries(u.searchParams.entries()),
      headers: req.headers,
      body
    });
    res.writeHead(out.statusCode, out.headers);
    res.end(out.body);
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const apiUrl = `http://127.0.0.1:${port}`;

  const work = await mkdtemp(path.join(os.tmpdir(), 'fv-cloud-cli-'));
  try {
    const home = path.join(work, 'home');
    await mkdir(home, { recursive: true });
    const env = {
      ...process.env,
      HOME: home,
      XDG_CONFIG_HOME: path.join(home, '.config'),
      FURNITURE_VISUALIZER_BRAND: '',
      FURNITURE_VISUALIZER_ACCOUNT: '',
      FURNITURE_VISUALIZER_OFFLINE: ''
    };

    // Configure brand first
    const logoPath = path.join(work, 'logo.png');
    await writeFile(logoPath, PNG_1X1);
    const brandRes = await runCli('tools/setup.mjs', ['--name', 'Cloud Joinery', '--logo', logoPath], { cwd: work, env });
    assert.equal(brandRes.code, 0);

    // 1. Export without skill connection is blocked cleanly
    const specSrc = path.join(ROOT, 'examples', 'linea.json');
    const outHtml = path.join(work, 'deliverables', 'linea.html');
    const blockedExport = await runCli('tools/export.mjs', ['--reviewed', specSrc, outHtml], { cwd: work, env });
    assert.equal(blockedExport.code, 1);
    assert.match(blockedExport.stderr, /Skill account connection is required/i);

    // 2. Superadmin signs up first and sets ElevenLabs config in store
    const suRes = JSON.parse((await app.handleRequest({
      method: 'POST',
      path: '/v1/auth/signup',
      body: { email: 'admin@cloud.test', password: 'Password123!' }
    })).body);
    await app.handleRequest({
      method: 'PUT',
      path: '/v1/admin/elevenlabs',
      headers: { authorization: `Bearer ${suRes.sessionToken}` },
      body: { apiKey: 'xi_mock_123456', baseUrl: apiUrl, imageModelId: 'gpt-image-2' }
    });

    // 3. Installer user connects via connect.mjs --signup (Free account)
    const connRes = await runCli('tools/connect.mjs', ['--signup', '--api', apiUrl, '--email', 'installer@shop.test', '--password', 'Password123!'], { cwd: work, env });
    assert.equal(connRes.code, 0, connRes.stderr);
    assert.match(connRes.stdout, /FREE/);

    const checkRes = await runCli('tools/connect.mjs', ['--check'], { cwd: work, env });
    assert.equal(checkRes.code, 0);
    assert.match(checkRes.stdout, /installer@shop\.test/);

    // 4. Connected free user exports HTML -> succeeds and sends generation log to backend
    const okExport = await runCli('tools/export.mjs', ['--reviewed', specSrc, outHtml], { cwd: work, env });
    assert.equal(okExport.code, 0, okExport.stderr);
    assert.match(okExport.stdout, /Logged generation \(free\)/);

    const savedAcct = JSON.parse(await readFile(path.join(home, '.config', 'furniture-visualizer', 'account.json'), 'utf8'));
    const logsData = JSON.parse((await app.handleRequest({
      method: 'GET',
      path: '/v1/logs',
      headers: { authorization: `Bearer ${savedAcct.skillToken}` }
    })).body);
    assert.equal(logsData.logs.length, 1);
    assert.equal(logsData.logs[0].eventType, 'export_html');
    assert.equal(logsData.logs[0].projectName, 'Linea sideboard');

    // 5. Free user trying media CLI gets 402 upgrade notice
    const freeMedia = await runCli('tools/media.mjs', ['image', '--style', 'nearMacro', '--ref', logoPath], { cwd: work, env });
    assert.equal(freeMedia.code, 1);
    assert.match(freeMedia.stderr, /Upgrade to Pro/i);

    // 6. User upgrades to Pro, generates 4 style images, picks one, and runs Kling 4.0 Edit video CLI
    await app.handleRequest({
      method: 'POST',
      path: '/v1/billing/upgrade',
      headers: { authorization: `Bearer ${savedAcct.skillToken}` }
    });
    const outAiImg = path.join(work, 'deliverables', 'ai-hero.png');
    const proMedia = await runCli('tools/media.mjs', ['image', '--style', 'nearMacro', '--spec', specSrc, '--ref', logoPath, '--wait', '--out', outAiImg], { cwd: work, env });
    assert.equal(proMedia.code, 0, proMedia.stderr);
    assert.match(proMedia.stdout, /Status: completed/);
    const imgBytes = await readFile(outAiImg);
    assert.equal(imgBytes.length, PNG_1X1.length);

    const stylePrefix = path.join(work, 'deliverables', 'style.png');
    const styleBatchRes = await runCli('tools/media.mjs', ['style-images', '--prompt', 'Warm Nordic oak daylight studio', '--spec', specSrc, '--ref', logoPath, '--wait', '--out', stylePrefix], { cwd: work, env });
    assert.equal(styleBatchRes.code, 0, styleBatchRes.stderr);
    const jobMatches = [...styleBatchRes.stdout.matchAll(/(job_[a-f0-9-]+)/g)].map(m => m[1]);
    assert.equal(jobMatches.length, 4);
    const chosenJobId = jobMatches[2];

    const selectRes = await runCli('tools/media.mjs', ['select-style', '--job', chosenJobId], { cwd: work, env });
    assert.equal(selectRes.code, 0, selectRes.stderr);
    assert.match(selectRes.stdout, /Selected style job/);

    const teaserMp4Path = path.join(work, 'teaser.mp4');
    await writeFile(teaserMp4Path, MP4_TINY);
    const outAiVid = path.join(work, 'deliverables', 'teaser-kling.mp4');
    const vidRes = await runCli('tools/media.mjs', ['video', '--ref-video', teaserMp4Path, '--style-job', chosenJobId, '--spec', specSrc, '--seconds', '5', '--wait', '--out', outAiVid], { cwd: work, env });
    assert.equal(vidRes.code, 0, vidRes.stderr);
    assert.match(vidRes.stdout, /kling-4\.0-edit/);
    assert.match(vidRes.stdout, /Status: completed/);
    const vidBytes = await readFile(outAiVid);
    assert.equal(vidBytes.length, MP4_TINY.length);
    assert.equal(capturedVideoBody.model_id, 'kling-4.0-edit');
    assert.equal(capturedVideoBody.source_video.mime_type, 'video/mp4');
    assert.equal(capturedVideoBody.image_references[0].type, 'generation');
    assert.match(capturedVideoBody.prompt, /CRITICAL: Preserve the original camera path/);

    // 7. Exported HTML embeds apiUrl without leaking secret token by default, and accepts explicit --api-url / --token flags
    const exportedHtml = await readFile(outHtml, 'utf8');
    const embeddedDefault = JSON.parse(exportedHtml.match(/<script id="study-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
    assert.equal(embeddedDefault.cloud.apiUrl, apiUrl);
    assert.equal(embeddedDefault.cloud.token, undefined);
    assert.match(exportedHtml, /connect-src data: blob: https: http:/);

    const outHtmlWithTok = path.join(work, 'deliverables', 'linea-token.html');
    const expTokRes = await runCli(
      'tools/export.mjs',
      ['--reviewed', '--api-url', 'https://cloud.studio.test', '--token', 'fvs_explicit_viewer_tok', specSrc, outHtmlWithTok],
      { cwd: work, env }
    );
    assert.equal(expTokRes.code, 0, expTokRes.stderr);
    const htmlWithTok = await readFile(outHtmlWithTok, 'utf8');
    const embeddedWithTok = JSON.parse(htmlWithTok.match(/<script id="study-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
    assert.deepEqual(embeddedWithTok.cloud, { apiUrl: 'https://cloud.studio.test', token: 'fvs_explicit_viewer_tok' });
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(work, { recursive: true, force: true });
  }
});
