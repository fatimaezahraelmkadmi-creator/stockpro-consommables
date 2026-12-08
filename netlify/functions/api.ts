import crypto from 'node:crypto';

export const config = {
  path: '/api/*',
};

const MAX_BODY_BYTES = 64 * 1024;
const INACTIVITY_TIMEOUT_MS = 5 * 60 * 1000;

// Cryptographic signing key (read from Netlify env var SESSION_SECRET, or ephemeral 32-byte fallback)
const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

// Pre-computed salted scrypt hashes for default account bootstrap (never plaintext)
const DEFAULT_USERNAME = 'RAJA';
const DEFAULT_PASSWORD_SALT = '8a3f9c2e1b4d7a6f5e0c3b2a9d8e7f1c';
const DEFAULT_PASSWORD_HASH =
  'dc3b5582fed0857d81ae1d5a7494f159635f91b13a34b55805de469e88c8e2d798f2f0de250c09ac652aab3a64719c62507dcf32c14116a9d72d2816026f95d9';

// Pre-computed salted scrypt hash for sensitive operations (edit / delete) verification
const DEFAULT_ACTION_PASSWORD_SALT = '4c7e2b9a6f1d803e5b2c9a4d7e1f8a3b';
const DEFAULT_ACTION_PASSWORD_HASH =
  '29c35e2e4e1b3ecd9ebe0e46423f15ef1ef3165fff2b21b4190c45c2f316d61217132ca3d08ed861de7440b635f8e64739ce9bf19a06b7d218f7d8c1f6f9c0b1';

// Stable cryptographic seed used to derive the Firestore workspace vault proof
const DEFAULT_VAULT_KEY_SEED =
  'b8759fa2efb2a7b0f41174bca0c34da3ef066ce53c8b7c79ef0c5d82cb498f45370d8def5063238248dbd71a84689ff94d77950db866a449a7ce93851fab1583';

interface SessionPayload {
  sub: string;
  wid: string;
  exp: number;
  jti: string;
}

const revokedTokens = new Map<string, number>();
const sessionLastActivity = new Map<string, number>();
const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>();

function scryptHash(secret: string, salt: string): string {
  return crypto.scryptSync(secret, salt, 64).toString('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function getExpectedUsername(): string {
  return (process.env.STOCK_ADMIN_USERNAME?.trim() || DEFAULT_USERNAME).toUpperCase();
}

function verifyPassword(candidate: string): boolean {
  const envPass = process.env.STOCK_ADMIN_PASSWORD?.trim();
  if (envPass) {
    const salt = 'env_pw_salt_v1';
    return safeEqualHex(scryptHash(candidate, salt), scryptHash(envPass, salt));
  }
  return safeEqualHex(scryptHash(candidate, DEFAULT_PASSWORD_SALT), DEFAULT_PASSWORD_HASH);
}

function verifyActionPassword(candidate: string): boolean {
  const envActionPass = process.env.STOCK_ACTION_PASSWORD?.trim();
  if (envActionPass) {
    const salt = 'env_action_pw_salt_v1';
    return safeEqualHex(scryptHash(candidate, salt), scryptHash(envActionPass, salt));
  }
  return safeEqualHex(
    scryptHash(candidate, DEFAULT_ACTION_PASSWORD_SALT),
    DEFAULT_ACTION_PASSWORD_HASH
  );
}

function getWorkspaceId(username: string): string {
  const clean = username.toLowerCase().replace(/[^a-z0-9]/g, '');
  return `ws_${clean || 'stock'}_consumables`;
}

function computeVaultProof(workspaceId: string): string {
  const legacyEnvSeed = process.env.STOCK_RECOVERY_PASSWORD?.trim();
  const keyMaterial = legacyEnvSeed
    ? scryptHash(legacyEnvSeed, 'env_rec_salt_v1')
    : DEFAULT_VAULT_KEY_SEED;
  return crypto.createHmac('sha256', keyMaterial).update(workspaceId).digest('hex');
}

function pruneExpiredState(now: number): void {
  for (const [jti, lastSeen] of sessionLastActivity.entries()) {
    if (now - lastSeen > INACTIVITY_TIMEOUT_MS) {
      sessionLastActivity.delete(jti);
    }
  }
  for (const [tok, exp] of revokedTokens.entries()) {
    if (now > exp) {
      revokedTokens.delete(tok);
    }
  }
  for (const [ip, bucket] of rateLimitBuckets.entries()) {
    if (now > bucket.resetAt) {
      rateLimitBuckets.delete(ip);
    }
  }
}

function signSessionToken(username: string, workspaceId: string): { token: string; expiresAt: number } {
  const now = Date.now();
  pruneExpiredState(now);
  const expiresAt = now + 12 * 60 * 60 * 1000;
  const jti = crypto.randomBytes(12).toString('hex');
  const payload: SessionPayload = {
    sub: username,
    wid: workspaceId,
    exp: expiresAt,
    jti,
  };
  sessionLastActivity.set(jti, now);
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return { token: `${encoded}.${sig}`, expiresAt };
}

function verifySessionToken(token: string): SessionPayload | null {
  if (!token || revokedTokens.has(token)) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  if (!safeEqualHex(sig, expectedSig)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!payload.sub || !payload.wid || typeof payload.exp !== 'number' || !payload.jti) return null;
    const now = Date.now();
    if (now > payload.exp) {
      sessionLastActivity.delete(payload.jti);
      return null;
    }
    const lastSeen = sessionLastActivity.get(payload.jti);
    if (lastSeen !== undefined && now - lastSeen > INACTIVITY_TIMEOUT_MS) {
      sessionLastActivity.delete(payload.jti);
      revokedTokens.set(token, payload.exp);
      return null;
    }
    sessionLastActivity.set(payload.jti, now);
    return payload;
  } catch {
    return null;
  }
}

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  if (rateLimitBuckets.size > 500) {
    pruneExpiredState(now);
  }
  const bucket = rateLimitBuckets.get(ip);
  if (!bucket || now > bucket.resetAt) {
    rateLimitBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (bucket.count >= 25) return false;
  bucket.count += 1;
  return true;
}

function getClientIp(req: Request): string {
  const nfIp = req.headers.get('x-nf-client-connection-ip')?.trim();
  if (nfIp) return nfIp;
  const forwarded = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || 'unknown';
}

function getBearerToken(req: Request): string {
  const authHeader = req.headers.get('authorization') || '';
  return authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

async function readJsonBody<T>(req: Request): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  const contentLength = Number(req.headers.get('content-length') || '0');
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return { ok: false, response: jsonResponse({ error: 'Requête trop volumineuse.' }, 413) };
  }
  const raw = await req.text();
  if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) {
    return { ok: false, response: jsonResponse({ error: 'Requête trop volumineuse.' }, 413) };
  }
  if (!raw.trim()) {
    return { ok: true, data: {} as T };
  }
  try {
    const parsed = JSON.parse(raw) as T;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, response: jsonResponse({ error: 'Corps JSON invalide.' }, 400) };
    }
    return { ok: true, data: parsed };
  } catch {
    return { ok: false, response: jsonResponse({ error: 'Corps JSON invalide.' }, 400) };
  }
}

function normalizeRoute(urlStr: string): string {
  const { pathname } = new URL(urlStr);
  if (pathname.startsWith('/.netlify/functions/api')) {
    return pathname.slice('/.netlify/functions/api'.length) || '/';
  }
  if (pathname.startsWith('/api')) {
    return pathname.slice('/api'.length) || '/';
  }
  return pathname;
}

export default async (req: Request): Promise<Response> => {
  const method = req.method.toUpperCase();
  const route = normalizeRoute(req.url);

  if (method === 'GET' && route === '/health') {
    return jsonResponse({ ok: true });
  }

  if (method === 'POST' && route === '/auth/login') {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip)) {
      return jsonResponse({ error: 'Trop de tentatives. Veuillez patienter une minute.' }, 429);
    }

    const parsed = await readJsonBody<{ username?: unknown; password?: unknown }>(req);
    if (!parsed.ok) return parsed.response;

    const username = typeof parsed.data.username === 'string' ? parsed.data.username.trim().toUpperCase() : '';
    const password = typeof parsed.data.password === 'string' ? parsed.data.password.trim() : '';

    if (!username || !password || username.length > 64 || password.length > 128) {
      return jsonResponse(
        { error: 'Veuillez saisir un identifiant et un mot de passe valides.' },
        400
      );
    }

    const expectedUser = getExpectedUsername();
    if (username !== expectedUser || !verifyPassword(password)) {
      return jsonResponse({ error: 'Identifiant ou mot de passe incorrect.' }, 401);
    }

    const workspaceId = getWorkspaceId(expectedUser);
    const vaultProof = computeVaultProof(workspaceId);
    const { token, expiresAt } = signSessionToken(expectedUser, workspaceId);

    return jsonResponse({
      token,
      username: expectedUser,
      workspaceId,
      vaultProof,
      expiresAt,
    });
  }

  if (method === 'GET' && route === '/auth/session') {
    const payload = verifySessionToken(getBearerToken(req));
    if (!payload) {
      return jsonResponse({ authenticated: false }, 401);
    }
    return jsonResponse({
      authenticated: true,
      username: payload.sub,
      workspaceId: payload.wid,
      vaultProof: computeVaultProof(payload.wid),
      expiresAt: payload.exp,
    });
  }

  if (method === 'POST' && route === '/auth/ping') {
    const payload = verifySessionToken(getBearerToken(req));
    if (!payload) {
      return jsonResponse({ ok: false, expired: true }, 401);
    }
    return jsonResponse({ ok: true });
  }

  if (method === 'POST' && route === '/auth/verify-action') {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip)) {
      return jsonResponse({ error: 'Trop de tentatives. Veuillez patienter une minute.' }, 429);
    }

    const payload = verifySessionToken(getBearerToken(req));
    if (!payload) {
      return jsonResponse({ error: 'Session expirée. Veuillez vous reconnecter.' }, 401);
    }

    const parsed = await readJsonBody<{ password?: unknown }>(req);
    if (!parsed.ok) return parsed.response;

    const password = typeof parsed.data.password === 'string' ? parsed.data.password.trim() : '';
    if (!password || password.length > 128) {
      return jsonResponse({ error: 'Veuillez saisir le mot de passe.' }, 400);
    }

    if (!verifyActionPassword(password)) {
      return jsonResponse({ error: 'Mot de passe de sécurité incorrect.' }, 403);
    }

    return jsonResponse({ verified: true });
  }

  if (method === 'POST' && route === '/auth/change-password') {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip)) {
      return jsonResponse({ error: 'Trop de tentatives. Veuillez patienter une minute.' }, 429);
    }

    const payload = verifySessionToken(getBearerToken(req));
    if (!payload) {
      return jsonResponse({ error: 'Session expirée. Veuillez vous reconnecter.' }, 401);
    }

    const parsed = await readJsonBody<{ currentPassword?: unknown; newPassword?: unknown }>(req);
    if (!parsed.ok) return parsed.response;

    const currentPassword =
      typeof parsed.data.currentPassword === 'string' ? parsed.data.currentPassword.trim() : '';
    if (!currentPassword || !verifyPassword(currentPassword)) {
      return jsonResponse({ error: 'L’ancien mot de passe est incorrect.' }, 403);
    }

    return jsonResponse(
      {
        error:
          'Sur Netlify, modifiez le mot de passe dans Site configuration → Environment variables (variable STOCK_ADMIN_PASSWORD), puis redéployez le site.',
      },
      400
    );
  }

  if (method === 'POST' && route === '/auth/logout') {
    const token = getBearerToken(req);
    if (token) {
      const payload = verifySessionToken(token);
      if (payload?.jti) {
        sessionLastActivity.delete(payload.jti);
      }
      revokedTokens.set(token, payload?.exp ?? Date.now() + 12 * 60 * 60 * 1000);
    }
    return jsonResponse({ ok: true });
  }

  return jsonResponse({ error: 'Route API introuvable.' }, 404);
};
