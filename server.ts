import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const WORKSPACE_DATA_DIR = path.resolve(__dirname, '.stockpro-data');

function loadOrCreateSessionSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 32) {
    return envSecret;
  }
  const secretPath = path.resolve(WORKSPACE_DATA_DIR, '.session-secret');
  if (secretPath.startsWith(WORKSPACE_DATA_DIR + path.sep)) {
    try {
      if (fs.existsSync(secretPath)) {
        const stored = fs.readFileSync(secretPath, 'utf8').trim();
        if (/^[a-f0-9]{64}$/.test(stored)) {
          return stored;
        }
      }
      const generated = crypto.randomBytes(32).toString('hex');
      fs.mkdirSync(WORKSPACE_DATA_DIR, { recursive: true, mode: 0o700 });
      fs.writeFileSync(secretPath, generated, { encoding: 'utf8', mode: 0o600 });
      return generated;
    } catch {
      // Fall back to ephemeral secret if filesystem is read-only
    }
  }
  return crypto.randomBytes(32).toString('hex');
}

// Cryptographic signing key (persisted locally so restarts do not drop active sessions)
const SESSION_SECRET = loadOrCreateSessionSecret();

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

interface StoredPasswordHash {
  salt: string;
  hash: string;
  updatedAt: string;
}

const CREDENTIALS_STORE_PATH = path.resolve(__dirname, '.stockpro-credentials.json');
let customPasswordRecord: StoredPasswordHash | null = loadStoredPasswordHash();

function loadStoredPasswordHash(): StoredPasswordHash | null {
  if (!CREDENTIALS_STORE_PATH.startsWith(__dirname + path.sep)) return null;
  try {
    if (!fs.existsSync(CREDENTIALS_STORE_PATH)) return null;
    const raw = fs.readFileSync(CREDENTIALS_STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoredPasswordHash>;
    if (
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
    // Ignore unreadable or malformed credential hash store
  }
  return null;
}

function saveStoredPasswordHash(record: StoredPasswordHash): void {
  if (!CREDENTIALS_STORE_PATH.startsWith(__dirname + path.sep)) {
    throw new Error('Chemin de stockage invalide.');
  }
  fs.writeFileSync(CREDENTIALS_STORE_PATH, JSON.stringify(record, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
}

const INACTIVITY_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes of inactivity
const revokedTokens = new Map<string, number>();
const revokedJtis = new Map<string, number>();
const sessionLastActivity = new Map<string, { lastSeen: number; exp: number }>();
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
  if (customPasswordRecord) {
    return safeEqualHex(scryptHash(candidate, customPasswordRecord.salt), customPasswordRecord.hash);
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
  // Preserve exact vault proof derivation so existing Firestore workspace data stays linked across devices
  const legacyEnvSeed = process.env.STOCK_RECOVERY_PASSWORD?.trim();
  const keyMaterial = legacyEnvSeed
    ? scryptHash(legacyEnvSeed, 'env_rec_salt_v1')
    : DEFAULT_VAULT_KEY_SEED;
  return crypto.createHmac('sha256', keyMaterial).update(workspaceId).digest('hex');
}

interface SessionPayload {
  sub: string;
  wid: string;
  exp: number;
  jti: string;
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

function signSessionToken(username: string, workspaceId: string): { token: string; expiresAt: number } {
  const now = Date.now();
  pruneExpiredState(now);
  const expiresAt = now + 12 * 60 * 60 * 1000; // 12 hours max lifetime
  const jti = crypto.randomBytes(12).toString('hex');
  const payload: SessionPayload = {
    sub: username,
    wid: workspaceId,
    exp: expiresAt,
    jti,
  };
  sessionLastActivity.set(jti, { lastSeen: now, exp: expiresAt });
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

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use('/api/auth', express.json({ limit: '64kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/auth/login', (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(ip)) {
      res.status(429).json({ error: 'Trop de tentatives. Veuillez patienter une minute.' });
      return;
    }

    const body =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as { username?: unknown; password?: unknown })
        : {};
    const username = typeof body.username === 'string' ? body.username.trim().toUpperCase() : '';
    const password = typeof body.password === 'string' ? body.password.trim() : '';

    if (!username || !password || username.length > 64 || password.length > 128) {
      res.status(400).json({ error: 'Veuillez saisir un identifiant et un mot de passe valides.' });
      return;
    }

    const expectedUser = getExpectedUsername();
    if (username !== expectedUser || !verifyPassword(password)) {
      res.status(401).json({ error: 'Identifiant ou mot de passe incorrect.' });
      return;
    }

    const workspaceId = getWorkspaceId(expectedUser);
    const vaultProof = computeVaultProof(workspaceId);
    const { token, expiresAt } = signSessionToken(expectedUser, workspaceId);

    res.json({
      token,
      username: expectedUser,
      workspaceId,
      vaultProof,
      expiresAt,
    });
  });

  app.get('/api/auth/session', (req, res) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const payload = verifySessionToken(token);
    if (!payload) {
      res.status(401).json({ authenticated: false });
      return;
    }
    res.json({
      authenticated: true,
      username: payload.sub,
      workspaceId: payload.wid,
      vaultProof: computeVaultProof(payload.wid),
      expiresAt: payload.exp,
    });
  });

  app.post('/api/auth/ping', (req, res) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const payload = verifySessionToken(token);
    if (!payload) {
      res.status(401).json({ ok: false, expired: true });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/auth/verify-action', (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(ip)) {
      res.status(429).json({ error: 'Trop de tentatives. Veuillez patienter une minute.' });
      return;
    }

    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const payload = verifySessionToken(token);
    if (!payload) {
      res.status(401).json({ error: 'Session expirée. Veuillez vous reconnecter.' });
      return;
    }

    const body =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as { password?: unknown })
        : {};
    const password = typeof body.password === 'string' ? body.password.trim() : '';
    if (!password || password.length > 128) {
      res.status(400).json({ error: 'Veuillez saisir le mot de passe.' });
      return;
    }

    if (!verifyActionPassword(password)) {
      res.status(403).json({ error: 'Mot de passe de sécurité incorrect.' });
      return;
    }

    res.json({ verified: true });
  });

  app.post('/api/auth/change-password', (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(ip)) {
      res.status(429).json({ error: 'Trop de tentatives. Veuillez patienter une minute.' });
      return;
    }

    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const payload = verifySessionToken(token);
    if (!payload) {
      res.status(401).json({ error: 'Session expirée. Veuillez vous reconnecter.' });
      return;
    }

    const body =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as { currentPassword?: unknown; newPassword?: unknown })
        : {};
    const currentPassword =
      typeof body.currentPassword === 'string' ? body.currentPassword.trim() : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword.trim() : '';

    if (!currentPassword || currentPassword.length > 128) {
      res.status(400).json({ error: 'Veuillez saisir votre ancien mot de passe.' });
      return;
    }
    if (!verifyPassword(currentPassword)) {
      res.status(403).json({ error: 'L’ancien mot de passe est incorrect.' });
      return;
    }
    if (newPassword.length < 6 || newPassword.length > 128) {
      res
        .status(400)
        .json({ error: 'Le nouveau mot de passe doit contenir entre 6 et 128 caractères.' });
      return;
    }
    if (newPassword === currentPassword) {
      res
        .status(400)
        .json({ error: 'Le nouveau mot de passe doit être différent de l’ancien.' });
      return;
    }

    const nextSalt = crypto.randomBytes(16).toString('hex');
    const nextRecord: StoredPasswordHash = {
      salt: nextSalt,
      hash: scryptHash(newPassword, nextSalt),
      updatedAt: new Date().toISOString(),
    };

    try {
      saveStoredPasswordHash(nextRecord);
      customPasswordRecord = nextRecord;
      res.json({ ok: true, updatedAt: nextRecord.updatedAt });
    } catch {
      res.status(500).json({ error: 'Impossible d’enregistrer le nouveau mot de passe.' });
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (token) {
      const payload = verifySessionToken(token);
      const exp = payload?.exp ?? Date.now() + 12 * 60 * 60 * 1000;
      if (payload?.jti) {
        sessionLastActivity.delete(payload.jti);
        revokedJtis.set(payload.jti, exp);
      }
      revokedTokens.set(token, exp);
    }
    res.json({ ok: true });
  });

  // Server-persisted workspace storage linked strictly to the verified account token

  function getSafeWorkspaceFilePath(workspaceId: string): string | null {
    if (!/^[a-z0-9_]{1,64}$/.test(workspaceId)) return null;
    const resolved = path.resolve(WORKSPACE_DATA_DIR, `${workspaceId}.json`);
    if (!resolved.startsWith(WORKSPACE_DATA_DIR + path.sep)) return null;
    return resolved;
  }

  function validateWorkspacePayload(
    candidate: unknown,
    enforcedWorkspaceId: string
  ): Record<string, unknown> | null {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return null;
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
      if (!Array.isArray(arr)) return null;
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

  app.get('/api/workspace', (req, res) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const payload = verifySessionToken(token);
    if (!payload) {
      res.status(401).json({ error: 'Session expirée. Veuillez vous reconnecter.' });
      return;
    }

    const filePath = getSafeWorkspaceFilePath(payload.wid);
    if (!filePath) {
      res.status(400).json({ error: 'Identifiant d’espace invalide.' });
      return;
    }

    try {
      if (!fs.existsSync(filePath)) {
        res.json({ exists: false, data: null, version: 0 });
        return;
      }
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw) as {
        data?: Record<string, unknown>;
        version?: number;
        updatedAt?: string;
      };
      if (!parsed?.data) {
        res.json({ exists: false, data: null, version: 0 });
        return;
      }
      res.json({
        exists: true,
        data: parsed.data,
        version: typeof parsed.version === 'number' ? parsed.version : 1,
        updatedAt: parsed.updatedAt ?? null,
      });
    } catch {
      res.status(500).json({ error: 'Impossible de charger les données de votre compte.' });
    }
  });

  app.put('/api/workspace', express.json({ limit: '4mb' }), (req, res) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const payload = verifySessionToken(token);
    if (!payload) {
      res.status(401).json({ error: 'Session expirée. Veuillez vous reconnecter.' });
      return;
    }

    const filePath = getSafeWorkspaceFilePath(payload.wid);
    if (!filePath) {
      res.status(400).json({ error: 'Identifiant d’espace invalide.' });
      return;
    }

    const body =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as { data?: unknown })
        : {};
    const validated = validateWorkspacePayload(body.data, payload.wid);
    if (!validated) {
      res.status(400).json({ error: 'Structure de données de l’espace invalide.' });
      return;
    }

    let prevVersion = 0;
    try {
      if (fs.existsSync(filePath)) {
        const existing = JSON.parse(fs.readFileSync(filePath, 'utf8')) as { version?: number };
        if (typeof existing?.version === 'number' && Number.isFinite(existing.version)) {
          prevVersion = existing.version;
        }
      }
    } catch {
      prevVersion = 0;
    }

    const version = Math.max(Date.now(), prevVersion + 1);
    const updatedAt = new Date().toISOString();
    const envelope = { data: validated, version, updatedAt };

    try {
      fs.mkdirSync(WORKSPACE_DATA_DIR, { recursive: true, mode: 0o700 });
      const tmpPath = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(envelope), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpPath, filePath);
      res.json({ ok: true, version, updatedAt });
    } catch {
      res.status(500).json({ error: 'Impossible d’enregistrer les données sur le serveur.' });
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Route API introuvable.' });
  });

  app.use(
    (
      err: Error & { status?: number; type?: string },
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (req.path.startsWith('/api/')) {
        if (err.type === 'entity.too.large') {
          res.status(413).json({ error: 'Requête trop volumineuse.' });
          return;
        }
        if (err instanceof SyntaxError || err.status === 400) {
          res.status(400).json({ error: 'Corps JSON invalide.' });
          return;
        }
        res.status(500).json({ error: 'Erreur interne du serveur.' });
        return;
      }
      next(err);
    }
  );

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`StockPro server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
