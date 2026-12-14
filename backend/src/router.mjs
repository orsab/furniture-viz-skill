import { randomUUID } from 'node:crypto';
import {
  buildGoogleAuthUrl,
  exchangeGoogleCode,
  generateSkillToken,
  hashPassword,
  hashToken,
  isValidEmail,
  normalizeEmail,
  signSessionJwt,
  verifyGoogleIdToken,
  verifyPassword,
  verifySessionJwt
} from './auth.mjs';
import {
  DEFAULT_ELEVENLABS_CONFIG,
  DEFAULT_VIDEO_EDIT_PROMPT,
  DEFAULT_VIDEO_MODEL_ID,
  HTML_MOVIE_STYLE_PROMPTS,
  buildStyleImagePrompts,
  buildStyledPrompt,
  buildVideoEditPrompt,
  fetchElevenLabsJobStatus,
  logElevenLabsError,
  sanitizeElevenLabsConfig,
  sanitizeLogPayload,
  submitElevenLabsImage,
  submitElevenLabsVideo,
  toElevenLabsRef
} from './elevenlabs.mjs';
import { renderAdminHtml } from './admin-ui.mjs';

const json = (statusCode, payload, extraHeaders = {}) => ({
  statusCode,
  headers: {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type, authorization',
    'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    ...extraHeaders
  },
  body: JSON.stringify(payload)
});

const htmlResp = (statusCode, html) => ({
  statusCode,
  headers: {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store'
  },
  body: html
});

const redirectResp = location => ({
  statusCode: 302,
  headers: { location, 'cache-control': 'no-store' },
  body: ''
});

function toPublicUser(u) {
  if (!u) return null;
  return {
    userId: u.userId,
    email: u.email,
    name: u.name || u.email.split('@')[0],
    role: u.role || 'user',
    plan: u.plan || 'free',
    authProvider: u.authProvider || 'password',
    createdAt: u.createdAt,
    updatedAt: u.updatedAt || null
  };
}

function parseJsonBody(rawBody) {
  if (rawBody === undefined || rawBody === null || rawBody === '') return {};
  if (typeof rawBody === 'object') return rawBody;
  try {
    return JSON.parse(String(rawBody));
  } catch {
    throw Object.assign(new Error('Invalid JSON request body.'), { statusCode: 400 });
  }
}

export function createApp({
  store,
  config = {},
  fetchFn = fetch,
  verifyGoogleTokenFn = null,
  logger = console
}) {
  const jwtSecret = config.jwtSecret || process.env.JWT_SECRET || 'dev-only-change-me-furniture-visualizer-secret';
  const superadminEmail = normalizeEmail(config.superadminEmail ?? process.env.SUPERADMIN_EMAIL ?? '');
  const bootstrapFirstSuperadmin = config.bootstrapFirstSuperadmin ?? (process.env.BOOTSTRAP_FIRST_SUPERADMIN !== 'false');
  const googleClientId = config.googleClientId ?? process.env.GOOGLE_CLIENT_ID ?? '';
  const googleClientSecret = config.googleClientSecret ?? process.env.GOOGLE_CLIENT_SECRET ?? '';
  const publicBaseUrl = String(config.publicBaseUrl ?? process.env.PUBLIC_BASE_URL ?? '').replace(/\/+$/, '');

  async function resolveRoleAndPlanForNewUser(email) {
    if (superadminEmail && email === superadminEmail) {
      return { role: 'superadmin', plan: 'pro' };
    }
    if (bootstrapFirstSuperadmin) {
      const existingCount = await store.countUsers();
      if (existingCount === 0) {
        return { role: 'superadmin', plan: 'pro' };
      }
    }
    return { role: 'user', plan: 'free' };
  }

  async function issueSkillTokenForUser(user, label = 'Skill CLI') {
    const tok = generateSkillToken();
    const record = {
      tokenHash: tok.tokenHash,
      tokenId: tok.tokenId,
      userId: user.userId,
      label,
      prefix: tok.prefix,
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
      revokedAt: null
    };
    await store.putToken(record);
    return { rawToken: tok.rawToken, record };
  }

  async function authenticate(headers = {}) {
    const rawHeader = headers.authorization || headers.Authorization || '';
    const m = /^Bearer\s+(.+)$/i.exec(String(rawHeader).trim());
    if (!m) return null;
    const token = m[1].trim();
    if (!token) return null;

    if (token.startsWith('fvs_')) {
      const tokenHash = hashToken(token);
      const tokRecord = await store.getTokenByHash(tokenHash);
      if (!tokRecord || tokRecord.revokedAt) return null;
      const user = await store.getUserById(tokRecord.userId);
      if (!user) return null;
      await store.touchToken(tokenHash, new Date().toISOString());
      return { user, authType: 'skill_token', tokenId: tokRecord.tokenId };
    }

    const claims = verifySessionJwt(token, jwtSecret);
    if (!claims?.sub) return null;
    const user = await store.getUserById(claims.sub);
    if (!user) return null;
    return { user, authType: 'session' };
  }

  async function loadElevenLabsConfig() {
    const saved = await store.getConfig('elevenlabs');
    return {
      ...DEFAULT_ELEVENLABS_CONFIG,
      ...(saved || {}),
      stylePrompts: { ...HTML_MOVIE_STYLE_PROMPTS, ...(saved?.stylePrompts || {}) }
    };
  }

  async function recordElevenLabsError({
    user,
    route,
    operation,
    modelId = null,
    projectName = null,
    jobId = null,
    externalGenerationId = null,
    err = null,
    errorMessage = null,
    httpStatus = null
  }) {
    const message = String(errorMessage || err?.message || 'ElevenLabs error').slice(0, 1000);
    const resolvedStatus = httpStatus || err?.upstreamStatus || null;
    const detail = err?.upstreamDetail ?? null;
    logElevenLabsError(logger, {
      route,
      operation,
      userId: user?.userId || null,
      userEmail: user?.email || null,
      modelId,
      projectName,
      jobId,
      externalGenerationId,
      httpStatus: resolvedStatus,
      message,
      detail
    });
    if (!user?.userId || typeof store?.putLog !== 'function') return;
    try {
      const now = new Date().toISOString();
      const logId = `log_${randomUUID()}`;
      await store.putLog({
        userId: user.userId,
        userEmail: user.email || null,
        logKey: `${now}#${logId}`,
        logId,
        eventType: 'elevenlabs_error',
        projectName: projectName || null,
        metadata: sanitizeLogPayload({
          route,
          operation,
          modelId,
          jobId,
          externalGenerationId,
          httpStatus: resolvedStatus,
          message,
          detail
        }),
        planAtTime: user.plan || 'pro',
        createdAt: now
      });
    } catch {
      // Audit log failures should not mask upstream errors.
    }
  }

  return {
    async handleRequest({ method = 'GET', path = '/', query = {}, headers = {}, body = '' }) {
      const upper = String(method || 'GET').toUpperCase();
      if (upper === 'OPTIONS') {
        return {
          statusCode: 204,
          headers: {
            'access-control-allow-origin': '*',
            'access-control-allow-headers': 'content-type, authorization',
            'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS'
          },
          body: ''
        };
      }

      const rawPath = String(path || '/');
      const qIdx = rawPath.indexOf('?');
      const pathOnly = qIdx >= 0 ? rawPath.slice(0, qIdx) : rawPath;
      if (qIdx >= 0) {
        query = { ...Object.fromEntries(new URLSearchParams(rawPath.slice(qIdx + 1)).entries()), ...(query || {}) };
      }
      const cleanPath = pathOnly.replace(/\/+$/, '') || '/';

      try {
        if (upper === 'GET' && cleanPath === '/health') {
          return json(200, { ok: true, store: store.kind, service: 'furniture-visualizer-backend' });
        }

        if (upper === 'GET' && (cleanPath === '/' || cleanPath === '/admin')) {
          return htmlResp(200, renderAdminHtml({ googleClientId, baseUrl: publicBaseUrl }));
        }

        // --- AUTH: SIGNUP ---
        if (upper === 'POST' && cleanPath === '/v1/auth/signup') {
          const data = parseJsonBody(body);
          const email = normalizeEmail(data.email);
          if (!isValidEmail(email)) return json(400, { error: 'Valid email address is required.' });
          const passwordHash = hashPassword(data.password);
          const existing = await store.getUserByEmail(email);
          if (existing) return json(409, { error: 'Account already exists for this email. Use login instead.' });

          const { role, plan } = await resolveRoleAndPlanForNewUser(email);
          const now = new Date().toISOString();
          const user = {
            userId: `usr_${randomUUID()}`,
            email,
            name: String(data.name || email.split('@')[0]).trim().slice(0, 120),
            passwordHash,
            authProvider: 'password',
            role,
            plan,
            createdAt: now,
            updatedAt: now
          };
          await store.putUser(user);
          const sessionToken = signSessionJwt({ sub: user.userId, email: user.email, role: user.role }, jwtSecret);
          const skill = data.createSkillToken !== false ? await issueSkillTokenForUser(user, data.tokenLabel || 'Skill CLI') : null;
          return json(201, {
            user: toPublicUser(user),
            sessionToken,
            skillToken: skill?.rawToken || null
          });
        }

        // --- AUTH: LOGIN ---
        if (upper === 'POST' && cleanPath === '/v1/auth/login') {
          const data = parseJsonBody(body);
          const email = normalizeEmail(data.email);
          if (!isValidEmail(email) || typeof data.password !== 'string') {
            return json(400, { error: 'Email and password are required.' });
          }
          const user = await store.getUserByEmail(email);
          if (!user || !user.passwordHash || !verifyPassword(data.password, user.passwordHash)) {
            return json(401, { error: 'Invalid email or password.' });
          }
          const sessionToken = signSessionJwt({ sub: user.userId, email: user.email, role: user.role }, jwtSecret);
          const skill = data.createSkillToken ? await issueSkillTokenForUser(user, data.tokenLabel || 'Skill CLI') : null;
          return json(200, {
            user: toPublicUser(user),
            sessionToken,
            skillToken: skill?.rawToken || null
          });
        }

        // --- AUTH: GMAIL / GOOGLE ID TOKEN ---
        if (upper === 'POST' && cleanPath === '/v1/auth/google') {
          const data = parseJsonBody(body);
          const verifier = verifyGoogleTokenFn || (tok => verifyGoogleIdToken(tok, { expectedClientId: googleClientId, fetchFn }));
          const gUser = await verifier(data.idToken);
          let user = await store.getUserByEmail(gUser.email);
          const now = new Date().toISOString();
          if (!user) {
            const { role, plan } = await resolveRoleAndPlanForNewUser(gUser.email);
            user = {
              userId: `usr_${randomUUID()}`,
              email: gUser.email,
              name: gUser.name,
              googleSub: gUser.sub,
              authProvider: 'google',
              role,
              plan,
              createdAt: now,
              updatedAt: now
            };
            await store.putUser(user);
          } else {
            user = await store.updateUser(user.userId, {
              googleSub: gUser.sub || user.googleSub,
              authProvider: user.authProvider || 'google',
              updatedAt: now
            });
          }
          const sessionToken = signSessionJwt({ sub: user.userId, email: user.email, role: user.role }, jwtSecret);
          const skill = data.createSkillToken !== false ? await issueSkillTokenForUser(user, data.tokenLabel || 'Skill CLI (Gmail)') : null;
          return json(200, {
            user: toPublicUser(user),
            sessionToken,
            skillToken: skill?.rawToken || null
          });
        }

        // --- AUTH: GOOGLE OAUTH2 REDIRECT FLOW (FOR BROWSER & CLI --google) ---
        if (upper === 'GET' && cleanPath === '/v1/auth/google/start') {
          if (!googleClientId || !googleClientSecret) {
            return json(501, { error: 'Google OAuth Client ID/Secret not configured on this server.' });
          }
          const host = headers.host || headers.Host || 'localhost:4100';
          const proto = headers['x-forwarded-proto'] || (host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https');
          const origin = publicBaseUrl || `${proto}://${host}`;
          const callbackUrl = `${origin}/v1/auth/google/callback`;
          const cliRedirect = typeof query.cli_redirect === 'string' && /^http:\/\/127\.0\.0\.1:\d+\//.test(query.cli_redirect)
            ? query.cli_redirect
            : '';
          const stateJwt = signSessionJwt({ kind: 'google_oauth', cliRedirect }, jwtSecret, 600);
          return redirectResp(buildGoogleAuthUrl({ clientId: googleClientId, redirectUri: callbackUrl, state: stateJwt }));
        }

        if (upper === 'GET' && cleanPath === '/v1/auth/google/callback') {
          if (!googleClientId || !googleClientSecret) {
            return json(501, { error: 'Google OAuth Client ID/Secret not configured.' });
          }
          if (!query.code || !query.state) return json(400, { error: 'Missing OAuth code or state.' });
          const stateClaims = verifySessionJwt(String(query.state), jwtSecret);
          if (!stateClaims || stateClaims.kind !== 'google_oauth') return json(400, { error: 'Invalid or expired OAuth state.' });

          const host = headers.host || headers.Host || 'localhost:4100';
          const proto = headers['x-forwarded-proto'] || (host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https');
          const origin = publicBaseUrl || `${proto}://${host}`;
          const callbackUrl = `${origin}/v1/auth/google/callback`;

          const gUser = await exchangeGoogleCode({
            code: String(query.code),
            clientId: googleClientId,
            clientSecret: googleClientSecret,
            redirectUri: callbackUrl,
            fetchFn
          });

          let user = await store.getUserByEmail(gUser.email);
          const now = new Date().toISOString();
          if (!user) {
            const { role, plan } = await resolveRoleAndPlanForNewUser(gUser.email);
            user = {
              userId: `usr_${randomUUID()}`,
              email: gUser.email,
              name: gUser.name,
              googleSub: gUser.sub,
              authProvider: 'google',
              role,
              plan,
              createdAt: now,
              updatedAt: now
            };
            await store.putUser(user);
          }

          if (stateClaims.cliRedirect && /^http:\/\/127\.0\.0\.1:\d+\//.test(stateClaims.cliRedirect)) {
            const skill = await issueSkillTokenForUser(user, 'Skill CLI (Gmail)');
            const url = new URL(stateClaims.cliRedirect);
            url.searchParams.set('token', skill.rawToken);
            url.searchParams.set('email', user.email);
            return redirectResp(url.toString());
          }
          const sessionToken = signSessionJwt({ sub: user.userId, email: user.email, role: user.role }, jwtSecret);
          return redirectResp(`/admin#session=${encodeURIComponent(sessionToken)}`);
        }

        // --- AUTHENTICATED USER ROUTES ---
        const auth = await authenticate(headers);
        if (!auth) return json(401, { error: 'Authentication required. Connect with email/password or Gmail.' });
        const { user } = auth;

        if (upper === 'GET' && cleanPath === '/v1/auth/me') {
          const [tokens, logs] = await Promise.all([
            store.listTokensByUser(user.userId),
            store.listLogsByUser(user.userId, 200)
          ]);
          return json(200, {
            user: toPublicUser(user),
            stats: {
              activeTokens: tokens.filter(t => !t.revokedAt).length,
              totalLogs: logs.length
            }
          });
        }

        // --- SKILL TOKENS ---
        if (upper === 'GET' && cleanPath === '/v1/tokens') {
          const list = await store.listTokensByUser(user.userId);
          return json(200, {
            tokens: list.map(({ tokenHash, ...rest }) => rest)
          });
        }

        if (upper === 'POST' && cleanPath === '/v1/tokens') {
          const data = parseJsonBody(body);
          const { rawToken, record } = await issueSkillTokenForUser(user, String(data.label || 'Skill CLI').slice(0, 80));
          const { tokenHash, ...safe } = record;
          return json(201, { token: safe, rawToken });
        }

        if (upper === 'DELETE' && cleanPath.startsWith('/v1/tokens/')) {
          const tokenId = decodeURIComponent(cleanPath.slice('/v1/tokens/'.length));
          const revoked = await store.revokeToken(tokenId, user.userId, new Date().toISOString());
          if (!revoked) return json(404, { error: 'Skill token not found.' });
          return json(200, { ok: true, tokenId });
        }

        // --- FREE GENERATION LOGGING ---
        if (upper === 'POST' && cleanPath === '/v1/logs') {
          const data = parseJsonBody(body);
          const createdAt = new Date().toISOString();
          const logId = `log_${randomUUID()}`;
          const entry = {
            userId: user.userId,
            userEmail: user.email,
            logKey: `${createdAt}#${logId}`,
            logId,
            eventType: String(data.eventType || 'export_html').slice(0, 64),
            projectName: data.projectName ? String(data.projectName).slice(0, 160) : null,
            brandName: data.brandName ? String(data.brandName).slice(0, 160) : null,
            dimensions: data.dimensions && typeof data.dimensions === 'object' ? data.dimensions : null,
            partCount: Number.isFinite(Number(data.partCount)) ? Number(data.partCount) : null,
            finishCount: Number.isFinite(Number(data.finishCount)) ? Number(data.finishCount) : null,
            jointCount: Number.isFinite(Number(data.jointCount)) ? Number(data.jointCount) : null,
            teaserStyle: data.teaserStyle ? String(data.teaserStyle).slice(0, 64) : null,
            teaserSeconds: Number.isFinite(Number(data.teaserSeconds)) ? Number(data.teaserSeconds) : null,
            htmlBytes: Number.isFinite(Number(data.htmlBytes)) ? Number(data.htmlBytes) : null,
            metadata: data.metadata && typeof data.metadata === 'object' ? data.metadata : null,
            planAtTime: user.plan || 'free',
            createdAt
          };
          await store.putLog(entry);
          return json(201, { ok: true, log: entry });
        }

        if (upper === 'GET' && cleanPath === '/v1/logs') {
          const limit = Math.max(1, Math.min(200, Number(query.limit) || 100));
          const scope = query.scope === 'all' && user.role === 'superadmin' ? 'all' : 'mine';
          const logs = scope === 'all'
            ? await store.listAllLogs(limit)
            : await store.listLogsByUser(user.userId, limit);
          return json(200, { scope, logs });
        }

        // --- PLAN UPGRADE / DOWNGRADE ---
        if (upper === 'POST' && cleanPath === '/v1/billing/upgrade') {
          const updated = await store.updateUser(user.userId, {
            plan: 'pro',
            upgradedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          });
          return json(200, { ok: true, user: toPublicUser(updated) });
        }

        if (upper === 'POST' && cleanPath === '/v1/billing/downgrade') {
          if (user.role === 'superadmin') {
            return json(400, { error: 'Superadmin accounts retain Pro access.' });
          }
          const updated = await store.updateUser(user.userId, {
            plan: 'free',
            updatedAt: new Date().toISOString()
          });
          return json(200, { ok: true, user: toPublicUser(updated) });
        }

        // --- SUPERADMIN ONLY: ELEVENLABS CONFIG & USERS ---
        if (cleanPath.startsWith('/v1/admin/')) {
          if (user.role !== 'superadmin') {
            return json(403, { error: 'Forbidden: Superadmin access required to view or edit ElevenLabs configuration.' });
          }

          if (upper === 'GET' && cleanPath === '/v1/admin/elevenlabs') {
            const cfg = await loadElevenLabsConfig();
            return json(200, sanitizeElevenLabsConfig(cfg));
          }

          if (upper === 'PUT' && cleanPath === '/v1/admin/elevenlabs') {
            const data = parseJsonBody(body);
            const current = await loadElevenLabsConfig();
            const next = {
              ...current,
              configKey: 'elevenlabs',
              baseUrl: data.baseUrl !== undefined ? String(data.baseUrl).trim().replace(/\/+$/, '') : current.baseUrl,
              imageModelId: data.imageModelId !== undefined ? (String(data.imageModelId).trim() || DEFAULT_ELEVENLABS_CONFIG.imageModelId) : current.imageModelId,
              videoModelId: data.videoModelId !== undefined ? (String(data.videoModelId).trim() || DEFAULT_VIDEO_MODEL_ID) : (current.videoModelId || DEFAULT_VIDEO_MODEL_ID),
              videoEditPrompt: data.videoEditPrompt !== undefined
                ? (String(data.videoEditPrompt).trim() || DEFAULT_VIDEO_EDIT_PROMPT)
                : (current.videoEditPrompt || DEFAULT_VIDEO_EDIT_PROMPT),
              defaultAspectRatio: data.defaultAspectRatio !== undefined ? String(data.defaultAspectRatio).trim() : current.defaultAspectRatio,
              defaultDurationSec: data.defaultDurationSec !== undefined ? Math.max(2, Math.min(15, Number(data.defaultDurationSec) || 5)) : current.defaultDurationSec,
              stylePrompts: data.stylePrompts && typeof data.stylePrompts === 'object'
                ? { ...HTML_MOVIE_STYLE_PROMPTS, ...data.stylePrompts }
                : current.stylePrompts,
              apiKey: data.apiKey !== undefined && String(data.apiKey).trim()
                ? String(data.apiKey).trim()
                : current.apiKey,
              updatedAt: new Date().toISOString(),
              updatedBy: user.email
            };
            await store.putConfig('elevenlabs', next);
            return json(200, sanitizeElevenLabsConfig(next));
          }

          if (upper === 'GET' && cleanPath === '/v1/admin/users') {
            const users = await store.listUsers();
            return json(200, { users: users.map(toPublicUser) });
          }

          if (upper === 'PATCH' && cleanPath.startsWith('/v1/admin/users/')) {
            const targetId = decodeURIComponent(cleanPath.slice('/v1/admin/users/'.length));
            const target = await store.getUserById(targetId);
            if (!target) return json(404, { error: 'User not found.' });
            const data = parseJsonBody(body);
            const patch = { updatedAt: new Date().toISOString() };
            if (data.plan === 'free' || data.plan === 'pro') patch.plan = data.plan;
            if (data.role === 'user' || data.role === 'superadmin') patch.role = data.role;
            const updated = await store.updateUser(targetId, patch);
            return json(200, { user: toPublicUser(updated) });
          }
        }

        // --- MEDIA STYLES (SAFE PUBLIC METADATA) ---
        if (upper === 'GET' && cleanPath === '/v1/media/styles') {
          const cfg = await loadElevenLabsConfig();
          const styles = {};
          for (const [id, info] of Object.entries(cfg.stylePrompts || HTML_MOVIE_STYLE_PROMPTS)) {
            styles[id] = { label: info.label || id };
          }
          return json(200, {
            styles,
            defaultVideoModelId: cfg.videoModelId || DEFAULT_VIDEO_MODEL_ID,
            videoEditPrompt: cfg.videoEditPrompt || DEFAULT_VIDEO_EDIT_PROMPT
          });
        }

        // --- PRO MEDIA GENERATION & MIRRORED FETCH (ELEVENLABS FLOWS) ---
        if (cleanPath.startsWith('/v1/media/')) {
          const cfg = await loadElevenLabsConfig();

          if (upper === 'GET' && cleanPath === '/v1/media/jobs') {
            const scope = query.scope === 'all' && user.role === 'superadmin' ? 'all' : 'mine';
            const rawJobs = scope === 'all'
              ? await store.listAllMediaJobs(100)
              : await store.listMediaJobsByUser(user.userId, 100);
            const counts = {
              total: rawJobs.length,
              images: rawJobs.filter(j => j.kind === 'image' || j.kind === 'style_image').length,
              videos: rawJobs.filter(j => j.kind === 'video').length
            };
            let jobs = rawJobs;
            const kindFilter = String(query.kind || '').trim();
            if (kindFilter === 'image') {
              jobs = jobs.filter(j => j.kind === 'image' || j.kind === 'style_image');
            } else if (kindFilter) {
              jobs = jobs.filter(j => j.kind === kindFilter);
            }
            const projectFilter = String(query.project || '').trim().toLowerCase();
            if (projectFilter) {
              jobs = jobs.filter(j => String(j.projectName || '').toLowerCase().includes(projectFilter));
            }
            return json(200, { scope, jobs, counts });
          }

          if (upper === 'GET' && cleanPath.startsWith('/v1/media/jobs/')) {
            const jobId = decodeURIComponent(cleanPath.slice('/v1/media/jobs/'.length));
            let job = await store.getMediaJob(user.userId, jobId);
            if (!job && user.role === 'superadmin') {
              job = await store.getMediaJobById(jobId);
            }
            if (!job) return json(404, { error: 'Media job not found.' });
            if (job.externalGenerationId && job.status !== 'completed' && job.status !== 'failed' && cfg.apiKey) {
              const prevStatus = job.status;
              let remote;
              try {
                remote = await fetchElevenLabsJobStatus({
                  config: cfg,
                  kind: job.kind === 'video' ? 'video' : 'image',
                  externalGenerationId: job.externalGenerationId,
                  fetchFn,
                  logger
                });
              } catch (err) {
                await recordElevenLabsError({
                  user,
                  route: cleanPath,
                  operation: 'poll_status',
                  modelId: job.modelId,
                  projectName: job.projectName,
                  jobId: job.jobId,
                  externalGenerationId: job.externalGenerationId,
                  err
                });
                throw err;
              }
              job = await store.updateMediaJob(job.userId, job.jobId, {
                status: remote.status,
                outputUrl: remote.outputUrl || job.outputUrl,
                errorMessage: remote.errorMessage || null,
                updatedAt: new Date().toISOString()
              });
              if (remote.status === 'failed' && prevStatus !== 'failed') {
                await recordElevenLabsError({
                  user,
                  route: cleanPath,
                  operation: 'poll_job_failed',
                  modelId: job.modelId,
                  projectName: job.projectName,
                  jobId: job.jobId,
                  externalGenerationId: job.externalGenerationId,
                  errorMessage: remote.errorMessage || 'ElevenLabs job failed',
                  err: { upstreamDetail: remote.raw }
                });
              }
            }
            return json(200, { job });
          }

          if (user.plan !== 'pro' && user.role !== 'superadmin') {
            return json(402, {
              error: 'Pro plan required for ElevenLabs AI image & video generation. Upgrade in your Admin Portal.',
              upgradeRequired: true
            });
          }

          if (upper === 'POST' && cleanPath === '/v1/media/style-images') {
            if (!cfg.apiKey) {
              return json(503, { error: 'ElevenLabs API key has not been configured yet by a superadmin.' });
            }
            const data = parseJsonBody(body);
            const style = HTML_MOVIE_STYLE_PROMPTS[data.style] || cfg.stylePrompts?.[data.style] ? data.style : 'showcase';
            const aspectRatio = String(data.aspectRatio || cfg.defaultAspectRatio || '16:9');
            const projectName = String(data.projectName || '').trim().slice(0, 160);
            const refs = Array.isArray(data.referenceImages) ? data.referenceImages : [];
            const userPrompt = String(data.prompt || '').trim();
            const count = Math.max(1, Math.min(4, Number(data.count) || 4));
            if (!userPrompt && !refs.length) {
              return json(400, { error: 'Provide a style prompt or reference images to generate style images.' });
            }

            const variants = buildStyleImagePrompts({
              userPrompt,
              projectName,
              style,
              count,
              stylePrompts: cfg.stylePrompts
            });
            const batchId = `batch_${randomUUID()}`;
            const now = new Date().toISOString();

            let jobs;
            try {
              jobs = await Promise.all(variants.map(async variant => {
                const submitted = await submitElevenLabsImage({
                  config: cfg,
                  prompt: variant.prompt,
                  aspectRatio,
                  referenceImages: refs,
                  fetchFn,
                  logger
                });
                const job = {
                  userId: user.userId,
                  userEmail: user.email,
                  jobId: `job_${randomUUID()}`,
                  batchId,
                  kind: 'style_image',
                  variantIndex: variant.variantIndex,
                  variantId: variant.variantId,
                  variantLabel: variant.variantLabel,
                  selected: false,
                  style,
                  projectName: projectName || null,
                  prompt: variant.prompt,
                  userPrompt: userPrompt || null,
                  modelId: cfg.imageModelId,
                  aspectRatio,
                  durationSec: null,
                  referenceCount: refs.length,
                  externalGenerationId: submitted.externalGenerationId,
                  status: submitted.status,
                  outputUrl: submitted.outputUrl || null,
                  createdAt: now,
                  updatedAt: now
                };
                await store.putMediaJob(job);
                return job;
              }));
            } catch (err) {
              await recordElevenLabsError({
                user,
                route: cleanPath,
                operation: 'submit_style_images',
                modelId: cfg.imageModelId,
                projectName,
                err
              });
              throw err;
            }

            const logId = `log_${randomUUID()}`;
            await store.putLog({
              userId: user.userId,
              userEmail: user.email,
              logKey: `${now}#${logId}`,
              logId,
              eventType: 'media_style_batch',
              projectName: projectName || null,
              teaserStyle: style,
              metadata: {
                batchId,
                count: jobs.length,
                jobIds: jobs.map(j => j.jobId),
                modelId: cfg.imageModelId,
                referenceCount: refs.length
              },
              planAtTime: user.plan || 'pro',
              createdAt: now
            });

            return json(201, { batchId, jobs });
          }

          if (upper === 'POST' && /^\/v1\/media\/style-images\/[^/]+\/select$/.test(cleanPath)) {
            const jobId = decodeURIComponent(cleanPath.slice('/v1/media/style-images/'.length, -'/select'.length));
            const job = await store.getMediaJob(user.userId, jobId);
            if (!job) return json(404, { error: 'Style image job not found.' });
            if (job.kind !== 'style_image' && job.kind !== 'image') {
              return json(400, { error: 'Selected job must be an image or style_image job.' });
            }
            const now = new Date().toISOString();
            if (job.batchId) {
              const all = await store.listMediaJobsByUser(user.userId);
              await Promise.all(
                all
                  .filter(item => item.batchId === job.batchId && item.jobId !== job.jobId && item.selected)
                  .map(item => store.updateMediaJob(user.userId, item.jobId, { selected: false, updatedAt: now }))
              );
            }
            const updated = await store.updateMediaJob(user.userId, job.jobId, {
              selected: true,
              selectedAt: now,
              updatedAt: now
            });
            return json(200, { job: updated, batchId: updated.batchId || null });
          }

          if (upper === 'POST' && (cleanPath === '/v1/media/image' || cleanPath === '/v1/media/video')) {
            const kind = cleanPath === '/v1/media/video' ? 'video' : 'image';
            if (!cfg.apiKey) {
              return json(503, { error: 'ElevenLabs API key has not been configured yet by a superadmin.' });
            }
            const data = parseJsonBody(body);
            const style = HTML_MOVIE_STYLE_PROMPTS[data.style] || cfg.stylePrompts?.[data.style] ? data.style : 'showcase';
            const durationSec = Math.max(2, Math.min(15, Number(data.durationSec) || cfg.defaultDurationSec || 5));
            const aspectRatio = String(data.aspectRatio || cfg.defaultAspectRatio || '16:9');
            const projectName = String(data.projectName || '').trim().slice(0, 160);
            const refs = Array.isArray(data.referenceImages) ? data.referenceImages : [];

            let videoRef = null;
            let sourceExternalId = null;
            let prompt;

            if (kind === 'video') {
              videoRef = toElevenLabsRef(data.referenceVideo || data.sourceVideo);
              if (!videoRef) {
                return json(400, { error: 'referenceVideo (your generated HTML teaser video) is required for Kling 4.0 Edit.' });
              }
              if (data.sourceJobId) {
                const sourceJob = await store.getMediaJob(user.userId, String(data.sourceJobId));
                if (!sourceJob) return json(404, { error: 'Referenced source image job not found.' });
                sourceExternalId = sourceJob.externalGenerationId;
              }
              if (!sourceExternalId && !refs.length) {
                return json(400, { error: 'A chosen style reference image (sourceJobId or referenceImages) is required alongside the reference video.' });
              }
              prompt = buildVideoEditPrompt({ config: cfg, userPrompt: data.prompt || '' });
            } else {
              prompt = buildStyledPrompt({
                style,
                projectName,
                userPrompt: data.prompt || '',
                kind: 'image',
                durationSec,
                stylePrompts: cfg.stylePrompts
              });
            }

            const videoModelId = cfg.videoModelId || DEFAULT_VIDEO_MODEL_ID;
            let submitted;
            try {
              submitted = kind === 'video'
                ? await submitElevenLabsVideo({
                    config: { ...cfg, videoModelId },
                    prompt,
                    aspectRatio,
                    durationSec,
                    referenceVideo: videoRef,
                    referenceImages: refs,
                    sourceGenerationId: sourceExternalId,
                    fetchFn,
                    logger
                  })
                : await submitElevenLabsImage({
                    config: cfg,
                    prompt,
                    aspectRatio,
                    referenceImages: refs,
                    fetchFn,
                    logger
                  });
            } catch (err) {
              await recordElevenLabsError({
                user,
                route: cleanPath,
                operation: kind === 'video' ? 'submit_video' : 'submit_image',
                modelId: kind === 'video' ? videoModelId : cfg.imageModelId,
                projectName,
                err
              });
              throw err;
            }

            const now = new Date().toISOString();
            const jobId = `job_${randomUUID()}`;
            const job = {
              userId: user.userId,
              userEmail: user.email,
              jobId,
              kind,
              style,
              projectName: projectName || null,
              prompt,
              modelId: kind === 'video' ? videoModelId : cfg.imageModelId,
              aspectRatio,
              durationSec: kind === 'video' ? durationSec : null,
              sourceJobId: kind === 'video' && data.sourceJobId ? String(data.sourceJobId) : null,
              hasReferenceVideo: kind === 'video',
              referenceCount: refs.length + (sourceExternalId ? 1 : 0),
              externalGenerationId: submitted.externalGenerationId,
              status: submitted.status,
              outputUrl: submitted.outputUrl || null,
              createdAt: now,
              updatedAt: now
            };
            await store.putMediaJob(job);

            const logId = `log_${randomUUID()}`;
            await store.putLog({
              userId: user.userId,
              userEmail: user.email,
              logKey: `${now}#${logId}`,
              logId,
              eventType: kind === 'video' ? 'media_video' : 'media_image',
              projectName: projectName || null,
              teaserStyle: style,
              teaserSeconds: kind === 'video' ? durationSec : null,
              metadata: {
                jobId,
                modelId: job.modelId,
                referenceCount: job.referenceCount,
                hasReferenceVideo: job.hasReferenceVideo,
                sourceJobId: job.sourceJobId
              },
              planAtTime: user.plan || 'pro',
              createdAt: now
            });

            return json(201, { job });
          }
        }

        return json(404, { error: `Route not found: ${upper} ${cleanPath}` });
      } catch (err) {
        const status = err.statusCode || 500;
        return json(status, { error: err.message || 'Internal server error' });
      }
    }
  };
}
