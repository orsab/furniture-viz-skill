import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createFileStore, createMemoryStore } from '../src/db.mjs';
import { createApp } from '../src/router.mjs';
import { ADMIN_STRINGS } from '../src/admin-i18n.mjs';

const PNG_DATA_URI = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const MP4_DATA_URI = 'data:video/mp4;base64,AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDE=';

test('admin portal dictionary has matching non-empty Hebrew & English keys', () => {
  const heKeys = Object.keys(ADMIN_STRINGS.he).sort();
  const enKeys = Object.keys(ADMIN_STRINGS.en).sort();
  assert.deepEqual(heKeys, enKeys);
  for (const key of heKeys) {
    assert.ok(String(ADMIN_STRINGS.he[key]).trim().length > 0, `Empty he key: ${key}`);
    assert.ok(String(ADMIN_STRINGS.en[key]).trim().length > 0, `Empty en key: ${key}`);
  }
});

test('auth, superadmin isolation, free logging, pro upgrade, and Kling 4.0 Edit 2-step flows work end-to-end', async () => {
  const store = createMemoryStore();
  const capturedElevenLabsCalls = [];
  let imgSeq = 100;

  const mockFetch = async (url, opts = {}) => {
    const u = String(url);
    capturedElevenLabsCalls.push({
      url: u,
      method: opts.method || 'GET',
      headers: opts.headers || {},
      body: opts.body ? JSON.parse(opts.body) : null
    });
    if (u.endsWith('/v1/flows/image') && opts.method === 'POST') {
      imgSeq += 1;
      return new Response(JSON.stringify({ id: `el_img_${imgSeq}`, status: 'pending' }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
    if (u.endsWith('/v1/flows/video') && opts.method === 'POST') {
      return new Response(JSON.stringify({ id: 'el_vid_202', status: 'pending' }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
    if (u.includes('/v1/flows/image/el_img_')) {
      const id = u.split('/v1/flows/image/')[1];
      return new Response(JSON.stringify({ id, status: 'succeeded', content_url: `https://cdn.example.test/${id}.png` }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
    if (u.includes('/v1/flows/video/el_vid_202')) {
      return new Response(JSON.stringify({ id: 'el_vid_202', status: 'completed', video_url: 'https://cdn.example.test/teaser.mp4' }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
    return new Response(JSON.stringify({ error: 'Unhandled mock URL' }), { status: 404 });
  };

  const mockVerifyGoogle = async idToken => {
    if (idToken !== 'valid-gmail-id-token') throw new Error('Invalid Google token');
    return { email: 'maker.gmail@gmail.com', name: 'Gmail Maker', sub: 'google-sub-99' };
  };

  const app = createApp({
    store,
    config: { jwtSecret: 'test-jwt-secret', bootstrapFirstSuperadmin: true },
    fetchFn: mockFetch,
    verifyGoogleTokenFn: mockVerifyGoogle
  });

  // 1. Admin UI serves cleanly with Hebrew (RTL) default, mirrored media gallery (no duplicate generation form), switcher, and valid inline JS
  const adminPage = await app.handleRequest({ method: 'GET', path: '/admin' });
  assert.equal(adminPage.statusCode, 200);
  assert.match(adminPage.body, /<html lang="he" dir="rtl">/);
  assert.match(adminPage.body, /Form Study Cloud/);
  assert.match(adminPage.body, /id="lang-he"/);
  assert.match(adminPage.body, /id="lang-en"/);
  assert.match(adminPage.body, /id="jobs-grid"/);
  assert.match(adminPage.body, /id="jobs-kind-filter"/);
  assert.ok(!adminPage.body.includes('id="btn-generate-styles"'));
  assert.ok(!adminPage.body.includes('id="btn-generate-video"'));
  assert.match(adminPage.body, /התחברות/);
  const scriptMatch = adminPage.body.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'Expected inline script block in admin HTML');
  assert.doesNotThrow(() => new Function(scriptMatch[1]));

  // 2. First signup bootstraps as superadmin
  const suRes = await app.handleRequest({
    method: 'POST',
    path: '/v1/auth/signup',
    body: { email: 'owner@studio.com', password: 'Password123!', name: 'Owner' }
  });
  assert.equal(suRes.statusCode, 201);
  const suData = JSON.parse(suRes.body);
  assert.equal(suData.user.role, 'superadmin');
  assert.equal(suData.user.plan, 'pro');
  assert.ok(suData.skillToken.startsWith('fvs_'));

  // 3. Second signup is normal free user
  const u2Res = await app.handleRequest({
    method: 'POST',
    path: '/v1/auth/signup',
    body: { email: 'designer@shop.com', password: 'Password123!', name: 'Designer' }
  });
  assert.equal(u2Res.statusCode, 201);
  const u2Data = JSON.parse(u2Res.body);
  assert.equal(u2Data.user.role, 'user');
  assert.equal(u2Data.user.plan, 'free');
  assert.ok(u2Data.skillToken.startsWith('fvs_'));

  // 4. Third user connects via Gmail / Google ID token
  const gRes = await app.handleRequest({
    method: 'POST',
    path: '/v1/auth/google',
    body: { idToken: 'valid-gmail-id-token' }
  });
  assert.equal(gRes.statusCode, 200);
  const gData = JSON.parse(gRes.body);
  assert.equal(gData.user.email, 'maker.gmail@gmail.com');
  assert.equal(gData.user.authProvider, 'google');
  assert.equal(gData.user.plan, 'free');
  assert.ok(gData.skillToken.startsWith('fvs_'));

  // 5. Free user logs skill generation freely using skillToken
  const logRes = await app.handleRequest({
    method: 'POST',
    path: '/v1/logs',
    headers: { authorization: `Bearer ${u2Data.skillToken}` },
    body: {
      eventType: 'export_html',
      projectName: 'Primary Bedroom Joinery',
      brandName: 'Alkin Studio',
      dimensions: { width: 4250, depth: 1810, height: 2740 },
      partCount: 315,
      jointCount: 24,
      teaserStyle: 'doorCascade',
      teaserSeconds: 12
    }
  });
  assert.equal(logRes.statusCode, 201);

  // User2 can see their log; user3 sees 0 logs and cannot read all users' logs
  const u2Logs = JSON.parse((await app.handleRequest({
    method: 'GET',
    path: '/v1/logs?scope=all',
    headers: { authorization: `Bearer ${u2Data.skillToken}` }
  })).body);
  assert.equal(u2Logs.scope, 'mine');
  assert.equal(u2Logs.logs.length, 1);

  const gLogs = JSON.parse((await app.handleRequest({
    method: 'GET',
    path: '/v1/logs',
    headers: { authorization: `Bearer ${gData.skillToken}` }
  })).body);
  assert.equal(gLogs.logs.length, 0);

  // 6. Strict superadmin isolation: non-superadmin gets 403 even before and after Pro upgrade
  const denyFree = await app.handleRequest({
    method: 'GET',
    path: '/v1/admin/elevenlabs',
    headers: { authorization: `Bearer ${u2Data.sessionToken}` }
  });
  assert.equal(denyFree.statusCode, 403);

  // Free user cannot call Pro AI media endpoints (402 Payment Required)
  const freeMedia = await app.handleRequest({
    method: 'POST',
    path: '/v1/media/image',
    headers: { authorization: `Bearer ${u2Data.skillToken}` },
    body: { style: 'nearMacro', projectName: 'Cabinet' }
  });
  assert.equal(freeMedia.statusCode, 402);

  // 7. Check default ElevenLabs config (kling-4.0-edit + realism prompt), then set secret API key
  const defCfgRes = await app.handleRequest({
    method: 'GET',
    path: '/v1/admin/elevenlabs',
    headers: { authorization: `Bearer ${suData.sessionToken}` }
  });
  assert.equal(defCfgRes.statusCode, 200);
  const defCfg = JSON.parse(defCfgRes.body);
  assert.equal(defCfg.videoModelId, 'kling-4.0-edit');
  assert.match(defCfg.videoEditPrompt, /CRITICAL: Preserve the original camera path/);
  assert.match(defCfg.videoEditPrompt, /Change ONLY visual realism:/);

  const putCfg = await app.handleRequest({
    method: 'PUT',
    path: '/v1/admin/elevenlabs',
    headers: { authorization: `Bearer ${suData.sessionToken}` },
    body: {
      apiKey: 'xi_secret_key_9876543210',
      imageModelId: 'gpt-image-2',
      videoModelId: 'kling-4.0-edit',
      defaultAspectRatio: '16:9',
      defaultDurationSec: 6
    }
  });
  assert.equal(putCfg.statusCode, 200);
  const cfgBody = JSON.parse(putCfg.body);
  assert.equal(cfgBody.hasApiKey, true);
  assert.equal(cfgBody.videoModelId, 'kling-4.0-edit');
  assert.ok(!cfgBody.apiKey);
  assert.match(cfgBody.apiKeyMasked, /^xi_se/);

  // 8. User2 upgrades to Pro, still gets 403 on superadmin ElevenLabs config
  const upg = await app.handleRequest({
    method: 'POST',
    path: '/v1/billing/upgrade',
    headers: { authorization: `Bearer ${u2Data.sessionToken}` }
  });
  assert.equal(upg.statusCode, 200);
  assert.equal(JSON.parse(upg.body).user.plan, 'pro');

  const denyPro = await app.handleRequest({
    method: 'GET',
    path: '/v1/admin/elevenlabs',
    headers: { authorization: `Bearer ${u2Data.sessionToken}` }
  });
  assert.equal(denyPro.statusCode, 403);

  // 9. Pro user uses 2-step Kling 4.0 Edit workflow: 4 style images -> select 1 -> realistic video from ref video + ref image
  const imgRes = await app.handleRequest({
    method: 'POST',
    path: '/v1/media/image',
    headers: { authorization: `Bearer ${u2Data.skillToken}` },
    body: {
      style: 'nearMacro',
      projectName: 'Walnut Vanity Cabinet',
      aspectRatio: '16:9',
      referenceImages: [{ dataUri: PNG_DATA_URI }]
    }
  });
  assert.equal(imgRes.statusCode, 201);
  const imgJob = JSON.parse(imgRes.body).job;
  assert.equal(imgJob.externalGenerationId, 'el_img_101');
  assert.equal(imgJob.referenceCount, 1);

  const imgCall = capturedElevenLabsCalls.find(c => c.url.endsWith('/v1/flows/image'));
  assert.equal(imgCall.headers['xi-api-key'], 'xi_secret_key_9876543210');
  assert.equal(imgCall.body.model_id, 'gpt-image-2');
  assert.equal(imgCall.body.reference_images, undefined);
  assert.equal(imgCall.body.images[0].type, 'inline_base64');

  const pollImg = await app.handleRequest({
    method: 'GET',
    path: `/v1/media/jobs/${encodeURIComponent(imgJob.jobId)}`,
    headers: { authorization: `Bearer ${u2Data.skillToken}` }
  });
  assert.equal(pollImg.statusCode, 200);
  const completedImg = JSON.parse(pollImg.body).job;
  assert.equal(completedImg.status, 'completed');
  assert.equal(completedImg.outputUrl, 'https://cdn.example.test/el_img_101.png');

  // Step 1: generate 4 style images from user's prompt
  const batchRes = await app.handleRequest({
    method: 'POST',
    path: '/v1/media/style-images',
    headers: { authorization: `Bearer ${u2Data.skillToken}` },
    body: {
      style: 'nearMacro',
      projectName: 'Walnut Vanity Cabinet',
      prompt: 'Warm Scandinavian oak grain, brushed brass handles, natural travertine vanity',
      aspectRatio: '16:9',
      referenceImages: [{ dataUri: PNG_DATA_URI }]
    }
  });
  assert.equal(batchRes.statusCode, 201);
  const batchData = JSON.parse(batchRes.body);
  assert.ok(batchData.batchId);
  assert.equal(batchData.jobs.length, 4);
  assert.ok(batchData.jobs.every(j => j.kind === 'style_image' && j.batchId === batchData.batchId && j.selected === false));

  // Select variant #2
  const chosenStyleJob = batchData.jobs[1];
  const selRes = await app.handleRequest({
    method: 'POST',
    path: `/v1/media/style-images/${encodeURIComponent(chosenStyleJob.jobId)}/select`,
    headers: { authorization: `Bearer ${u2Data.skillToken}` },
    body: {}
  });
  assert.equal(selRes.statusCode, 200);
  assert.equal(JSON.parse(selRes.body).job.selected, true);

  // Validation: missing referenceVideo or missing style image returns 400
  const vidMissingVideo = await app.handleRequest({
    method: 'POST',
    path: '/v1/media/video',
    headers: { authorization: `Bearer ${u2Data.skillToken}` },
    body: { projectName: 'Walnut Vanity Cabinet', sourceJobId: chosenStyleJob.jobId }
  });
  assert.equal(vidMissingVideo.statusCode, 400);

  const vidMissingStyle = await app.handleRequest({
    method: 'POST',
    path: '/v1/media/video',
    headers: { authorization: `Bearer ${u2Data.skillToken}` },
    body: { projectName: 'Walnut Vanity Cabinet', referenceVideo: { dataUri: MP4_DATA_URI } }
  });
  assert.equal(vidMissingStyle.statusCode, 400);

  // Step 2: submit Kling 4.0 Edit with HTML teaser video + chosen style image
  const vidRes = await app.handleRequest({
    method: 'POST',
    path: '/v1/media/video',
    headers: { authorization: `Bearer ${u2Data.skillToken}` },
    body: {
      style: 'personTour',
      projectName: 'Walnut Vanity Cabinet',
      durationSec: 6,
      prompt: 'Match soft indirect morning window light',
      referenceVideo: { dataUri: MP4_DATA_URI },
      sourceJobId: chosenStyleJob.jobId
    }
  });
  assert.equal(vidRes.statusCode, 201);
  const vidJob = JSON.parse(vidRes.body).job;
  assert.equal(vidJob.modelId, 'kling-4.0-edit');
  assert.equal(vidJob.hasReferenceVideo, true);
  assert.equal(vidJob.sourceJobId, chosenStyleJob.jobId);

  const vidCall = capturedElevenLabsCalls.find(c => c.url.endsWith('/v1/flows/video'));
  assert.equal(vidCall.body.model_id, 'kling-4.0-edit');
  assert.equal(vidCall.body.source_video.type, 'inline_base64');
  assert.equal(vidCall.body.source_video.mime_type, 'video/mp4');
  assert.equal(vidCall.body.image_references[0].type, 'generation');
  assert.equal(vidCall.body.image_references[0].generation_id, chosenStyleJob.externalGenerationId);
  assert.match(vidCall.body.prompt, /CRITICAL: Preserve the original camera path/);
  assert.match(vidCall.body.prompt, /Change ONLY visual realism:/);
  assert.match(vidCall.body.prompt, /Match soft indirect morning window light/);

  // Polling job fetches completion URL from ElevenLabs
  const pollVid = await app.handleRequest({
    method: 'GET',
    path: `/v1/media/jobs/${encodeURIComponent(vidJob.jobId)}`,
    headers: { authorization: `Bearer ${u2Data.skillToken}` }
  });
  assert.equal(pollVid.statusCode, 200);
  const completedVid = JSON.parse(pollVid.body).job;
  assert.equal(completedVid.status, 'completed');
  assert.equal(completedVid.outputUrl, 'https://cdn.example.test/teaser.mp4');

  // Mirrored media jobs endpoint supports API token + kind/project filters + superadmin scope=all
  const mineMedia = JSON.parse((await app.handleRequest({
    method: 'GET',
    path: '/v1/media/jobs?scope=all',
    headers: { authorization: `Bearer ${u2Data.skillToken}` }
  })).body);
  assert.equal(mineMedia.scope, 'mine');
  assert.equal(mineMedia.counts.total, 6);
  assert.equal(mineMedia.counts.images, 5);
  assert.equal(mineMedia.counts.videos, 1);

  const vidsOnly = JSON.parse((await app.handleRequest({
    method: 'GET',
    path: '/v1/media/jobs?kind=video&project=Vanity',
    headers: { authorization: `Bearer ${u2Data.skillToken}` }
  })).body);
  assert.equal(vidsOnly.jobs.length, 1);
  assert.equal(vidsOnly.jobs[0].jobId, vidJob.jobId);

  const superAllMedia = JSON.parse((await app.handleRequest({
    method: 'GET',
    path: '/v1/media/jobs?scope=all',
    headers: { authorization: `Bearer ${suData.sessionToken}` }
  })).body);
  assert.equal(superAllMedia.scope, 'all');
  assert.equal(superAllMedia.counts.total, 6);

  // 10. Superadmin inspects ALL users' logs (1 export + 1 legacy image + 1 style batch + 1 video = 4 logs)
  const allLogsRes = JSON.parse((await app.handleRequest({
    method: 'GET',
    path: '/v1/logs?scope=all',
    headers: { authorization: `Bearer ${suData.sessionToken}` }
  })).body);
  assert.equal(allLogsRes.scope, 'all');
  assert.equal(allLogsRes.logs.length, 4);

  // 11. Revoking skill token blocks subsequent requests
  const listTok = JSON.parse((await app.handleRequest({
    method: 'GET',
    path: '/v1/tokens',
    headers: { authorization: `Bearer ${u2Data.sessionToken}` }
  })).body);
  const tokId = listTok.tokens[0].tokenId;
  const delTok = await app.handleRequest({
    method: 'DELETE',
    path: `/v1/tokens/${encodeURIComponent(tokId)}`,
    headers: { authorization: `Bearer ${u2Data.sessionToken}` }
  });
  assert.equal(delTok.statusCode, 200);

  const rejected = await app.handleRequest({
    method: 'POST',
    path: '/v1/logs',
    headers: { authorization: `Bearer ${u2Data.skillToken}` },
    body: { eventType: 'export_html' }
  });
  assert.equal(rejected.statusCode, 401);
});

test('logs ElevenLabs HTTP, network, and polled failure errors to backend logger and logs store without leaking secrets or raw base64', async () => {
  const store = createMemoryStore();
  const loggedEntries = [];
  const logger = {
    error: (...args) => loggedEntries.push(args.map(a => String(a)).join(' '))
  };
  const hugeBase64 = 'A'.repeat(2000);

  let mode = 'http422';
  const mockFetch = async (url, opts = {}) => {
    const u = String(url);
    if (mode === 'http422' && u.endsWith('/v1/flows/image') && opts.method === 'POST') {
      return new Response(JSON.stringify({
        detail: [
          {
            type: 'extra_forbidden',
            loc: ['body', 'gpt-image-2', 'reference_images'],
            msg: 'Extra inputs are not permitted',
            input: [{ type: 'inline_base64', content_base64: hugeBase64 }]
          }
        ]
      }), { status: 422, headers: { 'content-type': 'application/json' } });
    }
    if (mode === 'network' && u.endsWith('/v1/flows/image') && opts.method === 'POST') {
      throw new Error('ECONNRESET upstream socket');
    }
    if (mode === 'poll_fail' && u.endsWith('/v1/flows/image') && opts.method === 'POST') {
      return new Response(JSON.stringify({ id: 'el_fail_1', status: 'pending' }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
    if (mode === 'poll_fail' && u.includes('/v1/flows/image/el_fail_1')) {
      return new Response(JSON.stringify({
        id: 'el_fail_1',
        status: 'failed',
        error: 'Upstream render timeout',
        apiKey: 'xi_secret_do_not_log_12345'
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ error: 'Unhandled' }), { status: 404 });
  };

  const app = createApp({
    store,
    config: { jwtSecret: 'log-test-secret', bootstrapFirstSuperadmin: true },
    fetchFn: mockFetch,
    logger
  });

  const suData = JSON.parse((await app.handleRequest({
    method: 'POST',
    path: '/v1/auth/signup',
    body: { email: 'owner@logtest.com', password: 'Password123!' }
  })).body);

  await app.handleRequest({
    method: 'PUT',
    path: '/v1/admin/elevenlabs',
    headers: { authorization: `Bearer ${suData.sessionToken}` },
    body: { apiKey: 'xi_secret_do_not_log_12345', imageModelId: 'gpt-image-2' }
  });

  // 1. Upstream HTTP 422 with huge base64 echo
  const errRes = await app.handleRequest({
    method: 'POST',
    path: '/v1/media/image',
    headers: { authorization: `Bearer ${suData.skillToken}` },
    body: { projectName: 'Logged Sideboard', prompt: 'Warm oak', referenceImages: [{ dataUri: PNG_DATA_URI }] }
  });
  assert.equal(errRes.statusCode, 500);
  const logBlob1 = loggedEntries.join('\n');
  assert.match(logBlob1, /\[elevenlabs\]/);
  assert.match(logBlob1, /"httpStatus":422/);
  assert.match(logBlob1, /"modelId":"gpt-image-2"/);
  assert.match(logBlob1, /\[base64 2000 chars\]/);
  assert.ok(!logBlob1.includes(hugeBase64));
  assert.ok(!logBlob1.includes('xi_secret_do_not_log_12345'));

  // 2. Network error during submission
  mode = 'network';
  const netRes = await app.handleRequest({
    method: 'POST',
    path: '/v1/media/style-images',
    headers: { authorization: `Bearer ${suData.skillToken}` },
    body: { projectName: 'Logged Sideboard', prompt: 'Warm oak', count: 1 }
  });
  assert.equal(netRes.statusCode, 500);
  assert.match(loggedEntries.join('\n'), /ECONNRESET upstream socket/);

  // 3. Polled job failure
  mode = 'poll_fail';
  const okSub = JSON.parse((await app.handleRequest({
    method: 'POST',
    path: '/v1/media/image',
    headers: { authorization: `Bearer ${suData.skillToken}` },
    body: { projectName: 'Logged Sideboard', prompt: 'Warm oak' }
  })).body);
  const failPoll = JSON.parse((await app.handleRequest({
    method: 'GET',
    path: `/v1/media/jobs/${encodeURIComponent(okSub.job.jobId)}`,
    headers: { authorization: `Bearer ${suData.skillToken}` }
  })).body);
  assert.equal(failPoll.job.status, 'failed');

  const finalLogBlob = loggedEntries.join('\n');
  assert.match(finalLogBlob, /Upstream render timeout/);
  assert.ok(!finalLogBlob.includes('xi_secret_do_not_log_12345'));

  // Persistent audit logs include all 3 elevenlabs_error records with sanitized metadata
  const logsData = JSON.parse((await app.handleRequest({
    method: 'GET',
    path: '/v1/logs?scope=all',
    headers: { authorization: `Bearer ${suData.sessionToken}` }
  })).body);
  const elErrorLogs = logsData.logs.filter(l => l.eventType === 'elevenlabs_error');
  assert.equal(elErrorLogs.length, 3);
  const err422Log = elErrorLogs.find(l => l.metadata?.operation === 'submit_image');
  assert.equal(err422Log.metadata.httpStatus, 422);
  assert.equal(err422Log.metadata.detail[0].input[0].content_base64, '[base64 2000 chars]');
  assert.ok(elErrorLogs.some(l => l.metadata?.operation === 'submit_style_images'));
  const pollFailLog = elErrorLogs.find(l => l.metadata?.operation === 'poll_job_failed');
  assert.equal(pollFailLog.metadata.message, 'Upstream render timeout');
});

test('createFileStore persists users, tokens, ElevenLabs config, logs, and media jobs across store restarts', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fvs-db-'));
  const dbPath = path.join(tmpDir, 'local-db.json');

  const mockFetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.endsWith('/v1/flows/image') && opts.method === 'POST') {
      return new Response(JSON.stringify({ id: 'el_persist_1', status: 'pending' }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
    return new Response(JSON.stringify({ id: 'el_persist_1', status: 'succeeded', content_url: 'https://cdn.example.test/persist.png' }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  };

  try {
    const store1 = createFileStore(dbPath);
    assert.equal(store1.kind, 'file');
    const app1 = createApp({
      store: store1,
      config: { jwtSecret: 'persist-secret', bootstrapFirstSuperadmin: true },
      fetchFn: mockFetch
    });

    const suData = JSON.parse((await app1.handleRequest({
      method: 'POST',
      path: '/v1/auth/signup',
      body: { email: 'owner@persist.com', password: 'Password123!', name: 'Owner' }
    })).body);

    const userData = JSON.parse((await app1.handleRequest({
      method: 'POST',
      path: '/v1/auth/signup',
      body: { email: 'client@persist.com', password: 'Password123!', name: 'Client' }
    })).body);

    await app1.handleRequest({
      method: 'POST',
      path: '/v1/billing/upgrade',
      headers: { authorization: `Bearer ${userData.sessionToken}` }
    });

    await app1.handleRequest({
      method: 'PUT',
      path: '/v1/admin/elevenlabs',
      headers: { authorization: `Bearer ${suData.sessionToken}` },
      body: {
        apiKey: 'xi_persist_secret_999',
        imageModelId: 'gpt-image-2',
        videoModelId: 'kling-4.0-edit'
      }
    });

    await app1.handleRequest({
      method: 'POST',
      path: '/v1/logs',
      headers: { authorization: `Bearer ${userData.skillToken}` },
      body: { eventType: 'export_html', projectName: 'Persisted Wardrobe' }
    });

    const jobRes = JSON.parse((await app1.handleRequest({
      method: 'POST',
      path: '/v1/media/image',
      headers: { authorization: `Bearer ${userData.skillToken}` },
      body: { projectName: 'Persisted Wardrobe', prompt: 'Natural white oak' }
    })).body);
    assert.equal(jobRes.job.externalGenerationId, 'el_persist_1');

    // Simulate full backend restart with a fresh store + app reading the same file
    const store2 = createFileStore(dbPath);
    const app2 = createApp({
      store: store2,
      config: { jwtSecret: 'persist-secret', bootstrapFirstSuperadmin: true },
      fetchFn: mockFetch
    });

    const meAfter = JSON.parse((await app2.handleRequest({
      method: 'GET',
      path: '/v1/auth/me',
      headers: { authorization: `Bearer ${userData.skillToken}` }
    })).body);
    assert.equal(meAfter.user.email, 'client@persist.com');
    assert.equal(meAfter.user.plan, 'pro');

    const loginAfter = await app2.handleRequest({
      method: 'POST',
      path: '/v1/auth/login',
      body: { email: 'client@persist.com', password: 'Password123!' }
    });
    assert.equal(loginAfter.statusCode, 200);

    const cfgAfter = JSON.parse((await app2.handleRequest({
      method: 'GET',
      path: '/v1/admin/elevenlabs',
      headers: { authorization: `Bearer ${suData.sessionToken}` }
    })).body);
    assert.equal(cfgAfter.hasApiKey, true);
    assert.equal(cfgAfter.imageModelId, 'gpt-image-2');
    assert.equal(cfgAfter.videoModelId, 'kling-4.0-edit');

    const logsAfter = JSON.parse((await app2.handleRequest({
      method: 'GET',
      path: '/v1/logs?scope=all',
      headers: { authorization: `Bearer ${suData.sessionToken}` }
    })).body);
    assert.equal(logsAfter.logs.length, 2);

    const jobsAfter = JSON.parse((await app2.handleRequest({
      method: 'GET',
      path: '/v1/media/jobs?scope=all',
      headers: { authorization: `Bearer ${suData.sessionToken}` }
    })).body);
    assert.equal(jobsAfter.counts.total, 1);
    assert.equal(jobsAfter.jobs[0].jobId, jobRes.job.jobId);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
