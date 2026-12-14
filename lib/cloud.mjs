import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_LOCAL_API_URL = 'http://localhost:4100';
const MIME_BY_EXT = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp']
]);

function xdgConfigHome(env) {
  return env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME)
    ? env.XDG_CONFIG_HOME
    : path.join(env.HOME || os.homedir(), '.config');
}

export function globalAccountPath(env = process.env) {
  return path.join(xdgConfigHome(env), 'furniture-visualizer', 'account.json');
}

export function normalizeApiUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) throw new Error('Backend API URL is required.');
  const u = new URL(s);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('Backend API URL must start with http:// or https://');
  }
  return u.origin + u.pathname.replace(/\/+$/, '');
}

export function validateAccount(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Account config must be a JSON object.');
  }
  const apiUrl = normalizeApiUrl(raw.apiUrl);
  const skillToken = String(raw.skillToken || '').trim();
  if (!skillToken) throw new Error('Account config missing skillToken.');
  return {
    version: 1,
    apiUrl,
    skillToken,
    email: raw.email ? String(raw.email).trim() : null,
    userId: raw.userId ? String(raw.userId).trim() : null,
    plan: raw.plan || 'free',
    role: raw.role || 'user',
    updatedAt: raw.updatedAt || new Date().toISOString()
  };
}

export async function saveAccountAtomic(targetPath, accountData) {
  const validated = validateAccount(accountData);
  await mkdir(path.dirname(targetPath), { recursive: true });
  const payload = `${JSON.stringify(validated, null, 2)}\n`;
  const temp = `${targetPath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, payload, { flag: 'wx', mode: 0o600 });
    await rename(temp, targetPath);
  } finally {
    await rm(temp, { force: true });
  }
  return validated;
}

export async function removeAccount(env = process.env, cwd = process.cwd()) {
  const candidates = [
    env.FURNITURE_VISUALIZER_ACCOUNT ? path.resolve(cwd, env.FURNITURE_VISUALIZER_ACCOUNT) : null,
    path.join(cwd, 'private', 'account.json'),
    globalAccountPath(env)
  ].filter(Boolean);
  let removed = 0;
  for (const p of candidates) {
    try {
      await rm(p);
      removed++;
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }
  return removed;
}

export async function resolveAccount({ accountPath = null, cwd = process.cwd(), env = process.env } = {}) {
  const candidates = accountPath
    ? [path.resolve(cwd, accountPath)]
    : [
        env.FURNITURE_VISUALIZER_ACCOUNT ? path.resolve(cwd, env.FURNITURE_VISUALIZER_ACCOUNT) : null,
        path.join(cwd, 'private', 'account.json'),
        globalAccountPath(env)
      ].filter(Boolean);

  for (const candidate of candidates) {
    let raw;
    try {
      raw = await readFile(candidate, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') continue;
      throw err;
    }
    const account = validateAccount(JSON.parse(raw));
    return { account, path: candidate };
  }
  return null;
}

export async function apiRequest(apiUrl, routePath, { method = 'GET', token = '', body = null, fetchFn = fetch } = {}) {
  const base = normalizeApiUrl(apiUrl);
  const url = `${base}${routePath.startsWith('/') ? routePath : '/' + routePath}`;
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const resp = await fetchFn(url, {
    method,
    headers,
    ...(body !== null && body !== undefined ? { body: JSON.stringify(body) } : {})
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err = new Error(data.error || `Backend HTTP ${resp.status}`);
    err.statusCode = resp.status;
    err.payload = data;
    throw err;
  }
  return data;
}

export async function signupAccount({ apiUrl, email, password, name = '' }, fetchFn = fetch) {
  return apiRequest(apiUrl, '/v1/auth/signup', {
    method: 'POST',
    body: { email, password, name, createSkillToken: true, tokenLabel: 'Skill CLI' },
    fetchFn
  });
}

export async function loginAccount({ apiUrl, email, password }, fetchFn = fetch) {
  return apiRequest(apiUrl, '/v1/auth/login', {
    method: 'POST',
    body: { email, password, createSkillToken: true, tokenLabel: 'Skill CLI' },
    fetchFn
  });
}

export async function verifyAccount(account, fetchFn = fetch) {
  return apiRequest(account.apiUrl, '/v1/auth/me', {
    method: 'GET',
    token: account.skillToken,
    fetchFn
  });
}

export async function sendGenerationLog(account, entry, fetchFn = fetch) {
  return apiRequest(account.apiUrl, '/v1/logs', {
    method: 'POST',
    token: account.skillToken,
    body: entry,
    fetchFn
  });
}

const VIDEO_MIME_BY_EXT = new Map([
  ['.mp4', 'video/mp4'],
  ['.webm', 'video/webm'],
  ['.mov', 'video/quicktime']
]);

export async function loadReferenceImage(filePath) {
  const resolved = path.resolve(String(filePath || '').trim());
  const mime = MIME_BY_EXT.get(path.extname(resolved).toLowerCase());
  if (!mime) throw new Error(`Unsupported reference image format: ${path.basename(resolved)} (use .png, .jpg, or .webp).`);
  const info = await stat(resolved);
  if (!info.isFile() || info.size === 0 || info.size > 10 * 1024 * 1024) {
    throw new Error(`${path.basename(resolved)}: reference image must be 1B–10 MiB.`);
  }
  const bytes = await readFile(resolved);
  return { dataUri: `data:${mime};base64,${bytes.toString('base64')}`, name: path.basename(resolved) };
}

export async function loadReferenceVideo(filePath) {
  const resolved = path.resolve(String(filePath || '').trim());
  const mime = VIDEO_MIME_BY_EXT.get(path.extname(resolved).toLowerCase());
  if (!mime) throw new Error(`Unsupported reference video format: ${path.basename(resolved)} (use .mp4, .webm, or .mov).`);
  const info = await stat(resolved);
  if (!info.isFile() || info.size === 0 || info.size > 50 * 1024 * 1024) {
    throw new Error(`${path.basename(resolved)}: reference video must be 1B–50 MiB.`);
  }
  const bytes = await readFile(resolved);
  return { dataUri: `data:${mime};base64,${bytes.toString('base64')}`, name: path.basename(resolved) };
}

export async function generateStyleImages(account, payload, fetchFn = fetch) {
  return apiRequest(account.apiUrl, '/v1/media/style-images', {
    method: 'POST',
    token: account.skillToken,
    body: payload,
    fetchFn
  });
}

export async function selectStyleImage(account, jobId, fetchFn = fetch) {
  return apiRequest(account.apiUrl, `/v1/media/style-images/${encodeURIComponent(jobId)}/select`, {
    method: 'POST',
    token: account.skillToken,
    body: {},
    fetchFn
  });
}

export async function generateStyledMedia(account, kind, payload, fetchFn = fetch) {
  const endpoint = kind === 'video' ? '/v1/media/video' : '/v1/media/image';
  return apiRequest(account.apiUrl, endpoint, {
    method: 'POST',
    token: account.skillToken,
    body: payload,
    fetchFn
  });
}

export async function pollMediaJob(account, jobId, fetchFn = fetch) {
  return apiRequest(account.apiUrl, `/v1/media/jobs/${encodeURIComponent(jobId)}`, {
    method: 'GET',
    token: account.skillToken,
    fetchFn
  });
}
