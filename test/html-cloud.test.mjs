import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { createMemoryStore } from '../backend/src/db.mjs';
import { createApp } from '../backend/src/router.mjs';
import {
  blobToDataUri,
  captureVideoFrameDataUri,
  chooseStyleImage,
  clearStoredCloudConfig,
  connectViewerToken,
  DEFAULT_VIEWER_API_URL,
  formatViewerCloudError,
  listViewerMediaJobs,
  loadStoredCloudConfig,
  pollViewerMediaJob,
  requestKlingVideo,
  requestStyleImages,
  requestStyledImage,
  resolveInitialCloudConfig,
  saveStoredCloudConfig
} from '../app/html-cloud.mjs';

const PNG_1X1 = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);
const MP4_TINY = Buffer.from('000000206674797069736f6d0000020069736f6d69736f32617663316d703431', 'hex');

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: k => { map.delete(k); }
  };
}

test('html-cloud storage helpers resolve defaults, persist token, clear cleanly, and tolerate restricted storage', () => {
  const storage = makeMemoryStorage();
  assert.deepEqual(resolveInitialCloudConfig({ storage }), { apiUrl: DEFAULT_VIEWER_API_URL, token: '' });
  assert.deepEqual(
    resolveInitialCloudConfig({ embeddedCloud: { apiUrl: 'https://studio.example.test/' }, storage }),
    { apiUrl: 'https://studio.example.test', token: '' }
  );

  saveStoredCloudConfig(storage, { apiUrl: 'https://api.example.test/', token: 'fvs_test_123' });
  assert.deepEqual(loadStoredCloudConfig(storage), { apiUrl: 'https://api.example.test', token: 'fvs_test_123' });
  assert.deepEqual(
    resolveInitialCloudConfig({ embeddedCloud: { apiUrl: 'https://other.example.test', token: 'fvs_old' }, storage }),
    { apiUrl: 'https://api.example.test', token: 'fvs_test_123' }
  );

  clearStoredCloudConfig(storage);
  assert.equal(loadStoredCloudConfig(storage), null);

  const brokenStorage = {
    getItem() { throw new Error('SecurityError'); },
    setItem() { throw new Error('SecurityError'); },
    removeItem() { throw new Error('SecurityError'); }
  };
  assert.deepEqual(resolveInitialCloudConfig({ storage: brokenStorage }), { apiUrl: DEFAULT_VIEWER_API_URL, token: '' });
  const savedMem = saveStoredCloudConfig(brokenStorage, { apiUrl: 'http://localhost:4100', token: 'fvs_mem' });
  assert.equal(savedMem.token, 'fvs_mem');
  clearStoredCloudConfig(brokenStorage);

  // captureVideoFrameDataUri returns null when video is not ready, and extracts PNG data URI when mocked in DOM
  assert.equal(captureVideoFrameDataUri(null), null);
  assert.equal(captureVideoFrameDataUri({ readyState: 1, videoWidth: 1280, videoHeight: 720 }), null);
  const origDoc = globalThis.document;
  try {
    let drawnArgs = null;
    globalThis.document = {
      createElement(tag) {
        assert.equal(tag, 'canvas');
        return {
          width: 0,
          height: 0,
          getContext(kind) {
            assert.equal(kind, '2d');
            return { drawImage(...args) { drawnArgs = args; } };
          },
          toDataURL(mime) {
            assert.equal(mime, 'image/png');
            return 'data:image/png;base64,MOCK_FRAME';
          }
        };
      }
    };
    const mockVid = { readyState: 2, videoWidth: 1920, videoHeight: 1080 };
    const uri = captureVideoFrameDataUri(mockVid, { maxWidth: 960 });
    assert.equal(uri, 'data:image/png;base64,MOCK_FRAME');
    assert.deepEqual(drawnArgs, [mockVid, 0, 0, 960, 540]);
  } finally {
    globalThis.document = origDoc;
  }
});

test('html-cloud connects token and executes 4 style images + Kling 4.0 Edit flow against backend', async () => {
  const store = createMemoryStore();
  let imgSeq = 0;
  let capturedVideoBody = null;

  const mockFetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.endsWith('/v1/flows/image') && opts.method === 'POST') {
      imgSeq += 1;
      return new Response(JSON.stringify({ id: `el_html_img_${imgSeq}`, status: 'pending' }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
    if (u.includes('/v1/flows/image/el_html_img_')) {
      const id = u.split('/v1/flows/image/')[1];
      return new Response(JSON.stringify({ id, status: 'completed', image_url: `${u.split('/v1/')[0]}/mock-style.png` }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
    if (u.endsWith('/v1/flows/video') && opts.method === 'POST') {
      capturedVideoBody = JSON.parse(opts.body);
      return new Response(JSON.stringify({ id: 'el_html_vid_1', status: 'pending' }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
    if (u.includes('/v1/flows/video/el_html_vid_1')) {
      return new Response(JSON.stringify({ id: 'el_html_vid_1', status: 'completed', video_url: `${u.split('/v1/')[0]}/mock-kling.mp4` }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
  };

  const app = createApp({
    store,
    config: { jwtSecret: 'html-cloud-secret', bootstrapFirstSuperadmin: true },
    fetchFn: mockFetch
  });

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const ch of req) chunks.push(ch);
    const body = Buffer.concat(chunks).toString('utf8');
    const u = new URL(req.url || '/', 'http://127.0.0.1');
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

  try {
    const su = JSON.parse((await app.handleRequest({
      method: 'POST',
      path: '/v1/auth/signup',
      body: { email: 'owner@html.test', password: 'Password123!' }
    })).body);
    await app.handleRequest({
      method: 'PUT',
      path: '/v1/admin/elevenlabs',
      headers: { authorization: `Bearer ${su.sessionToken}` },
      body: { apiKey: 'xi_html_key_123', baseUrl: apiUrl }
    });

    const user = JSON.parse((await app.handleRequest({
      method: 'POST',
      path: '/v1/auth/signup',
      body: { email: 'client@html.test', password: 'Password123!' }
    })).body);
    await app.handleRequest({
      method: 'POST',
      path: '/v1/billing/upgrade',
      headers: { authorization: `Bearer ${user.sessionToken}` }
    });

    const connected = await connectViewerToken({ apiUrl, token: user.skillToken });
    assert.equal(connected.user.email, 'client@html.test');
    assert.equal(connected.user.plan, 'pro');
    assert.equal(connected.defaultVideoModelId, 'kling-4.0-edit');
    assert.match(connected.videoEditPrompt, /CRITICAL: Preserve the original camera path/);

    const refImgUri = await blobToDataUri(new Blob([PNG_1X1], { type: 'image/png' }));
    const batch = await requestStyleImages({
      apiUrl,
      token: user.skillToken,
      payload: {
        style: 'showcase',
        projectName: 'Linea sideboard',
        prompt: 'Warm sunlit architectural walnut & brushed brass',
        count: 2,
        referenceImages: [{ dataUri: refImgUri, name: 'player-frame.png' }]
      }
    });
    assert.equal(batch.jobs.length, 2);

    const chosen = batch.jobs[1];
    const sel = await chooseStyleImage({ apiUrl, token: user.skillToken, jobId: chosen.jobId });
    assert.equal(sel.job.selected, true);

    const refVidUri = await blobToDataUri(new Blob([MP4_TINY], { type: 'video/mp4' }));
    const vid = await requestKlingVideo({
      apiUrl,
      token: user.skillToken,
      payload: {
        style: 'showcase',
        projectName: 'Linea sideboard',
        durationSec: 5,
        sourceJobId: chosen.jobId,
        referenceVideo: { dataUri: refVidUri, name: 'teaser.mp4' }
      }
    });
    assert.equal(vid.job.modelId, 'kling-4.0-edit');

    const polled = await pollViewerMediaJob({ apiUrl, token: user.skillToken, jobId: vid.job.jobId });
    assert.equal(polled.job.status, 'completed');
    assert.match(polled.job.outputUrl, /mock-kling\.mp4$/);
    assert.equal(capturedVideoBody.model_id, 'kling-4.0-edit');
    assert.equal(capturedVideoBody.source_video.mime_type, 'video/mp4');
    assert.equal(capturedVideoBody.image_references[0].generation_id, chosen.externalGenerationId);

    const singleImg = await requestStyledImage({
      apiUrl,
      token: user.skillToken,
      payload: {
        style: 'showcase',
        projectName: 'Linea sideboard',
        prompt: 'Bright architectural studio daylight',
        referenceImages: [{ dataUri: refImgUri, name: 'snap.png' }]
      }
    });
    assert.equal(singleImg.job.kind, 'image');

    const mirrored = await listViewerMediaJobs({ apiUrl, token: user.skillToken });
    assert.equal(mirrored.counts.total, 4);
    assert.equal(mirrored.counts.images, 3);
    assert.equal(mirrored.counts.videos, 1);
    assert.ok(mirrored.jobs.some(j => j.jobId === vid.job.jobId && j.kind === 'video'));
    assert.ok(mirrored.jobs.some(j => j.jobId === singleImg.job.jobId && j.kind === 'image'));

    const videosOnly = await listViewerMediaJobs({ apiUrl, token: user.skillToken, kind: 'video' });
    assert.equal(videosOnly.jobs.length, 1);
    assert.equal(videosOnly.jobs[0].jobId, vid.job.jobId);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('formatViewerCloudError masks all ElevenLabs and upstream errors as Global error', () => {
  const opts = {
    globalErrorText: 'Global error',
    authErrorText: 'Invalid login token.',
    proRequiredText: 'Pro upgrade required.'
  };

  const elevenErrors = [
    new Error('ElevenLabs API key is not configured by superadmin.'),
    new Error('[{"type":"extra_forbidden","loc":["body","gpt-image-2","reference_images"],"msg":"Extra inputs are not permitted"}]'),
    new Error('ElevenLabs HTTP 422'),
    Object.assign(new Error('Upstream /v1/flows/image failure for kling-4.0-edit'), { statusCode: 401 })
  ];
  for (const err of elevenErrors) {
    assert.equal(formatViewerCloudError(err, opts), 'Global error');
    assert.equal(formatViewerCloudError(err, { ...opts, isAuthAction: true }), 'Global error');
  }

  assert.equal(formatViewerCloudError(Object.assign(new Error('fetch failed'), { statusCode: 500 }), opts), 'Global error');
  assert.equal(formatViewerCloudError(new Error('Some unexpected 400'), opts), 'Global error');

  assert.equal(
    formatViewerCloudError(Object.assign(new Error('Pro plan required'), { statusCode: 402 }), opts),
    'Pro upgrade required.'
  );
  assert.equal(
    formatViewerCloudError(Object.assign(new Error('Invalid skill token.'), { statusCode: 401 }), { ...opts, isAuthAction: true }),
    'Invalid login token.'
  );
  assert.equal(
    formatViewerCloudError(Object.assign(new Error('Invalid skill token.'), { statusCode: 401 }), opts),
    'Global error'
  );
  assert.equal(
    formatViewerCloudError(new Error('ElevenLabs HTTP 500'), { globalErrorText: 'שגיאה כללית' }),
    'שגיאה כללית'
  );
});
