export const CLOUD_STORAGE_KEY = 'fvs_viewer_cloud_v1';
export const DEFAULT_VIEWER_API_URL = 'http://localhost:4100';

export function normalizeViewerApiUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) throw new Error('Backend API URL is required.');
  const u = new URL(s);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('Backend API URL must start with http:// or https://');
  }
  return u.origin + u.pathname.replace(/\/+$/, '');
}

export function loadStoredCloudConfig(storage) {
  if (!storage || typeof storage.getItem !== 'function') return null;
  try {
    const raw = storage.getItem(CLOUD_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return {
      apiUrl: parsed.apiUrl ? String(parsed.apiUrl).trim() : '',
      token: parsed.token ? String(parsed.token).trim() : ''
    };
  } catch {
    return null;
  }
}

export function saveStoredCloudConfig(storage, { apiUrl, token }) {
  const cleanUrl = normalizeViewerApiUrl(apiUrl);
  const cleanToken = String(token || '').trim();
  const value = { apiUrl: cleanUrl, token: cleanToken, updatedAt: new Date().toISOString() };
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(CLOUD_STORAGE_KEY, JSON.stringify(value));
    } catch {
      // Restricted origins (e.g. strict file:// sandboxes) still retain runtime memory state.
    }
  }
  return value;
}

export function clearStoredCloudConfig(storage) {
  if (!storage || typeof storage.removeItem !== 'function') return;
  try {
    storage.removeItem(CLOUD_STORAGE_KEY);
  } catch {
    // Ignore restricted storage errors.
  }
}

export function resolveInitialCloudConfig({ embeddedCloud = null, storage = null } = {}) {
  const stored = loadStoredCloudConfig(storage);
  const apiUrl = (stored && stored.apiUrl)
    || (embeddedCloud && embeddedCloud.apiUrl)
    || DEFAULT_VIEWER_API_URL;
  const token = (stored && stored.token)
    || (embeddedCloud && embeddedCloud.token)
    || '';
  return {
    apiUrl: String(apiUrl).replace(/\/+$/, ''),
    token: String(token).trim()
  };
}

export async function blobToDataUri(blob) {
  if (!blob) throw new Error('Missing Blob or File payload.');
  if (typeof FileReader !== 'undefined') {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ''));
      fr.onerror = () => reject(new Error('Failed to encode media attachment.'));
      fr.readAsDataURL(blob);
    });
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const mime = blob.type || 'application/octet-stream';
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return `data:${mime};base64,${btoa(bin)}`;
}

export function captureVideoFrameDataUri(videoEl, { maxWidth = 1280 } = {}) {
  if (!videoEl || (videoEl.readyState ?? 0) < 2 || !videoEl.videoWidth || !videoEl.videoHeight) {
    return null;
  }
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  const scale = Math.min(1, maxWidth / videoEl.videoWidth);
  const w = Math.max(1, Math.round(videoEl.videoWidth * scale));
  const h = Math.max(1, Math.round(videoEl.videoHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext?.('2d');
  if (!ctx) return null;
  ctx.drawImage(videoEl, 0, 0, w, h);
  return canvas.toDataURL('image/png');
}

const PROVIDER_ERROR_RE = /elevenlabs|xi-api-key|flows\/|kling|gpt-image|api key|superadmin|extra_forbidden/i;

export function formatViewerCloudError(
  err,
  { globalErrorText = 'Global error', authErrorText = '', proRequiredText = '', isAuthAction = false } = {}
) {
  const status = Number(err?.statusCode || err?.status || 0);
  const rawMsg = String(err?.message || err || '');
  if (PROVIDER_ERROR_RE.test(rawMsg)) {
    return globalErrorText;
  }
  if (status === 402 && proRequiredText) {
    return proRequiredText;
  }
  if (isAuthAction && status === 401 && authErrorText) {
    return authErrorText;
  }
  return globalErrorText;
}

export async function viewerApiRequest({ apiUrl, token, path, method = 'GET', body, fetchFn = fetch }) {
  const base = normalizeViewerApiUrl(apiUrl);
  const tok = String(token || '').trim();
  if (!tok) {
    const err = new Error('Skill token is required.');
    err.statusCode = 401;
    throw err;
  }
  const res = await fetchFn(`${base}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${tok}`
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.statusCode = res.status;
    err.payload = data;
    throw err;
  }
  return data;
}

export async function connectViewerToken({ apiUrl, token, fetchFn = fetch }) {
  const [me, styles] = await Promise.all([
    viewerApiRequest({ apiUrl, token, path: '/v1/auth/me', fetchFn }),
    viewerApiRequest({ apiUrl, token, path: '/v1/media/styles', fetchFn })
  ]);
  return {
    user: me.user,
    stats: me.stats || null,
    styles: styles.styles || {},
    defaultVideoModelId: styles.defaultVideoModelId || 'kling-4.0-edit',
    videoEditPrompt: styles.videoEditPrompt || ''
  };
}

export async function requestStyleImages({ apiUrl, token, payload, fetchFn = fetch }) {
  return viewerApiRequest({
    apiUrl,
    token,
    path: '/v1/media/style-images',
    method: 'POST',
    body: payload,
    fetchFn
  });
}

export async function chooseStyleImage({ apiUrl, token, jobId, fetchFn = fetch }) {
  return viewerApiRequest({
    apiUrl,
    token,
    path: `/v1/media/style-images/${encodeURIComponent(jobId)}/select`,
    method: 'POST',
    body: {},
    fetchFn
  });
}

export async function requestKlingVideo({ apiUrl, token, payload, fetchFn = fetch }) {
  return viewerApiRequest({
    apiUrl,
    token,
    path: '/v1/media/video',
    method: 'POST',
    body: payload,
    fetchFn
  });
}

export async function requestStyledImage({ apiUrl, token, payload, fetchFn = fetch }) {
  return viewerApiRequest({
    apiUrl,
    token,
    path: '/v1/media/image',
    method: 'POST',
    body: payload,
    fetchFn
  });
}

export async function listViewerMediaJobs({ apiUrl, token, project = '', kind = '', fetchFn = fetch }) {
  const qs = new URLSearchParams();
  if (project) qs.set('project', String(project));
  if (kind) qs.set('kind', String(kind));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return viewerApiRequest({
    apiUrl,
    token,
    path: `/v1/media/jobs${suffix}`,
    method: 'GET',
    fetchFn
  });
}

export async function pollViewerMediaJob({ apiUrl, token, jobId, fetchFn = fetch }) {
  return viewerApiRequest({
    apiUrl,
    token,
    path: `/v1/media/jobs/${encodeURIComponent(jobId)}`,
    method: 'GET',
    fetchFn
  });
}
