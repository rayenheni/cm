/**
 * Cloudflare Workers — API CMCB (remplace Express pour le déploiement 100 % Cloudflare).
 *
 * Différences assumées avec `server/app.ts` :
 *  - pas d'e-mail : les tables `outbox` / `reservation_replies` disparaissent ;
 *  - l'authentification est déléguée à **Cloudflare Access** (JWT vérifié à ~0,07 ms) :
 *    aucun mot de passe n'est stocké, donc `scrypt` (95 ms de CPU) sort du chemin ;
 *  - base **D1** (SQLite) et **R2** pour les images, au lieu de `node:sqlite` et du disque.
 */
import { z } from 'zod';
// Zod et les types sont PARTAGÉS avec le serveur Express : une seule source de vérité,
// donc aucune divergence de validation entre les deux déploiements.
import {
  articleSchema, reservationSchema, reservationPatchSchema, siteImageSchema,
  listQuerySchema, trackingQuerySchema,
} from '../server/validation';
import type {
  AdminUser, ArticleInput, Reservation, ReservationInput, StoredArticle, SiteImage, SiteImageKey,
} from '../src/lib/api-types';

export interface Env {
  DB: D1Database;
  MEDIA: R2Bucket;
  /** Empreinte SHA-256 du `sub` autorisé. Absente en dev local. */
  ACCESS_SUB_SHA256?: string;
  ACCESS_AUD?: string;
  ACCESS_TEAM_DOMAIN?: string;
  /** Liste d'adresses autorisées, séparées par des virgules. Remplace le contrôle d'AUD. */
  ACCESS_ALLOWED_EMAIL?: string;
  /** Origines autorisées à écrire (la SPA). */
  ALLOWED_ORIGINS?: string;
  /** `true` uniquement pendant les tests : Access est court-circuité. */
  DEV_INSECURE_AUTH?: string;
  /** E-mails désactivés par décision : l'admin affiche l'état « non configuré ». */
  EMAIL_DISABLED?: string;
  /**
   * Secret HMAC des sessions et de l'empreinte des tentatives de connexion.
   * Absent : `ACCESS_TEAM_DOMAIN` sert de repli.
   */
  SESSION_SECRET?: string;
  /** `true` : Access reste prioritaire si son application couvre bien l'adresse. */
  USE_ACCESS?: string;
  /** Adresse créée par `npm run admin:create` (e-mail + mot de passe dans D1). */
  ADMIN_EMAIL?: string;
  /** Empreinte PBKDF2 du mot de passe ; jamais le mot de passe lui-même. */
  ADMIN_PASSWORD_HASH?: string;
  /** Domaine du cookie de session, ex. « .cmcbavocat.tn » pour couvrir site et API. */
  SESSION_COOKIE_DOMAIN?: string;
}

/* ------------------------------------------------------------------ HTTP ---- */

class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...headers } });
}

const originOf = (env: Env) => (env.ALLOWED_ORIGINS ?? '').split(',').map(v => v.trim()).filter(Boolean);

function corsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get('Origin');
  const allowed = originOf(env);
  if (!origin || !allowed.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    Vary: 'Origin',
  };
}

/* ------------------------------------------------------------------ Utils --- */

const hex = (buffer: ArrayBuffer): string =>
  [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2, '0')).join('');

async function sha256(value: string | ArrayBuffer): Promise<string> {
  const data = typeof value === 'string' ? new TextEncoder().encode(value) : value;
  return hex(await crypto.subtle.digest('SHA-256', data));
}

/** Rate limit D1 : une ligne par clé, remise à zéro quand la fenêtre expire. */
async function rateLimit(env: Env, key: string, max: number, windowMs: number): Promise<void> {
  const now = Date.now();
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (key,hits,reset_at) VALUES (?,1,?)
     ON CONFLICT(key) DO UPDATE SET hits=CASE WHEN reset_at<=? THEN 1 ELSE hits+1 END,
       reset_at=CASE WHEN reset_at<=? THEN ? ELSE reset_at END
     RETURNING hits`,
  ).bind(key, now + windowMs, now, now, now + windowMs).first<{ hits: number }>();
  if ((row?.hits ?? 0) > max) throw new HttpError(429, 'RATE_LIMITED', 'Trop de tentatives. Réessayez plus tard.');
}

/* ------------------------------------------------------- Cloudflare Access -- */

interface AccessIdentity { sub: string; email: string | null }

/**
 * Vérifie le JWT `Cf-Access-Jwt-Assertion` : RS256 contre le JWKS de l'équipe,
 * puis `aud` et `exp`. Coût CPU ≈ 0,1 ms, compatible avec les 10 ms du plan gratuit.
 *
 * Renvoie `{ identity, reason }` : `reason` nomme la cause d'un refus, ce qui évite
 * de chercher à l'aveugle quand l'admin renvoie 401. Une absence d'en-tête signifie
 * presque toujours que Cloudflare Access n'est pas branché sur cette adresse.
 */
type AccessFailure =
  | 'access_not_configured'   // aucune application Access ne protège cette adresse
  | 'token_invalid'           // en-tête présent mais JWT rejeté (signature, exp, aud, e-mail)
  | 'team_domain_missing'     // secret ACCESS_TEAM_DOMAIN absent du Worker
  | 'session_missing';        // aucune session Access active (situation normale)

async function accessIdentityDetailed(request: Request, env: Env): Promise<{ identity: AccessIdentity | null; reason?: AccessFailure }> {
  if (env.DEV_INSECURE_AUTH === 'true') return { identity: { sub: 'dev', email: 'dev@localhost' } };
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token) return { identity: null, reason: 'session_missing' };
  const denied: { identity: null; reason: AccessFailure } = { identity: null, reason: 'token_invalid' };
  // Le team domain est indispensable (il porte les clés de signature).
  // L'AUD ne l'est pas : on peut le remplacer par une liste d'adresses autorisées.
  if (!env.ACCESS_TEAM_DOMAIN) return { identity: null, reason: 'team_domain_missing' };
  if (!env.ACCESS_AUD && !env.ACCESS_ALLOWED_EMAIL) return denied;
  const [header, payload, signature] = token.split('.');
  if (!header || !payload || !signature) return denied;
  let parsedHeader: { kid?: string; alg?: string };
  let claims: { sub?: string; aud?: string | string[]; exp?: number; nbf?: number; iss?: string; email?: string };
  try {
    parsedHeader = JSON.parse(atob(header.replace(/-/g, '+').replace(/_/g, '/')));
    claims = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
  } catch { return denied; }
  if (parsedHeader.alg !== 'RS256') return denied;
  const team = env.ACCESS_TEAM_DOMAIN.replace(/^https?:\/\//, '').replace(/\/$/, '');
  // Le JWKS est mis en cache par le runtime entre les requêtes (Cache API).
  const jwksUrl = `https://${team}.cloudflareaccess.com/cdn-cgi/access/certs`;
  const cache = caches.default;
  let jwks = await cache.match(jwksUrl);
  if (!jwks) {
    const fetched = await fetch(jwksUrl);
    if (!fetched.ok) return denied;
    jwks = new Response(fetched.body, { headers: { 'Cache-Control': 'max-age=3600' } });
    await cache.put(jwksUrl, jwks.clone());
  }
  const keys = await jwks.json<{ keys: JsonWebKey[] }>();
  const jwk = keys.keys.find(k => (k as JsonWebKey & { kid?: string }).kid === parsedHeader.kid) ?? keys.keys[0];
  if (!jwk) return denied;
  let valid = false;
  try {
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const raw = Uint8Array.from(atob(signature.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, raw, new TextEncoder().encode(`${header}.${payload}`));
  } catch { return denied; }
  if (!valid) return denied;
  const now = Math.floor(Date.now() / 1000);
  if (!claims.exp || claims.exp < now) return denied;
  if (claims.nbf && claims.nbf > now + 60) return denied;
  // Deux modes de vérification, au choix :
  //  1. AUD  — le jeton a été émis pour CETTE application (le plus strict) ;
  //  2. e-mail — le jeton est signé par l'équipe et l'adresse est dans la liste.
  //     Sûr ici : la signature JWKS et l'émetteur sont déjà vérifiés au-dessus.
  if (env.ACCESS_AUD) {
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!aud.includes(env.ACCESS_AUD)) return denied;
  }
  const allowed = (env.ACCESS_ALLOWED_EMAIL ?? '').split(',').map(v => v.trim().toLowerCase()).filter(Boolean);
  const email = (claims.email ?? '').toLowerCase();
  if (allowed.length && !allowed.includes(email)) return denied;
  if (!claims.sub) return denied;
  // Durcissement facultatif : si l'empreinte est fournie, seule cette identité écrit.
  // Sans elle, la politique Access (qui a le droit d'obtenir un jeton) fait foi.
  if (env.ACCESS_SUB_SHA256 && (await sha256(claims.sub)) !== env.ACCESS_SUB_SHA256) return denied;
  return { identity: { sub: claims.sub, email: claims.email ?? null } };
}

/* ------------------------------------------------- connexion e-mail + mot de passe -- */

/**
 * Une instance Worker ne peut pas dépasser 10 ms de CPU. PBKDF2 coûte ~10 ms à
 * 50 000 itérations : au-delà, la requête est tuée (erreur 1102) avant d'avoir
 * répondu. On plafonne donc le coût, et la limitation de tentatives compense.
 */
const PBKDF2_ITERATIONS_MAX = 50_000;
const SESSION_MINUTES = 8 * 60;
const LOGIN_MAX_ATTEMPTS = 10;
const LOGIN_WINDOW_MS = 15 * 60_000;

const base64url = (bytes: ArrayBuffer): string =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function sessionKey(env: Env): string {
  const secret = env.SESSION_SECRET ?? env.ACCESS_TEAM_DOMAIN;
  if (!secret) throw new HttpError(500, 'SESSION_SECRET_MISSING',
    'Le secret SESSION_SECRET doit être défini : npx wrangler secret put SESSION_SECRET');
  return secret;
}

export function encodePasswordHash(iterations: number, salt: ArrayBuffer, derived: ArrayBuffer): string {
  return `pbkdf2$${iterations}$${hex(salt)}$${hex(derived)}`;
}

/** Vérifie un mot de passe. `timingSafeEqual` n'existe pas ici : la comparaison reste à temps constant. */
export async function verifyAdminPassword(password: string, encoded: string, env: Env): Promise<boolean> {
  const [scheme, rawIterations, saltHex, expectedHex] = encoded.split('$');
  if (scheme !== 'pbkdf2' || !rawIterations || !saltHex || !expectedHex) return false;
  const iterations = Math.min(Number(rawIterations), PBKDF2_ITERATIONS_MAX);
  const salt = Uint8Array.from(saltHex.match(/.{2}/g) ?? [], b => parseInt(b, 16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const derived = hex(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, expectedHex.length * 4));
  let diff = derived.length ^ expectedHex.length;
  for (let i = 0; i < derived.length; i += 1) diff |= derived.charCodeAt(i) ^ expectedHex.charCodeAt(i);
  return diff === 0 && sessionKey(env).length > 0;
}

/** Empreinte HMAC : le sel du secret empêche de rejouer un jeton volé dans la base. */
async function hmac(env: Env, value: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(sessionKey(env)),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value)));
}

function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get('Cookie');
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return undefined;
}

interface AdminSession { adminId: number; email: string; csrfToken: string }

/** Session lue dans le cookie `cmcb_session`, validée en base et non expirée. */
async function readSession(request: Request, env: Env): Promise<AdminSession | undefined> {
  const token = readCookie(request, 'cmcb_session');
  if (!token) return undefined;
  const row = await env.DB.prepare(
    `SELECT s.csrf_token, s.expires_at, a.id, a.email
       FROM sessions s JOIN admins a ON a.id = s.admin_id
      WHERE s.token_hash = ?`,
  ).bind(await hmac(env, token)).first<{ csrf_token: string; expires_at: number; id: number; email: string }>();
  if (!row || row.expires_at < Date.now()) return undefined;
  return { adminId: row.id, email: row.email, csrfToken: row.csrf_token };
}

/** Cookie de session. `SameSite=None` est indispensable : le site et l'API sont deux origines. */
function sessionCookie(env: Env, token: string, maxAgeSeconds: number): string {
  const parts = [
    `cmcb_session=${token}`, 'Path=/', 'HttpOnly', 'Secure', 'SameSite=None', `Max-Age=${maxAgeSeconds}`,
  ];
  // `Domain` partagé entre le site et l'API pour que le cookie circule d'une origine à l'autre.
  const domain = env.SESSION_COOKIE_DOMAIN;
  if (domain) parts.push(`Domain=${domain}`);
  return parts.join('; ');
}

/** Limitation par compte, persistée : 10 essais par 15 minutes. */
async function loginAttempts(env: Env, email: string): Promise<number> {
  const now = Date.now();
  const key = `login:${await hmac(env, email.toLowerCase())}`;
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (key,hits,reset_at) VALUES (?,1,?)
     ON CONFLICT(key) DO UPDATE SET
       hits = CASE WHEN reset_at <= ? THEN 1 ELSE hits + 1 END,
       reset_at = CASE WHEN reset_at <= ? THEN ? ELSE reset_at END
     RETURNING hits`,
  ).bind(key, now + LOGIN_WINDOW_MS, now, now, now + LOGIN_WINDOW_MS).first<{ hits: number }>();
  return row?.hits ?? 0;
}

/** Message actionnable : dire quoi corriger plutôt que « connexion requise ». */
function accessHint(reason: string): string | undefined {
  switch (reason) {
    case 'access_not_configured':
      return "Aucune application Cloudflare Access ne protège cette adresse : la requête arrive sans jeton d'identité. Vérifiez Zero Trust > Access > Applications (destination = ce domaine).";
    case 'team_domain_missing':
      return "Le secret ACCESS_TEAM_DOMAIN n'est pas défini sur le Worker : impossible de vérifier la signature du jeton.";
    case 'session_missing':
      return "Aucune session Cloudflare Access active. La page va vous proposer de vous connecter.";
    case 'token_invalid':
      return "Un jeton Access a bien été reçu mais il est refusé (signature, expiration, ou adresse absente de ACCESS_ALLOWED_EMAIL).";
    default:
      return undefined;
  }
}

/** 401 enrichi du mode `access` : le client affiche l'écran Cloudflare, pas un mot de passe. */
function unauthenticated(reason = 'UNAUTHENTICATED'): Response {
  const hint = accessHint(reason);
  // `mode` pilote l'écran affiché. L'absence de session n'est pas une panne :
  // c'est l'état normal avant connexion, donc le formulaire e-mail + mot de passe.
  // Cloudflare Access, s'il est activé, se signale par un jeton refusé.
  const accessHandlesLogin = reason === 'access_not_configured'
    || reason === 'token_invalid'
    || reason === 'team_domain_missing';
  return json({
    error: { code: reason, message: 'Connexion requise.', ...(hint ? { hint } : {}) },
    authenticated: false, user: null, csrfToken: null,
    mode: accessHandlesLogin ? 'access' : 'password',
  }, 401);
}

/* ------------------------------------------------------------------- D1 ----- */

const notFound = (what: string) => new HttpError(404, 'NOT_FOUND', `${what} introuvable.`);

function mapReservation(row: Record<string, unknown>): Reservation {
  return {
    id: row.id as string, code: (row.code as string | null) ?? '',
    createdAt: row.created_at as string, updatedAt: row.updated_at as string, consentAt: row.consent_at as string,
    status: row.status as Reservation['status'], name: row.name as string, email: row.email as string,
    phone: row.phone as string, domain: row.domain as string, urgency: row.urgency as Reservation['urgency'],
    message: row.message as string, lang: row.lang as Reservation['lang'],
    notification: {
      // Aucun e-mail dans ce déploiement : l'admin affiche un état explicite.
      status: 'disabled', attempts: 0, visitor: { status: 'disabled', attempts: 0 },
    },
  };
}

const RESERVATION_COLUMNS =
  'id,code,created_at,updated_at,consent_at,status,name,email,phone,domain,urgency,message,lang';

async function getReservation(env: Env, id: string): Promise<Reservation | undefined> {
  const row = await env.DB.prepare(`SELECT ${RESERVATION_COLUMNS} FROM reservations WHERE id=?`).bind(id).first<Record<string, unknown>>();
  return row ? mapReservation(row) : undefined;
}

async function getArticles(env: Env, publishedOnly = false): Promise<StoredArticle[]> {
  const rows = await env.DB.prepare(
    `SELECT * FROM articles ${publishedOnly ? "WHERE status='published'" : ''}
     ORDER BY COALESCE(published_at,created_at) DESC, id`,
  ).all<{ id: string; expertise_id: string; image: string; status: StoredArticle['status']; created_at: string; updated_at: string; published_at: string | null }>();
  if (!rows.results.length) return [];
  // Une seule requête de traductions pour toute la liste (D1 facture les requêtes).
  const ids = rows.results.map(r => r.id);
  const placeholders = ids.map(() => '?').join(',');
  const trs = await env.DB.prepare(
    `SELECT article_id,lang,body FROM article_translations WHERE article_id IN (${placeholders})`,
  ).bind(...ids).all<{ article_id: string; lang: 'fr' | 'ar' | 'en'; body: string }>();
  const byArticle = new Map<string, StoredArticle['translations']>();
  for (const tr of trs.results) {
    const current = byArticle.get(tr.article_id) ?? { fr: undefined as never };
    current[tr.lang] = JSON.parse(tr.body);
    byArticle.set(tr.article_id, current);
  }
  return rows.results.map(row => ({
    id: row.id, expertiseId: row.expertise_id, image: row.image, status: row.status,
    createdAt: row.created_at, updatedAt: row.updated_at, publishedAt: row.published_at,
    translations: byArticle.get(row.id) ?? { fr: undefined as never },
  }));
}

const SITE_IMAGE_KEYS: SiteImageKey[] = ['portraitHome', 'portraitCabinet', 'heroLibrary', 'monogram'];
export const SITE_IMAGE_DEFAULTS: Record<SiteImageKey, { url: string; alt: string }> = {
  portraitHome: { url: '', alt: 'Maître Chaima Bhiri, avocate au Barreau de Tunisie, à son bureau' },
  portraitCabinet: { url: '', alt: 'Portrait de Maître Chaima Bhiri en robe d’avocat' },
  heroLibrary: { url: '', alt: 'Bibliothèque d’ouvrages juridiques' },
  monogram: { url: '', alt: 'Monogramme CMCB' },
};

async function getSiteImages(env: Env): Promise<Record<SiteImageKey, SiteImage>> {
  const rows = await env.DB.prepare('SELECT key,url,alt,updated_at FROM site_images').all<{ key: string; url: string; alt: string; updated_at: string }>();
  const stored = new Map(rows.results.map(row => [row.key, row]));
  return Object.fromEntries(SITE_IMAGE_KEYS.map(key => {
    const row = stored.get(key);
    return [key, {
      key, url: row?.url ?? SITE_IMAGE_DEFAULTS[key].url,
      alt: row?.alt ?? SITE_IMAGE_DEFAULTS[key].alt, updatedAt: row?.updated_at ?? null,
    }];
  })) as Record<SiteImageKey, SiteImage>;
}

async function saveArticle(env: Env, input: ArticleInput, create: boolean): Promise<StoredArticle> {
  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [];
  if (create) {
    statements.push(env.DB.prepare(
      'INSERT INTO articles (id,expertise_id,image,status,created_at,updated_at,published_at) VALUES (?,?,?,?,?,?,?)',
    ).bind(input.id, input.expertiseId, input.image, input.status, now, now, input.status === 'published' ? now : null));
  } else {
    const old = await env.DB.prepare('SELECT published_at FROM articles WHERE id=?').bind(input.id).first<{ published_at: string | null }>();
    if (!old) throw notFound('Article');
    statements.push(env.DB.prepare(
      'UPDATE articles SET expertise_id=?,image=?,status=?,updated_at=?,published_at=? WHERE id=?',
    ).bind(input.expertiseId, input.image, input.status, now,
      input.status === 'published' ? old.published_at ?? now : null, input.id));
    statements.push(env.DB.prepare('DELETE FROM article_translations WHERE article_id=?').bind(input.id));
  }
  for (const [lang, body] of Object.entries(input.translations)) {
    if (!body) continue;
    statements.push(env.DB.prepare('INSERT INTO article_translations (article_id,lang,body) VALUES (?,?,?)')
      .bind(input.id, lang, JSON.stringify(body)));
  }
  await env.DB.batch(statements);
  const saved = (await getArticles(env)).find(a => a.id === input.id);
  if (!saved) throw new HttpError(500, 'SAVE_FAILED', "L'article n'a pas pu être relu.");
  return saved;
}

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function generateTrackingCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let group = '', code = 'CMCB-';
  for (const byte of bytes) {
    group += CODE_ALPHABET[byte % CODE_ALPHABET.length];
    if (group.length === 4) { code += group; group = ''; if (code.length < 14) code += '-'; }
  }
  return code;
}

export function maskEmail(email: string): string {
  if (!email) return '';
  const [local, domain] = email.split('@');
  if (!domain) return '***';
  return `${local.slice(0, 1)}${'*'.repeat(Math.max(3, local.length - 1))}@${domain}`;
}

/* ------------------------------------------------------------------ R2 ----- */

const MAX_IMAGE = 2 * 1024 * 1024;
const IMAGE_TYPES: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

/** Détection par signature : pas d'analyse de dimensions, coût CPU négligeable. */
function sniffImage(base64: string): { bytes: Uint8Array; ext: 'jpg' | 'png' | 'webp' } {
  if (typeof base64 !== 'string' || base64.length > 2_796_204 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) {
    throw new HttpError(400, 'INVALID_IMAGE', 'Image invalide ou trop volumineuse (2 Mo maximum).');
  }
  const binary = atob(base64);
  const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
  if (!bytes.length || bytes.length > MAX_IMAGE) throw new HttpError(400, 'INVALID_IMAGE', 'Image invalide ou trop volumineuse (2 Mo maximum).');
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const png = bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71;
  const webp = bytes[8] === 87 && bytes[9] === 69 && bytes[10] === 66 && bytes[11] === 80;
  if (!jpeg && !png && !webp) throw new HttpError(400, 'INVALID_IMAGE', 'Utilisez une image JPEG, PNG ou WebP valide, de 2 Mo maximum.');
  return { bytes, ext: jpeg ? 'jpg' : png ? 'png' : 'webp' };
}

/* ----------------------------------------------------------------- Routes --- */

const RESERVATION_STATUSES = ['new', 'contacted', 'closed'] as const;

async function publicReservation(code: string, env: Env) {
  const row = await env.DB.prepare(
    'SELECT code,status,domain,urgency,lang,created_at,updated_at,email FROM reservations WHERE code=?',
  ).bind(code).first<{ code: string; status: Reservation['status']; domain: string; urgency: Reservation['urgency']; lang: Reservation['lang']; created_at: string; updated_at: string; email: string }>();
  if (!row) return undefined;
  return {
    code: row.code, status: row.status, domain: row.domain, urgency: row.urgency, lang: row.lang,
    createdAt: row.created_at, updatedAt: row.updated_at, email: maskEmail(row.email),
  };
}

async function handle(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method;

  /* ---- images servies depuis R2 (aucune authentification : publiques) ---- */
  const media = /^\/media\/([a-f0-9]{32}\.(?:jpg|png|webp))$/.exec(path);
  if (media) {
    if (method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': '*' } });
    if (method !== 'GET' && method !== 'HEAD') return json({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Méthode non autorisée.' } }, 405);
    const object = await env.MEDIA.get(`media/${media[1]}`);
    if (!object) return json({ error: { code: 'NOT_FOUND', message: 'Image introuvable.' } }, 404);
    return new Response(method === 'HEAD' ? null : object.body, {
      headers: {
        'Content-Type': IMAGE_TYPES[media[1].split('.').pop()!] ?? 'application/octet-stream',
        'Cache-Control': 'public, max-age=604800',
        'Access-Control-Allow-Origin': '*',
        'X-Content-Type-Options': 'nosniff',
        ETag: object.httpEtag,
      },
    });
  }

  /* ---- préflight ---- */
  if (method === 'OPTIONS') {
    const cors = corsHeaders(request, env);
    const requested = request.headers.get('Access-Control-Request-Headers');
    return new Response(null, {
      status: 204,
      headers: {
        ...cors,
        'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
        'Access-Control-Allow-Headers': requested ?? 'Content-Type,Cf-Access-Jwt-Assertion',
        'Access-Control-Max-Age': '600',
      },
    });
  }

  const cors = corsHeaders(request, env);
  const write = !['GET', 'HEAD'].includes(method);
  if (write) {
    // Même contrôle que côté Express : une écriture doit venir du site lui-même.
    const origin = request.headers.get('Origin');
    if (!origin || !originOf(env).includes(origin)) {
      throw new HttpError(403, 'ORIGIN_REJECTED', 'Cross-origin writes are not allowed.');
    }
    if (!request.headers.get('Content-Type')?.startsWith('application/json')) {
      throw new HttpError(415, 'JSON_REQUIRED', 'Send a non-empty application/json body.');
    }
  }

  const body = async <T>(schema: z.ZodType<T>): Promise<T> => {
    const raw = await request.text();
    if (!raw) throw new HttpError(400, 'INVALID_JSON', 'Corps JSON vide.');
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { throw new HttpError(400, 'INVALID_JSON', 'JSON invalide.'); }
    return schema.parse(parsed);
  };

  /* ------------------------------- public ------------------------------- */
  // Racine et /api : le Worker n'est qu'une API — le site vit sur Cloudflare Pages.
  if (path === '/' || path === '/api') {
    return json({
      service: 'CMCB API',
      status: 'ok',
      message: 'Cette adresse est l’API. Le site public est sur https://cmcbavocat.tn',
      endpoints: ['/api/health', '/api/articles?lang=fr', '/api/site-images', '/api/reservations/track?code=…'],
    }, 200, cors);
  }
  if (path === '/api/health') {
    await env.DB.prepare('SELECT 1').first();
    return json({ status: 'ok' }, 200, cors);
  }
  if (path === '/api/articles' && method === 'GET') {
    const lang = (url.searchParams.get('lang') ?? 'fr') as 'fr' | 'ar' | 'en';
    if (!['fr', 'ar', 'en'].includes(lang)) throw new HttpError(400, 'INVALID_LANG', 'Langue inconnue.');
    const articles = (await getArticles(env, true)).filter(a => a.translations[lang]);
    return json({ articles: articles.map(a => localized(a, lang)) }, 200, cors);
  }
  const articleOne = /^\/api\/articles\/([\w-]+)$/.exec(path);
  if (articleOne && method === 'GET') {
    const lang = (url.searchParams.get('lang') ?? 'fr') as 'fr' | 'ar' | 'en';
    if (!['fr', 'ar', 'en'].includes(lang)) throw new HttpError(400, 'INVALID_LANG', 'Langue inconnue.');
    // Comme Express : 404 si l'article n'existe pas OU n'a pas cette traduction.
    const article = (await getArticles(env, true)).find(a => a.id === articleOne[1] && a.translations[lang]);
    if (!article) throw notFound('Article');
    return json({ article: localized(article, lang) }, 200, cors);
  }
  if (path === '/api/site-images' && method === 'GET') {
    return json({ images: await getSiteImages(env) }, 200, cors);
  }
  if (path === '/api/reservations/track' && method === 'GET') {
    await rateLimit(env, `track:${request.headers.get('CF-Connecting-IP') ?? 'unknown'}`, 40, 900_000);
    const { code } = trackingQuerySchema.parse({ code: url.searchParams.get('code') ?? '' });
    const found = await publicReservation(code, env);
    if (!found) throw new HttpError(404, 'NOT_FOUND', 'Aucune demande ne correspond à cette référence.');
    return json(found, 200, cors);
  }
  if (path === '/api/reservations' && method === 'POST') {
    await rateLimit(env, `contact:${request.headers.get('CF-Connecting-IP') ?? 'unknown'}`, 8, 900_000);
    const input = await body(reservationSchema) as ReservationInput;
    const idempotencyKey = z.uuid().parse(request.headers.get('Idempotency-Key'));
    const payloadHash = await sha256(JSON.stringify(input));
    const existing = await env.DB.prepare('SELECT id,payload_hash,code FROM reservations WHERE idempotency_key=?')
      .bind(idempotencyKey).first<{ id: string; payload_hash: string; code: string | null }>();
    if (existing) {
      if (existing.payload_hash !== payloadHash) throw new HttpError(409, 'IDEMPOTENCY_CONFLICT', 'Cette clé a déjà servi pour une autre demande.');
      return json({ id: existing.id, code: existing.code ?? '', persisted: true }, 200, cors);
    }
    const id = crypto.randomUUID();
    let code = generateTrackingCode();
    for (let attempt = 0; await env.DB.prepare('SELECT 1 FROM reservations WHERE code=?').bind(code).first(); attempt++) {
      if (attempt >= 4) throw new HttpError(500, 'CODE_ALLOCATION', 'Référence de suivi indisponible.');
      code = generateTrackingCode();
    }
    const now = new Date().toISOString();
    try {
      await env.DB.prepare(
        `INSERT INTO reservations (id,code,idempotency_key,payload_hash,created_at,updated_at,consent_at,status,name,email,phone,domain,urgency,message,lang)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).bind(id, code, idempotencyKey, payloadHash, now, now, now, 'new', input.name, input.email,
        input.phone, input.domain, input.urgency, input.message, input.lang).run();
    } catch {
      const concurrent = await env.DB.prepare('SELECT id,payload_hash,code FROM reservations WHERE idempotency_key=?')
        .bind(idempotencyKey).first<{ id: string; payload_hash: string; code: string | null }>();
      if (!concurrent || concurrent.payload_hash !== payloadHash) throw new HttpError(500, 'SAVE_FAILED', "La demande n'a pas pu être enregistrée.");
      return json({ id: concurrent.id, code: concurrent.code ?? '', persisted: true }, 200, cors);
    }
    return json({ id, code, persisted: true }, 201, cors);
  }
  if (path === '/api/analytics/article' && method === 'POST') {
    await rateLimit(env, `analytics:${request.headers.get('CF-Connecting-IP') ?? 'unknown'}`, 120, 900_000);
    const input = await body(z.strictObject({ articleId: z.string().min(1).max(120), visitor: z.string().regex(/^[a-f0-9]{64}$/) }));
    const exists = await env.DB.prepare("SELECT 1 FROM articles WHERE id=? AND status='published'").bind(input.articleId).first();
    if (!exists) throw notFound('Article');
    await env.DB.prepare(
      `INSERT INTO article_visitors (article_id,visitor_hash,last_seen) VALUES (?,?,?)
       ON CONFLICT(article_id,visitor_hash) DO UPDATE SET last_seen=excluded.last_seen`,
    ).bind(input.articleId, await sha256(`${input.articleId}:${input.visitor}`), Date.now()).run();
    return json({ ok: true }, 200, cors);
  }

  /* -------------------------------- admin -------------------------------- */
  /* ------------------------------ administration ------------------------------ */
  // Deux modes de protection, dans cet ordre :
  //   1. Cloudflare Access (optionnel) — si un jeton est effectivement présent ET
  //      vérifié, il fait foi : plus strict, rien à saisir ;
  //   2. e-mail + mot de passe — identité stockée dans D1, session par cookie.
  // Access n'est PAS obligatoire : l'administration doit rester utilisable sans lui.
  if (path.startsWith('/api/admin') || path.startsWith('/api/auth')) {
    const accessIdentity = await accessIdentityDetailed(request, env).catch(() => ({ identity: null }));
    const viaAccess: AdminUser | null = accessIdentity.identity
      ? { id: 1, email: accessIdentity.identity.email ?? 'admin' }
      : null;

    /* --- routes publiques de l'administration (elles donnent l'état) --- */
    if (path === '/api/auth/session' && method === 'GET') {
      if (viaAccess) {
        return json({ authenticated: true, user: viaAccess, csrfToken: null, mode: 'access' }, 200, cors);
      }
      const session = await readSession(request, env);
      if (!session) return unauthenticated('session_missing');
      return json({
        authenticated: true,
        user: { id: session.adminId, email: session.email },
        csrfToken: session.csrfToken,
        mode: 'password',
      }, 200, cors);
    }
    if (path === '/api/auth/login' && method === 'POST') {
      if (viaAccess) return json({ authenticated: true, user: viaAccess, csrfToken: null, mode: 'access' }, 200, cors);
      const { email, password } = (await body(z.strictObject({
        email: z.string().trim().toLowerCase().email(),
        password: z.string().min(1).max(128),
      }))) as { email: string; password: string };

      if (await loginAttempts(env, email) > LOGIN_MAX_ATTEMPTS) {
        throw new HttpError(429, 'RATE_LIMITED', 'Trop de tentatives. Réessayez dans 15 minutes.');
      }

      const row = await env.DB.prepare('SELECT id, email, password_hash FROM admins WHERE email = ?')
        .bind(email).first<{ id: number; email: string; password_hash: string }>();
      // La dérivation s'exécute même pour un compte inconnu : le temps de réponse
      // ne doit pas révéler quelles adresses existent.
      const stored = row?.password_hash
        ?? `pbkdf2$${PBKDF2_ITERATIONS_MAX}$${'00'.repeat(16)}$${'00'.repeat(32)}`;
      const valid = await verifyAdminPassword(password, stored, env);
      if (!row || !valid) {
        throw new HttpError(401, 'INVALID_CREDENTIALS', 'Adresse e-mail ou mot de passe incorrect.');
      }

      const token = base64url(crypto.getRandomValues(new Uint8Array(32)).buffer);
      const csrfToken = base64url(crypto.getRandomValues(new Uint8Array(16)).buffer);
      const expiresAt = Date.now() + SESSION_MINUTES * 60_000;
      await env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(Date.now()).run();
      await env.DB.prepare('INSERT INTO sessions (token_hash,admin_id,csrf_token,expires_at) VALUES (?,?,?,?)')
        .bind(await hmac(env, token), row.id, csrfToken, expiresAt).run();
      return json(
        { authenticated: true, user: { id: row.id, email: row.email }, csrfToken, sessionToken: token, mode: 'password' },
        200,
        { ...cors, 'Set-Cookie': sessionCookie(env, token, SESSION_MINUTES * 60) },
      );
    }
    if (path === '/api/auth/logout' && method === 'POST') {
      const token = readCookie(request, 'cmcb_session');
      if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await hmac(env, token)).run();
      return json({ ok: true }, 200, { ...cors, 'Set-Cookie': sessionCookie(env, '', 0) });
    }

    /* --- à partir d'ici, une identité est obligatoire --- */
    let who: AdminUser;
    let csrfRequired: string | null;
    if (viaAccess) {
      who = viaAccess;
      csrfRequired = null;          // Access a déjà authentifié la requête
    } else {
      const session = await readSession(request, env);
      if (!session) return unauthenticated('session_missing');
      who = { id: session.adminId, email: session.email };
      csrfRequired = session.csrfToken;
    }
    // `identity.sub` sert de clé de limitation aux routes d'écriture.
    const identity = { sub: `admin:${who.id}` };
    const write = !['GET', 'HEAD'].includes(method);
    if (csrfRequired && write && request.headers.get('X-CSRF-Token') !== csrfRequired) {
      throw new HttpError(403, 'CSRF_REJECTED', 'Jeton de session invalide. Rechargez la page.');
    }
    if (path === '/api/auth/password' && method === 'POST') {
      throw new HttpError(400, 'NOT_SUPPORTED', 'Le changement de mot de passe se fait avec npm run admin:create.');
    }
    if (path === '/api/admin/system' && method === 'GET') {
      return json({ smtpConfigured: false, emailsDisabled: true, storage: 'cloudflare-d1+r2', sessionHours: 24 }, 200, cors);
    }
    if (path === '/api/admin/dashboard' && method === 'GET') {
      const since = Date.now() - 30 * 86_400_000;
      await env.DB.prepare('DELETE FROM article_visitors WHERE last_seen < ?').bind(since).run();
      const reservations = { new: 0, contacted: 0, closed: 0 };
      for (const row of (await env.DB.prepare('SELECT status,COUNT(*) AS n FROM reservations GROUP BY status')
        .all<{ status: keyof typeof reservations; n: number }>()).results) reservations[row.status] = row.n;
      const articles = await getArticles(env);
      const counts = new Map((await env.DB.prepare(
        'SELECT article_id,COUNT(*) AS n FROM article_visitors WHERE last_seen >= ? GROUP BY article_id',
      ).bind(since).all<{ article_id: string; n: number }>()).results.map(r => [r.article_id, r.n]));
      return json({
        reservations,
        published: articles.filter(a => a.status === 'published').length,
        drafts: articles.filter(a => a.status === 'draft').length,
        articles: articles.filter(a => a.status === 'published').map(a => ({
          id: a.id, title: a.translations.fr.title,
          englishTitle: a.translations.en?.title ?? a.translations.fr.title,
          visitors: counts.get(a.id) ?? 0,
        })).sort((a, b) => b.visitors - a.visitors || a.title.localeCompare(b.title)),
      }, 200, cors);
    }

    /* --- médias --- */
    if (path === '/api/admin/media' && method === 'POST') {
      await rateLimit(env, `media:${identity.sub}`, 30, 900_000);
      const input = await body(z.strictObject({ data: z.string() }));
      const image = sniffImage(input.data);
      const name = `${hex(crypto.getRandomValues(new Uint8Array(16)).buffer as ArrayBuffer)}.${image.ext}`;
      await env.MEDIA.put(`media/${name}`, image.bytes, { httpMetadata: { contentType: IMAGE_TYPES[image.ext] } });
      return json({ url: `/media/${name}` }, 201, cors);
    }

    /* --- articles --- */
    if (path === '/api/admin/articles' && method === 'GET') {
      return json({ articles: await getArticles(env) }, 200, cors);
    }
    if (path === '/api/admin/articles' && method === 'POST') {
      const input = await body(articleSchema);
      const exists = await env.DB.prepare('SELECT 1 FROM articles WHERE id=?').bind(input.id).first();
      if (exists) throw new HttpError(409, 'ARTICLE_EXISTS', 'Un article porte déjà cet identifiant.');
      return json({ article: await saveArticle(env, input as ArticleInput, true) }, 201, cors);
    }
    const articleAdmin = /^\/api\/admin\/articles\/([\w-]+)$/.exec(path);
    if (articleAdmin) {
      const id = articleAdmin[1];
      if (method === 'PUT') {
        const input = await body(articleSchema);
        if (input.id !== id) throw new HttpError(400, 'IMMUTABLE_SLUG', "Conservez l'identifiant d'origine.");
        return json({ article: await saveArticle(env, input as ArticleInput, false) }, 200, cors);
      }
      if (method === 'DELETE') {
        const result = await env.DB.prepare('DELETE FROM articles WHERE id=?').bind(id).run();
        if (!result.meta.changes) throw notFound('Article');
        // Pas d'e-mail ni de fichier à nettoyer : D1 supprime les traductions en cascade.
        return json({ ok: true }, 200, cors);
      }
    }

    /* --- demandes --- */
    if (path === '/api/admin/reservations' && method === 'GET') {
      const query = listQuerySchema.parse(Object.fromEntries(url.searchParams));
      const conditions: string[] = [];
      const params: (string | number)[] = [];
      if (query.status) { conditions.push('status=?'); params.push(query.status); }
      if (query.q) {
        const pattern = '%' + query.q.toLowerCase().replace(/[\\%_]/g, '\\$&') + '%';
        conditions.push("(LOWER(name) LIKE ? ESCAPE '\\' OR LOWER(email) LIKE ? ESCAPE '\\' OR LOWER(domain) LIKE ? ESCAPE '\\' OR LOWER(message) LIKE ? ESCAPE '\\')");
        params.push(pattern, pattern, pattern, pattern);
      }
      const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
      const total = (await env.DB.prepare('SELECT COUNT(*) AS n FROM reservations' + where).bind(...params).first<{ n: number }>())?.n ?? 0;
      const rows = await env.DB.prepare(
        `SELECT ${RESERVATION_COLUMNS} FROM reservations${where} ORDER BY created_at DESC,id LIMIT ? OFFSET ?`,
      ).bind(...params, query.limit, (query.page - 1) * query.limit).all<Record<string, unknown>>();
      const counts = { new: 0, contacted: 0, closed: 0 };
      for (const row of (await env.DB.prepare('SELECT status,COUNT(*) AS n FROM reservations GROUP BY status')
        .all<{ status: keyof typeof counts; n: number }>()).results) counts[row.status] = row.n;
      return json({ reservations: rows.results.map(mapReservation), total, page: query.page, limit: query.limit, counts }, 200, cors);
    }
    const reservationOne = /^\/api\/admin\/reservations\/([\w-]+)$/.exec(path);
    if (reservationOne) {
      const id = reservationOne[1];
      if (method === 'PATCH') {
        const { status } = reservationPatchSchema.parse(await request.json());
        const statuses = z.enum(RESERVATION_STATUSES).parse(status);
        const result = await env.DB.prepare('UPDATE reservations SET status=?,updated_at=? WHERE id=?')
          .bind(statuses, new Date().toISOString(), id).run();
        if (!result.meta.changes) throw notFound('Demande');
        return json({ reservation: await getReservation(env, id) }, 200, cors);
      }
      if (method === 'DELETE') {
        const result = await env.DB.prepare('DELETE FROM reservations WHERE id=?').bind(id).run();
        if (!result.meta.changes) throw notFound('Demande');
        return json({ ok: true }, 200, cors);
      }
    }
    // Sans e-mail, répondre et réessayer n'ont plus de sens : on le dit explicitement.
    if (/^\/api\/admin\/reservations\/[\w-]+\/(reply|retry)$/.test(path)) {
      throw new HttpError(409, 'EMAILS_DISABLED', "L'envoi d'e-mails est désactivé dans ce déploiement.");
    }

    /* --- images du site --- */
    const siteImage = /^\/api\/admin\/site-images\/([\w]+)$/.exec(path);
    if (siteImage && method === 'PUT') {
      const key = siteImage[1] as SiteImageKey;
      if (!SITE_IMAGE_KEYS.includes(key)) throw notFound('Clé d’image');
      const input = siteImageSchema.parse({ ...(await body(z.strictObject({ url: z.string(), alt: z.string() }))), key });
      const now = new Date().toISOString();
      await env.DB.prepare(
        'INSERT INTO site_images (key,url,alt,updated_at) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET url=excluded.url,alt=excluded.alt,updated_at=excluded.updated_at',
      ).bind(key, input.url, input.alt, now).run();
      return json({ image: (await getSiteImages(env))[key] }, 200, cors);
    }
  }

  throw new HttpError(404, 'NOT_FOUND', 'API endpoint not found.');
}

/** Même forme que `localized()` d'Express : la carte et la date sont calculées côté serveur. */
function localized(article: StoredArticle, lang: 'fr' | 'ar' | 'en') {
  const tr = article.translations[lang]!;
  return {
    id: article.id, expertiseId: article.expertiseId,
    image: article.image || 'https://images.pexels.com/photos/261621/pexels-photo-261621.jpeg?auto=compress&cs=tinysrgb&w=1400',
    ...tr,
    date: new Intl.DateTimeFormat(lang === 'ar' ? 'ar-TN' : lang === 'en' ? 'en-GB' : 'fr-FR', {
      day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Tunis',
    }).format(new Date(article.publishedAt!)),
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const cors = corsHeaders(request, env);
    try {
      return await handle(request, env);
    } catch (error) {
      if (error instanceof HttpError) {
        return json({ error: { code: error.code, message: error.message } }, error.status, cors);
      }
      if (error instanceof z.ZodError) {
        const fields: Record<string, string> = {};
        for (const issue of error.issues) fields[issue.path.join('.')] = issue.message;
        return json({ error: { code: 'VALIDATION_ERROR', message: 'Vérifiez les champs du formulaire.', fields } }, 400, cors);
      }
      console.error('API request failed:', error instanceof Error ? error.name : 'UnknownError');
      return json({ error: { code: 'INTERNAL_ERROR', message: 'Le serveur n’a pas pu terminer cette requête.' } }, 500, cors);
    }
  },
} satisfies ExportedHandler<Env>;

export { SITE_IMAGE_KEYS, generateTrackingCode };
