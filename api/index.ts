import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';

dotenv.config();

const ROOT_DIR = process.cwd();
const IS_VERCEL = Boolean(process.env.VERCEL);
const DATA_DIR = IS_VERCEL
  ? path.resolve(os.tmpdir(), 'gmd-data')
  : path.resolve(ROOT_DIR, '.data');
const SETTINGS_FILE = path.resolve(DATA_DIR, 'site-settings.json');
const AUTH_FILE = path.resolve(DATA_DIR, 'admin-auth.json');

const SESSION_SECRET =
  (process.env.ADMIN_SESSION_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

export interface ProductOverride {
  prix?: number;
  hidden?: boolean;
  description?: string;
}

export interface SiteSettings {
  contactEmail: string;
  ordersEmail: string;
  supportEmail: string;
  whatsapp: string;
  phoneDisplay: string;
  whatsappCatalogue: string;
  showroomAddress: string;
  signature: string;
  horaires: string[];
  promoActive: boolean;
  promoMessage: string;
  promoHoursText: string;
  promoAutoHideSeconds: number;
  promoDiscountPercent: number;
  promoEndDate: string;
  creditMinMonths: number;
  creditMaxMonths: number;
  creditNote: string;
  productOverrides: Record<string, ProductOverride>;
  updatedAt: string;
}

interface AdminAuthRecord {
  adminEmail: string;
  salt: string;
  hash: string;
  createdAt: string;
  updatedAt?: string;
}

interface CatalogSummaryItem {
  id: string;
  nom: string;
  categorie: string;
  prix: number;
  description: string;
  image: string;
}

interface TokenPayload {
  sub: string;
  role: 'admin';
  iat: number;
  exp: number;
}

const DEFAULT_SETTINGS: SiteSettings = {
  contactEmail: 'contact@galassymeubledecor.shop',
  ordersEmail: 'commandes@galassymeubledecor.shop',
  supportEmail: 'sav@galassymeubledecor.shop',
  whatsapp: '22959537793',
  phoneDisplay: '+229 59 53 77 93',
  whatsappCatalogue: 'https://wa.me/c/22959537793',
  showroomAddress: 'Calavi-Kpota, immeuble après SOS, direction UAC — Abomey-Calavi, Bénin',
  signature:
    'Nous donnons vie à vos envies pour faire de votre intérieur un espace unique et élégant.',
  horaires: ['Lundi - Dimanche : 07h30 – 21h00'],
  promoActive: true,
  promoMessage: 'Joyeuses fêtes chez GALASSY MEUBLE DÉCOR',
  promoHoursText: 'Ouvert tous les jours : 07h30 – 21h00',
  promoAutoHideSeconds: 9,
  promoDiscountPercent: 0,
  promoEndDate: '',
  creditMinMonths: 1,
  creditMaxMonths: 6,
  creditNote: 'Conditions précisées par un conseiller GALASSY MEUBLE DÉCOR lors de votre demande.',
  productOverrides: {},
  updatedAt: new Date().toISOString(),
};

function getUpstashConfig(): { url: string; token: string } | null {
  const rawUrl = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').trim();
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '').trim();
  if (!rawUrl || !token) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    return { url: parsed.toString().replace(/\/+$/, ''), token };
  } catch {
    return null;
  }
}

async function kvGet(key: string): Promise<string | null> {
  const cfg = getUpstashConfig();
  if (!cfg) return null;
  const res = await fetch(`${cfg.url}/get/${encodeURIComponent(key)}`, {
    headers: { Authorization: `Bearer ${cfg.token}` },
  });
  if (!res.ok) throw new Error(`KV read failed (${res.status})`);
  const data = (await res.json()) as { result?: string | null };
  return typeof data.result === 'string' ? data.result : null;
}

async function kvSet(key: string, value: string): Promise<void> {
  const cfg = getUpstashConfig();
  if (!cfg) return;
  const res = await fetch(`${cfg.url}/set/${encodeURIComponent(key)}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(value),
  });
  if (!res.ok) throw new Error(`KV write failed (${res.status})`);
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

function atomicWriteJson(targetPath: string, payload: unknown, mode = 0o600): void {
  ensureDataDir();
  const resolved = path.resolve(targetPath);
  if (!resolved.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid storage path');
  }
  const tmpPath = `${resolved}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode });
  fs.renameSync(tmpPath, resolved);
}

function getEnvPasscode(): string {
  return (process.env.ADMIN_PASSCODE || '').trim();
}

async function readAuthRecord(): Promise<AdminAuthRecord | null> {
  try {
    let raw: string | null = null;
    if (getUpstashConfig()) {
      raw = await kvGet('gmd:admin_auth');
    } else if (fs.existsSync(AUTH_FILE)) {
      raw = fs.readFileSync(AUTH_FILE, 'utf8');
    }
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AdminAuthRecord>;
    if (
      parsed &&
      typeof parsed.salt === 'string' &&
      typeof parsed.hash === 'string' &&
      typeof parsed.adminEmail === 'string'
    ) {
      return {
        adminEmail: parsed.adminEmail,
        salt: parsed.salt,
        hash: parsed.hash,
        createdAt:
          typeof parsed.createdAt === 'string' ? parsed.createdAt : new Date().toISOString(),
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}

async function writeAuthRecord(record: AdminAuthRecord, exclusive = false): Promise<void> {
  if (getUpstashConfig()) {
    if (exclusive) {
      const existing = await kvGet('gmd:admin_auth');
      if (existing) throw new Error('ALREADY_CONFIGURED');
    }
    await kvSet('gmd:admin_auth', JSON.stringify(record));
    return;
  }

  ensureDataDir();
  if (exclusive) {
    fs.writeFileSync(AUTH_FILE, JSON.stringify(record, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    });
  } else {
    atomicWriteJson(AUTH_FILE, record, 0o600);
  }
}

function hashPasswordScrypt(password: string, saltHex: string): string {
  return crypto.scryptSync(password, saltHex, 64).toString('hex');
}

function verifyPasswordScrypt(password: string, saltHex: string, expectedHex: string): boolean {
  const actual = Buffer.from(hashPasswordScrypt(password, saltHex), 'hex');
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function verifyConstantTimeString(input: string, expected: string): boolean {
  const digestA = crypto.createHash('sha256').update(input, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

function signAdminToken(subjectEmail: string): { token: string; expiresIn: number } {
  const now = Date.now();
  const payload: TokenPayload = {
    sub: subjectEmail,
    role: 'admin',
    iat: now,
    exp: now + SESSION_TTL_MS,
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return { token: `${body}.${sig}`, expiresIn: SESSION_TTL_MS };
}

function verifyAdminToken(token: string): TokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  const bufA = Buffer.from(sig, 'utf8');
  const bufB = Buffer.from(expectedSig, 'utf8');
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed || parsed.role !== 'admin' || typeof parsed.exp !== 'number') return null;
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function extractBearerToken(req: Request): string {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return '';
  return auth.slice(7).trim();
}

const authAttempts = new Map<string, { count: number; resetAt: number }>();
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const AUTH_MAX_ATTEMPTS = 8;

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function checkRateLimit(req: Request): { allowed: boolean; retryAfterSec: number } {
  const ip = getClientIp(req);
  const now = Date.now();
  const entry = authAttempts.get(ip);
  if (!entry || now > entry.resetAt) return { allowed: true, retryAfterSec: 0 };
  if (entry.count >= AUTH_MAX_ATTEMPTS) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

function recordFailedAuth(req: Request): void {
  const ip = getClientIp(req);
  const now = Date.now();
  const entry = authAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    authAttempts.set(ip, { count: 1, resetAt: now + AUTH_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearRateLimit(req: Request): void {
  authAttempts.delete(getClientIp(req));
}

function isValidEmail(email: string): boolean {
  if (typeof email !== 'string') return false;
  const trimmed = email.trim();
  if (trimmed.length < 5 || trimmed.length > 160) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed);
}

function cleanText(val: unknown, fallback: string, maxLen = 240): string {
  if (typeof val !== 'string') return fallback;
  return val.trim().slice(0, maxLen);
}

function cleanHttpUrl(val: unknown, fallback: string): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  if (!trimmed) return fallback;
  try {
    const u = new URL(trimmed);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
  } catch {
    // ignore invalid URL
  }
  return fallback;
}

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function sanitizeSettings(input: unknown, base: SiteSettings = DEFAULT_SETTINGS): SiteSettings {
  const obj = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;

  const contactEmail = isValidEmail(String(obj.contactEmail || ''))
    ? String(obj.contactEmail).trim()
    : base.contactEmail;
  const ordersEmail = isValidEmail(String(obj.ordersEmail || ''))
    ? String(obj.ordersEmail).trim()
    : base.ordersEmail;
  const supportEmail = isValidEmail(String(obj.supportEmail || ''))
    ? String(obj.supportEmail).trim()
    : base.supportEmail;

  const rawWa =
    typeof obj.whatsapp === 'string' ? obj.whatsapp.replace(/[^\d]/g, '').slice(0, 18) : '';
  const whatsapp = rawWa.length >= 8 ? rawWa : base.whatsapp;

  const horaires = Array.isArray(obj.horaires)
    ? obj.horaires
        .filter((h): h is string => typeof h === 'string')
        .map((h) => h.trim().slice(0, 120))
        .filter(Boolean)
        .slice(0, 8)
    : base.horaires;

  const creditMinMonths = clampInt(obj.creditMinMonths, base.creditMinMonths, 1, 12);
  const creditMaxMonths = Math.max(
    creditMinMonths,
    clampInt(obj.creditMaxMonths, base.creditMaxMonths, 1, 24)
  );

  const safeOverrides: Record<string, ProductOverride> = {};
  if (
    obj.productOverrides &&
    typeof obj.productOverrides === 'object' &&
    !Array.isArray(obj.productOverrides)
  ) {
    for (const [key, rawVal] of Object.entries(obj.productOverrides as Record<string, unknown>)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      if (!/^[A-Za-z0-9_-]{2,24}$/.test(key)) continue;
      if (!rawVal || typeof rawVal !== 'object') continue;
      const ov = rawVal as Record<string, unknown>;
      const cleanOv: ProductOverride = {};
      if (ov.prix !== undefined && ov.prix !== null && ov.prix !== '') {
        const p = Number(ov.prix);
        if (Number.isFinite(p) && p >= 100 && p <= 50000000) {
          cleanOv.prix = Math.round(p);
        }
      }
      if (typeof ov.hidden === 'boolean') cleanOv.hidden = ov.hidden;
      if (typeof ov.description === 'string' && ov.description.trim()) {
        cleanOv.description = ov.description.trim().slice(0, 400);
      }
      if (Object.keys(cleanOv).length > 0) safeOverrides[key] = cleanOv;
    }
  }

  let promoEndDate = base.promoEndDate;
  if (typeof obj.promoEndDate === 'string') {
    const trimmed = obj.promoEndDate.trim().slice(0, 40);
    if (!trimmed || !Number.isNaN(new Date(trimmed).getTime())) promoEndDate = trimmed;
  }

  return {
    contactEmail,
    ordersEmail,
    supportEmail,
    whatsapp,
    phoneDisplay: cleanText(obj.phoneDisplay, base.phoneDisplay, 32) || base.phoneDisplay,
    whatsappCatalogue: cleanHttpUrl(obj.whatsappCatalogue, base.whatsappCatalogue),
    showroomAddress:
      cleanText(obj.showroomAddress, base.showroomAddress, 240) || base.showroomAddress,
    signature: cleanText(obj.signature, base.signature, 260) || base.signature,
    horaires: horaires.length > 0 ? horaires : base.horaires,
    promoActive: typeof obj.promoActive === 'boolean' ? obj.promoActive : base.promoActive,
    promoMessage: cleanText(obj.promoMessage, base.promoMessage, 180) || base.promoMessage,
    promoHoursText: cleanText(obj.promoHoursText, base.promoHoursText, 120),
    promoAutoHideSeconds: clampInt(obj.promoAutoHideSeconds, base.promoAutoHideSeconds, 0, 120),
    promoDiscountPercent: clampInt(obj.promoDiscountPercent, base.promoDiscountPercent, 0, 90),
    promoEndDate,
    creditMinMonths,
    creditMaxMonths,
    creditNote: cleanText(obj.creditNote, base.creditNote, 240) || base.creditNote,
    productOverrides: obj.productOverrides !== undefined ? safeOverrides : base.productOverrides,
    updatedAt: new Date().toISOString(),
  };
}

async function readSettings(): Promise<SiteSettings> {
  try {
    let rawStr: string | null = null;
    if (getUpstashConfig()) {
      rawStr = await kvGet('gmd:site_settings');
    } else if (fs.existsSync(SETTINGS_FILE)) {
      rawStr = fs.readFileSync(SETTINGS_FILE, 'utf8');
    }
    if (!rawStr) return { ...DEFAULT_SETTINGS };
    return sanitizeSettings(JSON.parse(rawStr), DEFAULT_SETTINGS);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

async function writeSettings(settings: SiteSettings): Promise<void> {
  if (getUpstashConfig()) {
    await kvSet('gmd:site_settings', JSON.stringify(settings));
    return;
  }
  atomicWriteJson(SETTINGS_FILE, settings, 0o644);
}

let cachedCatalogSummary: CatalogSummaryItem[] | null = null;
function getCatalogSummary(): CatalogSummaryItem[] {
  if (cachedCatalogSummary) return cachedCatalogSummary;
  try {
    const candidates = [
      path.resolve(ROOT_DIR, 'index.html'),
      path.resolve(ROOT_DIR, 'dist', 'index.html'),
    ];
    const htmlPath = candidates.find((p) => fs.existsSync(p));
    if (!htmlPath) return [];
    const html = fs.readFileSync(htmlPath, 'utf8');
    const items: CatalogSummaryItem[] = [];
    const prodBlockMatch = html.match(/const PRODUCTS = \[([\s\S]*?)\n\s*\];/);
    if (prodBlockMatch) {
      const lines = prodBlockMatch[1].split('\n');
      for (const line of lines) {
        const idM = line.match(/id:\s*'([^']+)'/);
        const nomM = line.match(/nom:\s*'([^']+)'/);
        const catM = line.match(/categorie:\s*(?:'([^']+)'|"([^"]+)")/);
        const prixM = line.match(/prix:\s*(\d+)/);
        const imgM = line.match(/images:\s*\[\s*'([^']+)'/);
        const descM = line.match(/description:\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")/);
        if (idM && nomM && catM && prixM) {
          items.push({
            id: idM[1],
            nom: nomM[1],
            categorie: catM[1] || catM[2] || '',
            prix: Number(prixM[1]),
            image: imgM ? imgM[1] : '',
            description: (descM ? descM[1] || descM[2] || '' : '').replace(/\\'/g, "'"),
          });
        }
      }
    }
    cachedCatalogSummary = items;
    return items;
  } catch {
    return [];
  }
}

function requireAdminAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  const payload = verifyAdminToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Authentification administrateur requise ou session expirée.' });
    return;
  }
  (req as Request & { adminUser?: TokenPayload }).adminUser = payload;
  next();
}

export function attachApiRoutes(app: express.Express): void {
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use('/api', (_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  app.use('/api/admin', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.use(express.json({ limit: '64kb' }));

  app.get('/api/site-config', async (_req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-cache');
      res.json(await readSettings());
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/admin/auth-status', async (req, res, next) => {
    try {
      const envPass = getEnvPasscode();
      const authRec = await readAuthRecord();
      const usesEnvPasscode = envPass.length > 0;
      const setupRequired = !usesEnvPasscode && !authRec;
      const verified = verifyAdminToken(extractBearerToken(req));
      const ephemeralStorage = IS_VERCEL && !getUpstashConfig();

      res.json({
        setupRequired,
        usesEnvPasscode,
        authenticated: Boolean(verified),
        adminEmail: verified ? verified.sub : authRec?.adminEmail || '',
        ephemeralStorage,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/admin/setup', async (req, res, next) => {
    try {
      const rl = checkRateLimit(req);
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        res.status(429).json({
          error: `Trop de tentatives. Réessayez dans ${Math.ceil(rl.retryAfterSec / 60)} min.`,
        });
        return;
      }

      if (getEnvPasscode().length > 0 || (await readAuthRecord()) !== null) {
        res.status(409).json({ error: 'Le compte administrateur est déjà configuré.' });
        return;
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const adminEmail = typeof body.adminEmail === 'string' ? body.adminEmail.trim() : '';
      const password = typeof body.password === 'string' ? body.password : '';

      if (!isValidEmail(adminEmail)) {
        res.status(400).json({ error: 'Veuillez saisir une adresse email valide.' });
        return;
      }
      if (password.length < 8 || password.length > 128) {
        res.status(400).json({
          error: 'Le mot de passe administrateur doit contenir entre 8 et 128 caractères.',
        });
        return;
      }

      const salt = crypto.randomBytes(16).toString('hex');
      const hash = hashPasswordScrypt(password, salt);
      const record: AdminAuthRecord = {
        adminEmail,
        salt,
        hash,
        createdAt: new Date().toISOString(),
      };

      try {
        await writeAuthRecord(record, true);
      } catch {
        res.status(409).json({ error: 'Le compte administrateur est déjà configuré.' });
        return;
      }

      clearRateLimit(req);
      const { token, expiresIn } = signAdminToken(adminEmail);
      res.status(201).json({
        token,
        expiresIn,
        adminEmail,
        usesEnvPasscode: false,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/admin/login', async (req, res, next) => {
    try {
      const rl = checkRateLimit(req);
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        res.status(429).json({
          error: `Trop de tentatives échouées. Réessayez dans ${Math.ceil(rl.retryAfterSec / 60)} min.`,
        });
        return;
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const password = typeof body.password === 'string' ? body.password : '';
      if (!password || password.length > 128) {
        recordFailedAuth(req);
        res.status(400).json({ error: 'Mot de passe requis.' });
        return;
      }

      const envPass = getEnvPasscode();
      const authRec = await readAuthRecord();

      if (envPass.length > 0) {
        if (!verifyConstantTimeString(password, envPass)) {
          recordFailedAuth(req);
          res.status(401).json({ error: 'Mot de passe administrateur incorrect.' });
          return;
        }
        clearRateLimit(req);
        const subject = authRec?.adminEmail || (await readSettings()).contactEmail;
        const { token, expiresIn } = signAdminToken(subject);
        res.json({ token, expiresIn, adminEmail: subject, usesEnvPasscode: true });
        return;
      }

      if (!authRec) {
        res.status(409).json({ error: 'Configuration initiale requise avant connexion.' });
        return;
      }

      if (!verifyPasswordScrypt(password, authRec.salt, authRec.hash)) {
        recordFailedAuth(req);
        res.status(401).json({ error: 'Mot de passe administrateur incorrect.' });
        return;
      }

      clearRateLimit(req);
      const { token, expiresIn } = signAdminToken(authRec.adminEmail);
      res.json({ token, expiresIn, adminEmail: authRec.adminEmail, usesEnvPasscode: false });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/admin/change-password', requireAdminAuth, async (req, res, next) => {
    try {
      if (getEnvPasscode().length > 0) {
        res.status(400).json({
          error:
            'Le mot de passe est défini via ADMIN_PASSCODE dans les variables d’environnement.',
        });
        return;
      }

      const authRec = await readAuthRecord();
      if (!authRec) {
        res.status(409).json({ error: 'Compte administrateur introuvable.' });
        return;
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
      const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
      const newAdminEmail =
        typeof body.adminEmail === 'string' && body.adminEmail.trim()
          ? body.adminEmail.trim()
          : authRec.adminEmail;

      if (!verifyPasswordScrypt(currentPassword, authRec.salt, authRec.hash)) {
        res.status(401).json({ error: 'Mot de passe actuel incorrect.' });
        return;
      }
      if (!isValidEmail(newAdminEmail)) {
        res.status(400).json({ error: 'Adresse email administrateur invalide.' });
        return;
      }
      if (newPassword && (newPassword.length < 8 || newPassword.length > 128)) {
        res.status(400).json({ error: 'Le nouveau mot de passe doit contenir au moins 8 caractères.' });
        return;
      }

      const salt = newPassword ? crypto.randomBytes(16).toString('hex') : authRec.salt;
      const hash = newPassword ? hashPasswordScrypt(newPassword, salt) : authRec.hash;

      await writeAuthRecord(
        {
          adminEmail: newAdminEmail,
          salt,
          hash,
          createdAt: authRec.createdAt,
          updatedAt: new Date().toISOString(),
        },
        false
      );

      const { token, expiresIn } = signAdminToken(newAdminEmail);
      res.json({ ok: true, token, expiresIn, adminEmail: newAdminEmail });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/admin/settings', requireAdminAuth, async (_req, res, next) => {
    try {
      res.json({
        settings: await readSettings(),
        catalog: getCatalogSummary(),
      });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/admin/settings', requireAdminAuth, async (req, res, next) => {
    try {
      const body = req.body as Record<string, unknown>;
      if (!body || typeof body !== 'object') {
        res.status(400).json({ error: 'Données invalides.' });
        return;
      }

      for (const emailField of ['contactEmail', 'ordersEmail', 'supportEmail']) {
        if (body[emailField] !== undefined && !isValidEmail(String(body[emailField] || ''))) {
          res.status(400).json({ error: `Adresse email invalide pour ${emailField}.` });
          return;
        }
      }

      const current = await readSettings();
      const updated = sanitizeSettings(body, current);
      await writeSettings(updated);
      res.json({ ok: true, settings: updated });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/admin/reset-defaults', requireAdminAuth, async (_req, res, next) => {
    try {
      const fresh = { ...DEFAULT_SETTINGS, updatedAt: new Date().toISOString() };
      await writeSettings(fresh);
      res.json({ ok: true, settings: fresh });
    } catch (err) {
      next(err);
    }
  });
}

// Vercel Serverless Function export
const vercelApp = express();
attachApiRoutes(vercelApp);

export default vercelApp;
