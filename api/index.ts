import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { CATALOG_SUMMARY } from './catalogData.ts';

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

const SESSION_COOKIE_NAME = 'gmd_admin_session';

function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header || typeof header !== 'string') return {};
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function extractBearerToken(req: Request): string {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return '';
  return auth.slice(7).trim();
}

function extractAdminToken(req: Request): { token: string; viaCookie: boolean } {
  const bearer = extractBearerToken(req);
  if (bearer) return { token: bearer, viaCookie: false };
  const cookies = parseCookies(req);
  const cookieToken = cookies[SESSION_COOKIE_NAME] || '';
  return { token: cookieToken, viaCookie: Boolean(cookieToken) };
}

function setAdminSessionCookie(res: Response, token: string): void {
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAgeSec}`
  );
}

function clearAdminSessionCookie(res: Response): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`
  );
}

function verifySameOriginForCookieMutation(req: Request): boolean {
  const xrw = String(req.headers['x-requested-with'] || '');
  const origin = String(req.headers.origin || '');
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (origin) {
    try {
      const originHost = new URL(origin).host;
      if (host && originHost === host) return true;
      return false;
    } catch {
      return false;
    }
  }
  return xrw === 'XMLHttpRequest';
}

const authAttempts = new Map<string, { count: number; resetAt: number }>();
const publicAttempts = new Map<string, { count: number; resetAt: number }>();
const AUTH_WINDOW_MS = 10 * 60 * 1000;
const AUTH_MAX_ATTEMPTS = 5;
const PUBLIC_WINDOW_MS = 5 * 60 * 1000;
const PUBLIC_MAX_REQUESTS = 40;

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function pruneMap(map: Map<string, { count: number; resetAt: number }>, now: number): void {
  if (map.size < 400) return;
  for (const [k, v] of map.entries()) {
    if (now > v.resetAt) map.delete(k);
  }
}

async function kvIncrWindow(key: string, windowSec: number): Promise<number | null> {
  const cfg = getUpstashConfig();
  if (!cfg) return null;
  try {
    const res = await fetch(`${cfg.url}/pipeline`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify([
        ['INCR', key],
        ['EXPIRE', key, String(windowSec), 'NX'],
      ]),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Array<{ result?: number }>;
    const count = Number(data?.[0]?.result);
    return Number.isFinite(count) ? count : null;
  } catch {
    return null;
  }
}

async function kvGetInt(key: string): Promise<number | null> {
  const cfg = getUpstashConfig();
  if (!cfg) return null;
  try {
    const res = await fetch(`${cfg.url}/get/${encodeURIComponent(key)}`, {
      headers: { Authorization: `Bearer ${cfg.token}` },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { result?: string | number | null };
    if (data.result === null || data.result === undefined) return 0;
    const n = Number(data.result);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

async function kvDel(key: string): Promise<void> {
  const cfg = getUpstashConfig();
  if (!cfg) return;
  try {
    await fetch(`${cfg.url}/del/${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.token}` },
    });
  } catch {
    // ignore
  }
}

async function checkRateLimit(req: Request): Promise<{ allowed: boolean; retryAfterSec: number }> {
  const ip = getClientIp(req);
  const now = Date.now();
  pruneMap(authAttempts, now);

  const remoteCount = await kvGetInt(`gmd:rl:auth:${ip}`);
  if (remoteCount !== null && remoteCount >= AUTH_MAX_ATTEMPTS) {
    return { allowed: false, retryAfterSec: Math.ceil(AUTH_WINDOW_MS / 1000) };
  }

  const entry = authAttempts.get(ip);
  if (!entry || now > entry.resetAt) return { allowed: true, retryAfterSec: 0 };
  if (entry.count >= AUTH_MAX_ATTEMPTS) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

async function recordFailedAuth(req: Request): Promise<void> {
  const ip = getClientIp(req);
  const now = Date.now();
  const entry = authAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    authAttempts.set(ip, { count: 1, resetAt: now + AUTH_WINDOW_MS });
  } else {
    entry.count += 1;
  }
  await kvIncrWindow(`gmd:rl:auth:${ip}`, Math.ceil(AUTH_WINDOW_MS / 1000));
}

async function clearRateLimit(req: Request): Promise<void> {
  const ip = getClientIp(req);
  authAttempts.delete(ip);
  await kvDel(`gmd:rl:auth:${ip}`);
}

function checkPublicRateLimit(req: Request): { allowed: boolean; retryAfterSec: number } {
  const ip = getClientIp(req);
  const now = Date.now();
  pruneMap(publicAttempts, now);
  const entry = publicAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    publicAttempts.set(ip, { count: 1, resetAt: now + PUBLIC_WINDOW_MS });
    return { allowed: true, retryAfterSec: 0 };
  }
  entry.count += 1;
  if (entry.count > PUBLIC_MAX_REQUESTS) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  return { allowed: true, retryAfterSec: 0 };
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

function stripUnsafeChars(raw: string): string {
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizePlainInput(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return stripUnsafeChars(val).slice(0, maxLen);
}

function formatFcfaServer(amount: number): string {
  const rounded = Math.round(amount);
  return `${String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0')}\u00A0FCFA`;
}

function computeCreditPlanServer(total: number, months: number, minM = 1, maxM = 6) {
  const m = Math.max(minM, Math.min(maxM, Math.round(months || maxM)));
  const cleanTotal = Math.max(0, Math.round(total));
  const avance = Math.round(cleanTotal / 3);
  const reste = Math.max(0, cleanTotal - avance);
  const baseMens = Math.floor(reste / m);
  const remainder = reste - baseMens * m;
  const echeances = Array.from({ length: m }, (_, i) => ({
    mois: i + 1,
    montant: i === m - 1 ? baseMens + remainder : baseMens,
  }));
  return { total: cleanTotal, avance, reste, months: m, baseMens, echeances };
}

const CUSTOM_TYPES_ALLOWLIST = new Set([
  'Canapé',
  'Lit adulte / enfant',
  'Meuble cuisine',
  'Décor TV / Ensemble TV',
  'Armoire / Dressing',
  'Table à manger / basse',
  'Bureau / Coiffeuse',
  'Autre meuble',
]);

const CUSTOM_MATIERES_ALLOWLIST = new Set([
  'Bois massif',
  'Mélaminé / Laqué',
  'Tissu velours / bouclette',
  'Cuir / Simili',
  'Effet marbre',
  'À définir avec un conseiller',
]);

function getCatalogSummary() {
  return CATALOG_SUMMARY;
}

function requireAdminAuth(req: Request, res: Response, next: NextFunction): void {
  const { token, viaCookie } = extractAdminToken(req);
  const payload = verifyAdminToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Authentification administrateur requise ou session expirée.' });
    return;
  }
  if (viaCookie && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
    if (!verifySameOriginForCookieMutation(req)) {
      res.status(403).json({ error: 'Requête refusée (vérification d’origine invalide).' });
      return;
    }
  }
  (req as Request & { adminUser?: TokenPayload }).adminUser = payload;
  next();
}

export function attachApiRoutes(app: express.Express): void {
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use('/api', (_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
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
      const { token } = extractAdminToken(req);
      const verified = verifyAdminToken(token);
      const ephemeralStorage = IS_VERCEL && !getUpstashConfig();

      res.json({
        setupRequired,
        usesEnvPasscode,
        authenticated: Boolean(verified),
        adminEmail: verified ? verified.sub : '',
        ephemeralStorage,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/admin/setup', async (req, res, next) => {
    try {
      const rl = await checkRateLimit(req);
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        res.status(429).json({
          error: `Trop de tentatives (5 max). Réessayez dans ${Math.ceil(rl.retryAfterSec / 60)} min.`,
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
        await recordFailedAuth(req);
        res.status(400).json({ error: 'Veuillez saisir une adresse email valide.' });
        return;
      }
      if (password.length < 8 || password.length > 128) {
        await recordFailedAuth(req);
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

      await clearRateLimit(req);
      const { token, expiresIn } = signAdminToken(adminEmail);
      setAdminSessionCookie(res, token);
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
      const rl = await checkRateLimit(req);
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        res.status(429).json({
          error: `Trop de tentatives échouées (5 max). Accès bloqué pendant ${Math.ceil(rl.retryAfterSec / 60)} min.`,
        });
        return;
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const password = typeof body.password === 'string' ? body.password : '';
      if (!password || password.length > 128) {
        await recordFailedAuth(req);
        res.status(400).json({ error: 'Mot de passe requis.' });
        return;
      }

      const envPass = getEnvPasscode();
      const authRec = await readAuthRecord();

      if (envPass.length > 0) {
        if (!verifyConstantTimeString(password, envPass)) {
          await recordFailedAuth(req);
          res.status(401).json({ error: 'Mot de passe administrateur incorrect.' });
          return;
        }
        await clearRateLimit(req);
        const subject = authRec?.adminEmail || (await readSettings()).contactEmail;
        const { token, expiresIn } = signAdminToken(subject);
        setAdminSessionCookie(res, token);
        res.json({ token, expiresIn, adminEmail: subject, usesEnvPasscode: true });
        return;
      }

      if (!authRec) {
        res.status(409).json({ error: 'Configuration initiale requise avant connexion.' });
        return;
      }

      if (!verifyPasswordScrypt(password, authRec.salt, authRec.hash)) {
        await recordFailedAuth(req);
        res.status(401).json({ error: 'Mot de passe administrateur incorrect.' });
        return;
      }

      await clearRateLimit(req);
      const { token, expiresIn } = signAdminToken(authRec.adminEmail);
      setAdminSessionCookie(res, token);
      res.json({ token, expiresIn, adminEmail: authRec.adminEmail, usesEnvPasscode: false });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/admin/logout', (_req, res) => {
    clearAdminSessionCookie(res);
    res.json({ ok: true });
  });

  app.post('/api/admin/change-password', requireAdminAuth, async (req, res, next) => {
    try {
      const rl = await checkRateLimit(req);
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        res.status(429).json({
          error: `Trop de tentatives échouées. Réessayez dans ${Math.ceil(rl.retryAfterSec / 60)} min.`,
        });
        return;
      }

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
        await recordFailedAuth(req);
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

      await clearRateLimit(req);
      const { token, expiresIn } = signAdminToken(newAdminEmail);
      setAdminSessionCookie(res, token);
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

  app.post('/api/public/simulate-credit', async (req, res, next) => {
    try {
      const rl = checkPublicRateLimit(req);
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        res.status(429).json({ error: 'Trop de requêtes. Veuillez patienter quelques instants.' });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const settings = await readSettings();
      const rawProductId = sanitizePlainInput(body.productId, 32);
      const months = Number(body.months);
      if (!Number.isFinite(months) || months < settings.creditMinMonths || months > settings.creditMaxMonths) {
        res.status(400).json({
          error: `Durée invalide (doit être comprise entre ${settings.creditMinMonths} et ${settings.creditMaxMonths} mois).`,
        });
        return;
      }

      let amount = Number(body.amount);
      if (rawProductId && rawProductId !== 'custom') {
        const product = CATALOG_SUMMARY.find((item) => item.id === rawProductId);
        if (!product) {
          res.status(400).json({ error: 'Référence produit inconnue.' });
          return;
        }
        const ov = settings.productOverrides[product.id];
        const basePrice = ov?.prix ?? product.prix;
        if (!basePrice || basePrice <= 0) {
          res.status(400).json({ error: 'Ce modèle nécessite un devis avec un conseiller.' });
          return;
        }
        const pct = settings.promoActive && settings.promoDiscountPercent > 0 ? settings.promoDiscountPercent : 0;
        amount = Math.round(basePrice * (1 - pct / 100));
      }

      if (!Number.isFinite(amount) || amount < 2500 || amount > 50000000) {
        res.status(400).json({ error: 'Montant invalide (minimum 2 500 FCFA).' });
        return;
      }

      const plan = computeCreditPlanServer(amount, months, settings.creditMinMonths, settings.creditMaxMonths);
      res.json({ ok: true, amount: plan.total, months: plan.months, plan });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/public/orders', async (req, res, next) => {
    try {
      const rl = checkPublicRateLimit(req);
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        res.status(429).json({ error: 'Trop de requêtes. Veuillez patienter quelques instants.' });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const settings = await readSettings();

      const nom = sanitizePlainInput(body.nom, 100);
      const telRaw = sanitizePlainInput(body.tel, 30);
      const telDigits = telRaw.replace(/[^\d]/g, '');
      const quartier = sanitizePlainInput(body.quartier, 140);
      const retraitRaw = sanitizePlainInput(body.retrait, 60);
      const retrait =
        retraitRaw === 'Retrait au Showroom Calavi-Kpota'
          ? 'Retrait au Showroom Calavi-Kpota'
          : 'Livraison';
      const remarque = sanitizePlainInput(body.remarque, 500);
      const payMode = body.payMode === 'credit' ? 'credit' : body.payMode === 'comptant' ? 'comptant' : '';
      const rawItems = Array.isArray(body.items) ? body.items : [];

      if (nom.length < 2) {
        res.status(400).json({ error: 'Veuillez saisir votre nom complet (au moins 2 caractères).' });
        return;
      }
      if (telDigits.length < 8 || telDigits.length > 15) {
        res.status(400).json({ error: 'Veuillez saisir un numéro de téléphone valide (8 à 15 chiffres).' });
        return;
      }
      if (quartier.length < 2) {
        res.status(400).json({ error: 'Veuillez préciser votre ville ou quartier.' });
        return;
      }
      if (!payMode) {
        res.status(400).json({ error: 'Mode de paiement invalide.' });
        return;
      }
      if (rawItems.length === 0 || rawItems.length > 30) {
        res.status(400).json({ error: 'Votre panier ne contient aucun article valide.' });
        return;
      }

      const pct = settings.promoActive && settings.promoDiscountPercent > 0 ? settings.promoDiscountPercent : 0;
      const validatedItems: Array<{ id: string; nom: string; categorie: string; qty: number; unitPrice: number | null }> = [];
      let total = 0;
      let hasQuote = false;

      for (const rawItem of rawItems) {
        if (!rawItem || typeof rawItem !== 'object') {
          res.status(400).json({ error: 'Article du panier invalide.' });
          return;
        }
        const entry = rawItem as Record<string, unknown>;
        const id = sanitizePlainInput(entry.id, 32);
        const qty = Number(entry.qty);
        const product = CATALOG_SUMMARY.find((p) => p.id === id);
        if (!product || !Number.isInteger(qty) || qty < 1 || qty > 99) {
          res.status(400).json({ error: 'Article ou quantité invalide dans le panier.' });
          return;
        }
        const ov = settings.productOverrides[product.id];
        const rawPrice = ov?.prix ?? product.prix;
        const unitPrice = rawPrice && rawPrice > 0 ? Math.round(rawPrice * (1 - pct / 100)) : null;
        if (unitPrice === null) hasQuote = true;
        else total += unitPrice * qty;
        validatedItems.push({ id: product.id, nom: product.nom, categorie: product.categorie, qty, unitPrice });
      }

      const safeMonths = clampInt(
        body.creditMonths,
        settings.creditMaxMonths,
        settings.creditMinMonths,
        settings.creditMaxMonths
      );
      const d = new Date();
      const reference = `GMD-${String(d.getFullYear()).slice(-2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

      const lines = [
        'Bonjour Galassy Meuble Décor,',
        `Commande réf. ${reference}`,
        '',
        'Articles :',
        ...validatedItems.map(
          (it) =>
            `- ${it.qty}x ${it.nom} (${it.categorie}) : ${it.unitPrice !== null ? formatFcfaServer(it.unitPrice) : 'Prix sur demande'}`
        ),
        '',
        `Total estimé : ${total > 0 ? `${formatFcfaServer(total)}${hasQuote ? ' (+ articles sur demande)' : ''}` : 'Prix sur demande'}`,
      ];

      if (payMode === 'credit' && total > 0) {
        const plan = computeCreditPlanServer(total, safeMonths, settings.creditMinMonths, settings.creditMaxMonths);
        lines.push(`Mode de paiement : Crédit 1/3 + ${plan.months} mois`);
        lines.push(`Acompte 1/3 à la commande : ${formatFcfaServer(plan.avance)}`);
        lines.push(`Reste (${plan.months} mensualités) : ${plan.echeances.map((e) => `M${e.mois}: ${formatFcfaServer(e.montant)}`).join(' | ')}`);
        lines.push(`(${settings.creditNote})`);
      } else if (payMode === 'credit') {
        lines.push(`Mode de paiement : Crédit 1/3 + ${safeMonths} mois (après confirmation du devis avec conseiller)`);
      } else {
        lines.push('Mode de paiement : Comptant (paiement en personne au showroom ou avec conseiller)');
      }

      lines.push('');
      lines.push(`Délai de fabrication : 20 jours`);
      lines.push(`Client : ${nom}`);
      lines.push(`Téléphone : ${telRaw}`);
      lines.push(`Ville / Quartier : ${quartier}`);
      lines.push(`Réception : ${retrait}`);
      if (remarque) lines.push(`Remarque : ${remarque}`);

      const summaryText = lines.join('\n');
      const whatsappUrl = `https://wa.me/${settings.whatsapp}?text=${encodeURIComponent(summaryText)}`;

      res.json({
        ok: true,
        reference,
        total,
        hasQuote,
        summaryText,
        whatsappUrl,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/public/custom-orders', async (req, res, next) => {
    try {
      const rl = checkPublicRateLimit(req);
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        res.status(429).json({ error: 'Trop de requêtes. Veuillez patienter quelques instants.' });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const settings = await readSettings();

      const type = sanitizePlainInput(body.type, 60);
      const matiere = sanitizePlainInput(body.matiere, 60);
      const couleur = sanitizePlainInput(body.couleur, 80);
      const dimensions = sanitizePlainInput(body.dimensions, 80);
      const budget = sanitizePlainInput(body.budget, 40);
      const delai = sanitizePlainInput(body.delai, 60) || '20 jours (délai standard)';
      const notes = sanitizePlainInput(body.notes, 500);
      const nom = sanitizePlainInput(body.nom, 100);
      const telRaw = sanitizePlainInput(body.tel, 30);
      const telDigits = telRaw.replace(/[^\d]/g, '');

      if (!CUSTOM_TYPES_ALLOWLIST.has(type)) {
        res.status(400).json({ error: 'Type de meuble invalide.' });
        return;
      }
      if (!CUSTOM_MATIERES_ALLOWLIST.has(matiere)) {
        res.status(400).json({ error: 'Matière sélectionnée invalide.' });
        return;
      }
      const numericBudget = budget.replace(/[^\d.-]/g, '');
      if (budget.startsWith('-') || (numericBudget && Number(numericBudget) < 0)) {
        res.status(400).json({ error: 'Le budget indicatif ne peut pas être négatif.' });
        return;
      }
      if (nom.length < 2) {
        res.status(400).json({ error: 'Merci de renseigner votre nom (au moins 2 caractères).' });
        return;
      }
      if (telDigits.length < 8 || telDigits.length > 15) {
        res.status(400).json({ error: 'Merci de renseigner un numéro de téléphone valide (8 à 15 chiffres).' });
        return;
      }

      const d = new Date();
      const reference = `GMD-SM-${String(d.getFullYear()).slice(-2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

      const summaryText = [
        `Bonjour Galassy Meuble Décor, voici ma demande de meuble sur mesure (Réf. ${reference}) :`,
        `- Type : ${type}`,
        `- Matière : ${matiere}`,
        `- Couleur : ${couleur || 'À définir'}`,
        `- Dimensions : ${dimensions || 'À mesurer'}`,
        `- Budget indicatif : ${budget || 'À estimer'}`,
        `- Délai souhaité : ${delai} (fabrication standard en 20 jours)`,
        notes ? `- Précisions : ${notes}` : '',
        `- Nom : ${nom}`,
        `- Téléphone : ${telRaw}`,
      ]
        .filter(Boolean)
        .join('\n');

      const whatsappUrl = `https://wa.me/${settings.whatsapp}?text=${encodeURIComponent(summaryText)}`;

      res.json({
        ok: true,
        reference,
        summaryText,
        whatsappUrl,
      });
    } catch (err) {
      next(err);
    }
  });
}

// Vercel Serverless Function export
const vercelApp = express();
attachApiRoutes(vercelApp);

export default vercelApp;
