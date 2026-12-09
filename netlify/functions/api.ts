import crypto from 'node:crypto';
import { getStore } from '@netlify/blobs';

export const config = {
  path: '/api/*',
};

const MAX_AUTH_BODY_BYTES = 64 * 1024;
const MAX_WORKSPACE_BODY_BYTES = 4 * 1024 * 1024;
const INACTIVITY_TIMEOUT_MS = 5 * 60 * 1000;

// Pre-computed salted scrypt hashes for default account bootstrap (never plaintext)
const DEFAULT_USERNAME = 'RAJA';
const DEFAULT_PASSWORD_SALT = '8a3f9c2e1b4d7a6f5e0c3b2a9d8e7f1c';
const DEFAULT_PASSWORD_HASH =
  'dc3b5582fed0857d81ae1d5a7494f159635f91b13a34b55805de469e88c8e2d798f2f0de250c09ac652aab3a64719c62507dcf32c14116a9d72d2816026f95d9';

// Pre-computed salted scrypt hash for sensitive operations (edit / delete) verification
const DEFAULT_ACTION_PASSWORD_SALT = '4c7e2b9a6f1d803e5b2c9a4d7e1f8a3b';
const DEFAULT_ACTION_PASSWORD_HASH =
  '29c35e2e4e1b3ecd9ebe0e46423f15ef1ef3165fff2b21b4190c45c2f316d61217132ca3d08ed861de7440b635f8e64739ce9bf19a06b7d218f7d8c1f6f9c0b1';

// Stable cryptographic seed used to derive workspace vault identifier
const DEFAULT_VAULT_KEY_SEED =
  'b8759fa2efb2a7b0f41174bca0c34da3ef066ce53c8b7c79ef0c5d82cb498f45370d8def5063238248dbd71a84689ff94d77950db866a449a7ce93851fab1583';

interface StoredPasswordHash {
  salt: string;
  hash: string;
  updatedAt: string;
}

interface StoredWorkspaceEnvelope {
  data: Record<string, unknown>;
  version: number;
  updatedAt: string;
}

interface SessionPayload {
  sub: string;
  wid: string;
  exp: number;
  jti: string;
}

// In-memory fallback for non-Netlify local test runs only
const memoryBlobsFallback = new Map<string, unknown>();
const revokedTokens = new Map<string, number>();
const revokedJtis = new Map<string, number>();
const sessionLastActivity = new Map<string, { lastSeen: number; exp: number }>();
const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>();

let cachedSessionSecret: string | null = null;
const ephemeralFallbackSecret = crypto.randomBytes(32).toString('hex');

function isMissingBlobsEnvError(err: unknown): boolean {
  if (err instanceof Error) {
    if (err.name === 'MissingBlobsEnvironmentError') return true;
    if (
      err.message.includes('MissingBlobsEnvironmentError') ||
      err.message.includes('environment has not been configured')
    ) {
      return true;
    }
  }
  const msg = String(err);
  return (
    msg.includes('MissingBlobsEnvironmentError') ||
    msg.includes('environment has not been configured')
  );
}

async function readBlobJson<T>(storeName: string, key: string): Promise<T | null> {
  try {
    const store = getStore({ name: storeName, consistency: 'strong' });
    const value = (await store.get(key, { type: 'json' })) as T | null;
    return value ?? null;
  } catch (err) {
    if (isMissingBlobsEnvError(err)) {
      return (memoryBlobsFallback.get(`${storeName}:${key}`) as T | undefined) ?? null;
    }
    throw err;
  }
}

async function writeBlobJson(storeName: string, key: string, data: unknown): Promise<void> {
  try {
    const store = getStore({ name: storeName, consistency: 'strong' });
    await store.setJSON(key, data);
  } catch (err) {
    if (isMissingBlobsEnvError(err)) {
      memoryBlobsFallback.set(`${storeName}:${key}`, data);
      return;
    }
    throw err;
  }
}

async function getSessionSecret(): Promise<string> {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 32) {
    return envSecret;
  }
  if (cachedSessionSecret) {
    return cachedSessionSecret;
  }
  try {
    const stored = await readBlobJson<{ secret?: string }>('stockpro-auth', 'session_secret_v1');
    if (stored?.secret && /^[a-f0-9]{64}$/.test(stored.secret)) {
      cachedSessionSecret = stored.secret;
      return cachedSessionSecret;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    await writeBlobJson('stockpro-auth', 'session_secret_v1', {
      secret: generated,
      createdAt: new Date().toISOString(),
    });
    cachedSessionSecret = generated;
    return cachedSessionSecret;
  } catch {
    return ephemeralFallbackSecret;
  }
}

async function getStoredPasswordRecord(): Promise<StoredPasswordHash | null> {
  try {
    const parsed = await readBlobJson<Partial<StoredPasswordHash>>('stockpro-auth', 'admin_password_v1');
    if (
      parsed &&
      typeof parsed.salt === 'string' &&
      /^[a-f0-9]{32}$/.test(parsed.salt) &&
      typeof parsed.hash === 'string' &&
      /^[a-f0-9]{128}$/.test(parsed.hash)
    ) {
      return {
        salt: parsed.salt,
        hash: parsed.hash,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      };
    }
  } catch {
    // Fall back to env or bootstrap hash
  }
  return null;
}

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

async function verifyPassword(candidate: string): Promise<boolean> {
  const customRecord = await getStoredPasswordRecord();
  if (customRecord) {
    return safeEqualHex(scryptHash(candidate, customRecord.salt), customRecord.hash);
  }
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
  for (const [jti, info] of sessionLastActivity.entries()) {
    if (now > info.exp) {
      sessionLastActivity.delete(jti);
    } else if (now - info.lastSeen > INACTIVITY_TIMEOUT_MS) {
      sessionLastActivity.delete(jti);
      revokedJtis.set(jti, info.exp);
    }
  }
  for (const [jti, exp] of revokedJtis.entries()) {
    if (now > exp) {
      revokedJtis.delete(jti);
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

async function signSessionToken(
  username: string,
  workspaceId: string
): Promise<{ token: string; expiresAt: number }> {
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
  sessionLastActivity.set(jti, { lastSeen: now, exp: expiresAt });
  const secret = await getSessionSecret();
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return { token: `${encoded}.${sig}`, expiresAt };
}

async function verifySessionToken(token: string): Promise<SessionPayload | null> {
  if (!token || revokedTokens.has(token)) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const secret = await getSessionSecret();
  const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  if (!safeEqualHex(sig, expectedSig)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!payload.sub || !payload.wid || typeof payload.exp !== 'number' || !payload.jti) return null;
    if (!/^[a-z0-9_]{1,64}$/.test(payload.wid)) return null;
    if (revokedJtis.has(payload.jti)) return null;
    const now = Date.now();
    if (now > payload.exp) {
      sessionLastActivity.delete(payload.jti);
      return null;
    }
    const activity = sessionLastActivity.get(payload.jti);
    if (activity && now - activity.lastSeen > INACTIVITY_TIMEOUT_MS) {
      sessionLastActivity.delete(payload.jti);
      revokedJtis.set(payload.jti, payload.exp);
      revokedTokens.set(token, payload.exp);
      return null;
    }
    sessionLastActivity.set(payload.jti, { lastSeen: now, exp: payload.exp });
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

async function readJsonBody<T>(
  req: Request,
  maxBytes = MAX_AUTH_BODY_BYTES
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  const contentLength = Number(req.headers.get('content-length') || '0');
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return { ok: false, response: jsonResponse({ error: 'Requête trop volumineuse.' }, 413) };
  }
  let raw = '';
  try {
    raw = await req.text();
  } catch {
    return { ok: false, response: jsonResponse({ error: 'Corps de requête illisible.' }, 400) };
  }
  if (Buffer.byteLength(raw, 'utf8') > maxBytes) {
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

function validateWorkspaceStorePayload(
  candidate: unknown,
  enforcedWorkspaceId: string
): Record<string, unknown> | null {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return null;
  }
  const obj = candidate as Record<string, unknown>;
  if (!obj.workspace || typeof obj.workspace !== 'object' || Array.isArray(obj.workspace)) {
    return null;
  }
  const requiredArrays = [
    'products',
    'movements',
    'supplierInvoices',
    'technicianInvoices',
    'technicians',
    'suppliers',
    'equipments',
    'equipmentLoans',
  ] as const;

  for (const key of requiredArrays) {
    const arr = obj[key];
    if (!Array.isArray(arr)) {
      return null;
    }
    if (arr.some((item) => !item || typeof item !== 'object' || Array.isArray(item))) {
      return null;
    }
  }

  const wsObj = obj.workspace as Record<string, unknown>;
  const safeWs: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(wsObj)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    safeWs[k] = v;
  }
  return {
    workspace: {
      ...safeWs,
      id: enforcedWorkspaceId,
      workspaceId: enforcedWorkspaceId,
    },
    products: obj.products,
    movements: obj.movements,
    supplierInvoices: obj.supplierInvoices,
    technicianInvoices: obj.technicianInvoices,
    technicians: obj.technicians,
    suppliers: obj.suppliers,
    equipments: obj.equipments,
    equipmentLoans: obj.equipmentLoans,
  };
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
    if (username !== expectedUser || !(await verifyPassword(password))) {
      return jsonResponse({ error: 'Identifiant ou mot de passe incorrect.' }, 401);
    }

    const workspaceId = getWorkspaceId(expectedUser);
    const vaultProof = computeVaultProof(workspaceId);
    const { token, expiresAt } = await signSessionToken(expectedUser, workspaceId);

    return jsonResponse({
      token,
      username: expectedUser,
      workspaceId,
      vaultProof,
      expiresAt,
    });
  }

  if (method === 'GET' && route === '/auth/session') {
    const payload = await verifySessionToken(getBearerToken(req));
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
    const payload = await verifySessionToken(getBearerToken(req));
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

    const payload = await verifySessionToken(getBearerToken(req));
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

    const payload = await verifySessionToken(getBearerToken(req));
    if (!payload) {
      return jsonResponse({ error: 'Session expirée. Veuillez vous reconnecter.' }, 401);
    }

    const parsed = await readJsonBody<{ currentPassword?: unknown; newPassword?: unknown }>(req);
    if (!parsed.ok) return parsed.response;

    const currentPassword =
      typeof parsed.data.currentPassword === 'string' ? parsed.data.currentPassword.trim() : '';
    const newPassword =
      typeof parsed.data.newPassword === 'string' ? parsed.data.newPassword.trim() : '';

    if (!currentPassword || currentPassword.length > 128) {
      return jsonResponse({ error: 'Veuillez saisir votre ancien mot de passe.' }, 400);
    }
    if (!(await verifyPassword(currentPassword))) {
      return jsonResponse({ error: 'L’ancien mot de passe est incorrect.' }, 403);
    }
    if (newPassword.length < 6 || newPassword.length > 128) {
      return jsonResponse(
        { error: 'Le nouveau mot de passe doit contenir entre 6 et 128 caractères.' },
        400
      );
    }
    if (newPassword === currentPassword) {
      return jsonResponse(
        { error: 'Le nouveau mot de passe doit être différent de l’ancien.' },
        400
      );
    }

    const nextSalt = crypto.randomBytes(16).toString('hex');
    const nextRecord: StoredPasswordHash = {
      salt: nextSalt,
      hash: scryptHash(newPassword, nextSalt),
      updatedAt: new Date().toISOString(),
    };

    try {
      await writeBlobJson('stockpro-auth', 'admin_password_v1', nextRecord);
      return jsonResponse({ ok: true, updatedAt: nextRecord.updatedAt });
    } catch {
      return jsonResponse({ error: 'Impossible d’enregistrer le nouveau mot de passe.' }, 500);
    }
  }

  if (method === 'POST' && route === '/auth/logout') {
    const token = getBearerToken(req);
    if (token) {
      const payload = await verifySessionToken(token);
      const exp = payload?.exp ?? Date.now() + 12 * 60 * 60 * 1000;
      if (payload?.jti) {
        sessionLastActivity.delete(payload.jti);
        revokedJtis.set(payload.jti, exp);
      }
      revokedTokens.set(token, exp);
    }
    return jsonResponse({ ok: true });
  }

  // Cloud-synced workspace storage strictly scoped to the authenticated user's workspaceId
  if (method === 'GET' && route === '/workspace') {
    const payload = await verifySessionToken(getBearerToken(req));
    if (!payload) {
      return jsonResponse({ error: 'Session expirée. Veuillez vous reconnecter.' }, 401);
    }

    try {
      const stored = await readBlobJson<StoredWorkspaceEnvelope>(
        'stockpro-data',
        `workspace:${payload.wid}`
      );
      if (!stored || !stored.data) {
        return jsonResponse({ exists: false, data: null, version: 0 });
      }
      return jsonResponse({
        exists: true,
        data: stored.data,
        version: typeof stored.version === 'number' ? stored.version : 1,
        updatedAt: stored.updatedAt ?? null,
      });
    } catch {
      return jsonResponse(
        { error: 'Impossible de charger les données synchronisées depuis le serveur.' },
        500
      );
    }
  }

  if (method === 'PUT' && route === '/workspace') {
    const payload = await verifySessionToken(getBearerToken(req));
    if (!payload) {
      return jsonResponse({ error: 'Session expirée. Veuillez vous reconnecter.' }, 401);
    }

    const parsed = await readJsonBody<{ data?: unknown }>(req, MAX_WORKSPACE_BODY_BYTES);
    if (!parsed.ok) return parsed.response;

    const validated = validateWorkspaceStorePayload(parsed.data.data, payload.wid);
    if (!validated) {
      return jsonResponse({ error: 'Structure de données de l’espace invalide.' }, 400);
    }

    try {
      const existing = await readBlobJson<StoredWorkspaceEnvelope>(
        'stockpro-data',
        `workspace:${payload.wid}`
      ).catch(() => null);
      const prevVersion =
        existing && typeof existing.version === 'number' && Number.isFinite(existing.version)
          ? existing.version
          : 0;
      const version = Math.max(Date.now(), prevVersion + 1);
      const updatedAt = new Date().toISOString();
      const envelope: StoredWorkspaceEnvelope = {
        data: validated,
        version,
        updatedAt,
      };
      await writeBlobJson('stockpro-data', `workspace:${payload.wid}`, envelope);
      return jsonResponse({ ok: true, version, updatedAt });
    } catch {
      return jsonResponse(
        { error: 'Impossible d’enregistrer les données sur le serveur.' },
        500
      );
    }
  }

  return jsonResponse({ error: 'Route API introuvable.' }, 404);
};
