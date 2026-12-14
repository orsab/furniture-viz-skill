import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual
} from 'node:crypto';

const b64url = input => Buffer.from(input).toString('base64url');
const unb64url = str => Buffer.from(str, 'base64url');

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function hashPassword(password) {
  if (typeof password !== 'string' || password.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string' || !storedHash.includes(':')) {
    return false;
  }
  const [salt, hex] = storedHash.split(':');
  if (!salt || !hex) return false;
  try {
    const a = Buffer.from(hex, 'hex');
    const b = scryptSync(password, salt, a.length);
    return a.length === b.length && timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function signSessionJwt(payload, secret, ttlSec = 7 * 24 * 3600) {
  if (!secret) throw new Error('JWT secret is required.');
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify({ ...payload, iat: now, exp: now + ttlSec }));
  const sig = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

export function verifySessionJwt(token, secret) {
  if (typeof token !== 'string' || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expected = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const claims = JSON.parse(unb64url(body).toString('utf8'));
    if (claims.exp && claims.exp < Math.floor(Date.now() / 1000)) return null;
    return claims;
  } catch {
    return null;
  }
}

export function hashToken(rawToken) {
  return createHash('sha256').update(String(rawToken || '')).digest('hex');
}

export function generateSkillToken() {
  const rawToken = `fvs_${randomBytes(24).toString('hex')}`;
  return {
    tokenId: `tok_${randomUUID()}`,
    rawToken,
    tokenHash: hashToken(rawToken),
    prefix: `${rawToken.slice(0, 12)}...${rawToken.slice(-4)}`
  };
}

export async function verifyGoogleIdToken(idToken, { expectedClientId = '', fetchFn = fetch } = {}) {
  if (typeof idToken !== 'string' || !idToken.trim()) {
    throw new Error('Google ID token is required.');
  }
  const url = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken.trim())}`;
  const resp = await fetchFn(url);
  if (!resp.ok) {
    throw new Error('Invalid or expired Google credential.');
  }
  const data = await resp.json();
  if (expectedClientId && data.aud && data.aud !== expectedClientId) {
    throw new Error('Google credential audience mismatch.');
  }
  if (data.email_verified !== 'true' && data.email_verified !== true) {
    throw new Error('Google email address must be verified.');
  }
  const email = normalizeEmail(data.email);
  if (!isValidEmail(email)) {
    throw new Error('Google credential did not return a valid email address.');
  }
  return {
    email,
    name: String(data.name || email.split('@')[0]).trim(),
    sub: String(data.sub || ''),
    picture: typeof data.picture === 'string' ? data.picture : null
  };
}

export function buildGoogleAuthUrl({ clientId, redirectUri, state }) {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    access_type: 'online',
    prompt: 'select_account',
    state
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export async function exchangeGoogleCode({ code, clientId, clientSecret, redirectUri, fetchFn = fetch }) {
  const form = new URLSearchParams({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code'
  });
  const resp = await fetchFn('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form.toString()
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.id_token) {
    throw new Error(data.error_description || data.error || 'Failed to exchange Google OAuth code.');
  }
  return verifyGoogleIdToken(data.id_token, { expectedClientId: clientId, fetchFn });
}
