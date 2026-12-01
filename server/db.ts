import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, chmodSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import type { StoredArticle, ArticleInput, Reservation, ReservationInput, AdminUser, ReservationTracking } from '../src/lib/api-types.js';
import { SEED_ARTICLES } from './seed.js';

export function openDatabase(filename: string): DatabaseSync {
  if (filename !== ':memory:') { mkdirSync(path.dirname(filename), { recursive: true }); chmodSync(path.dirname(filename), 0o700); }
  const db = new DatabaseSync(filename);
  if (filename !== ':memory:') chmodSync(filename, 0o600);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS admins (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE, csrf_token TEXT NOT NULL, expires_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
    CREATE TABLE IF NOT EXISTS articles (id TEXT PRIMARY KEY, expertise_id TEXT NOT NULL, image TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('draft','published')), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, published_at TEXT);
    CREATE TABLE IF NOT EXISTS article_translations (article_id TEXT NOT NULL REFERENCES articles(id) ON DELETE CASCADE, lang TEXT NOT NULL CHECK(lang IN ('fr','ar','en')), body TEXT NOT NULL, PRIMARY KEY(article_id,lang));
    CREATE TABLE IF NOT EXISTS reservations (id TEXT PRIMARY KEY, code TEXT, idempotency_key TEXT NOT NULL UNIQUE, payload_hash TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, consent_at TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('new','contacted','closed')), name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL, domain TEXT NOT NULL, urgency TEXT NOT NULL, message TEXT NOT NULL, lang TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS reservations_created ON reservations(created_at DESC);
    CREATE INDEX IF NOT EXISTS reservations_status ON reservations(status);
    CREATE TABLE IF NOT EXISTS outbox (reservation_id TEXT NOT NULL REFERENCES reservations(id) ON DELETE CASCADE, kind TEXT NOT NULL DEFAULT 'firm' CHECK(kind IN ('firm','visitor','reply')), status TEXT NOT NULL CHECK(status IN ('disabled','pending','sending','sent','failed')), attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER NOT NULL DEFAULT 0, last_error TEXT, sent_at TEXT, PRIMARY KEY(reservation_id, kind));
    CREATE TABLE IF NOT EXISTS reservation_replies (reservation_id TEXT NOT NULL REFERENCES reservations(id) ON DELETE CASCADE, body TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS site_images (key TEXT PRIMARY KEY, url TEXT NOT NULL, alt TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS rate_limits (key TEXT PRIMARY KEY, hits INTEGER NOT NULL, reset_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS article_visitors (article_id TEXT NOT NULL REFERENCES articles(id) ON DELETE CASCADE, visitor_hash TEXT NOT NULL, last_seen INTEGER NOT NULL, PRIMARY KEY(article_id,visitor_hash));
    CREATE INDEX IF NOT EXISTS article_visitors_last_seen ON article_visitors(last_seen);
  `);
  if (!db.prepare("SELECT value FROM meta WHERE key='articles_seeded'").get()) {
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const article of SEED_ARTICLES) {
        db.prepare('INSERT OR IGNORE INTO articles VALUES (?, ?, ?, ?, ?, ?, ?)').run(article.id, article.expertiseId, article.image, article.status, article.createdAt, article.updatedAt, article.publishedAt);
        for (const [lang, body] of Object.entries(article.translations)) db.prepare('INSERT OR IGNORE INTO article_translations VALUES (?, ?, ?)').run(article.id, lang, JSON.stringify(body));
      }
      db.prepare("INSERT INTO meta VALUES ('articles_seeded','1')").run();
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  // Migration: tracking references for existing databases. Legacy rows keep a NULL code
  // (they predate the feature); new rows always receive one through createReservation.
  const reservationColumns = db.prepare('PRAGMA table_info(reservations)').all() as unknown as { name: string }[];
  if (!reservationColumns.some(column => column.name === 'code')) db.exec('ALTER TABLE reservations ADD COLUMN code TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS reservations_code ON reservations(code)');
  // Migration: the outbox used to hold one row per reservation (firm notification only).
  const outboxColumns = db.prepare('PRAGMA table_info(outbox)').all() as unknown as { name: string }[];
  if (!outboxColumns.some(column => column.name === 'kind')) {
    db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE outbox_next (reservation_id TEXT NOT NULL REFERENCES reservations(id) ON DELETE CASCADE, kind TEXT NOT NULL DEFAULT 'firm' CHECK(kind IN ('firm','visitor','reply')), status TEXT NOT NULL CHECK(status IN ('disabled','pending','sending','sent','failed')), attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER NOT NULL DEFAULT 0, last_error TEXT, sent_at TEXT, PRIMARY KEY(reservation_id, kind));
      INSERT INTO outbox_next (reservation_id,kind,status,attempts,next_attempt_at,last_error,sent_at) SELECT reservation_id,'firm',status,attempts,next_attempt_at,last_error,sent_at FROM outbox;
      DROP TABLE outbox;
      ALTER TABLE outbox_next RENAME TO outbox;
      COMMIT;`);
  }
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  db.prepare("UPDATE outbox SET status='pending', next_attempt_at=0 WHERE status='sending'").run();
  return db;
}
export function transaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try { const result = fn(); db.exec('COMMIT'); return result; } catch (error) { db.exec('ROLLBACK'); throw error; }
}
export function getAdmins(db: DatabaseSync): AdminUser[] { return db.prepare('SELECT id,email FROM admins ORDER BY id').all() as unknown as AdminUser[]; }
export function getArticles(db: DatabaseSync, publishedOnly = false): StoredArticle[] {
  const rows = db.prepare(`SELECT * FROM articles ${publishedOnly ? "WHERE status='published'" : ''} ORDER BY COALESCE(published_at,created_at) DESC, id`).all() as unknown as { id: string; expertise_id: string; image: string; status: StoredArticle['status']; created_at: string; updated_at: string; published_at: string | null }[];
  const select = db.prepare('SELECT lang,body FROM article_translations WHERE article_id=?');
  return rows.map(row => {
    const translations: StoredArticle['translations'] = { fr: undefined as never };
    for (const tr of select.all(row.id) as unknown as { lang: 'fr' | 'ar' | 'en'; body: string }[]) translations[tr.lang] = JSON.parse(tr.body);
    return { id: row.id, expertiseId: row.expertise_id, image: row.image, status: row.status, createdAt: row.created_at, updatedAt: row.updated_at, publishedAt: row.published_at, translations };
  });
}
export function saveArticle(db: DatabaseSync, input: ArticleInput, create: boolean): StoredArticle {
  transaction(db, () => {
    const now = new Date().toISOString();
    const old = db.prepare('SELECT published_at FROM articles WHERE id=?').get(input.id) as { published_at: string | null } | undefined;
    if (create) db.prepare('INSERT INTO articles VALUES (?, ?, ?, ?, ?, ?, ?)').run(input.id, input.expertiseId, input.image, input.status, now, now, input.status === 'published' ? now : null);
    else {
      if (!old) throw new Error('Article not found.');
      db.prepare('UPDATE articles SET expertise_id=?,image=?,status=?,updated_at=?,published_at=? WHERE id=?').run(input.expertiseId, input.image, input.status, now, input.status === 'published' ? old.published_at ?? now : null, input.id);
      db.prepare('DELETE FROM article_translations WHERE article_id=?').run(input.id);
    }
    for (const [lang, body] of Object.entries(input.translations)) db.prepare('INSERT INTO article_translations VALUES (?, ?, ?)').run(input.id, lang, JSON.stringify(body));
  });
  return getArticles(db).find(a => a.id === input.id)!;
}
function mapReservation(row: Record<string, unknown>): Reservation {
  return {
    id: row.id as string, code: (row.code as string | null) ?? '', createdAt: row.created_at as string, updatedAt: row.updated_at as string, consentAt: row.consent_at as string,
    status: row.status as Reservation['status'], name: row.name as string, email: row.email as string, phone: row.phone as string, domain: row.domain as string,
    urgency: row.urgency as Reservation['urgency'], message: row.message as string, lang: row.lang as Reservation['lang'],
    notification: {
      status: row.notification_status as Reservation['notification']['status'], attempts: row.attempts as number,
      visitor: { status: (row.visitor_status as Reservation['notification']['status']) ?? 'disabled', attempts: (row.visitor_attempts as number) ?? 0 },
    },
  };
}
// The dashboard "notification" field keeps describing the firm notification; the visitor
// receipt is exposed separately so the admin can retry each one independently.
const RESERVATION_SELECT = `SELECT r.*,f.status AS notification_status,f.attempts,
  v.status AS visitor_status,v.attempts AS visitor_attempts
  FROM reservations r JOIN outbox f ON f.reservation_id=r.id AND f.kind='firm'
  LEFT JOIN outbox v ON v.reservation_id=r.id AND v.kind='visitor'`;
export function getReservation(db: DatabaseSync, id: string): Reservation | undefined {
  const row = db.prepare(RESERVATION_SELECT + ' WHERE r.id=?').get(id) as unknown as Record<string, unknown> | undefined;
  return row ? mapReservation(row) : undefined;
}
export function getReservations(db: DatabaseSync): Reservation[] {
  return (db.prepare(RESERVATION_SELECT + ' ORDER BY r.created_at DESC,r.id').all() as unknown as Record<string, unknown>[]).map(mapReservation);
}
export function listReservations(db: DatabaseSync, query: { page: number; limit: number; status?: string; q?: string }) {
  const conditions: string[] = []; const params: (string | number)[] = [];
  if (query.status) { conditions.push('r.status=?'); params.push(query.status); }
  if (query.q) {
    const pattern = '%' + query.q.toLowerCase().replace(/[\\%_]/g, '\\$&') + '%';
    conditions.push("(LOWER(r.name) LIKE ? ESCAPE '\\' OR LOWER(r.email) LIKE ? ESCAPE '\\' OR LOWER(r.domain) LIKE ? ESCAPE '\\' OR LOWER(r.message) LIKE ? ESCAPE '\\')");
    params.push(pattern, pattern, pattern, pattern);
  }
  const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
  const total = (db.prepare('SELECT COUNT(*) AS n FROM reservations r' + where).get(...params) as unknown as { n: number }).n;
  const rows = db.prepare(RESERVATION_SELECT + where + ' ORDER BY r.created_at DESC,r.id LIMIT ? OFFSET ?').all(...params, query.limit, (query.page - 1) * query.limit) as unknown as Record<string, unknown>[];
  const counts = { new: 0, contacted: 0, closed: 0 };
  for (const row of db.prepare('SELECT status,COUNT(*) AS n FROM reservations GROUP BY status').all() as unknown as { status: keyof typeof counts; n: number }[]) counts[row.status] = row.n;
  return { reservations: rows.map(mapReservation), total, page: query.page, limit: query.limit, counts };
}
// No 0/O/1/I/L: the reference may be read out loud or retyped by hand.
/**
 * Photographs the firm can replace from the admin. Article and practice-area images
 * keep their own editor; only the identity visuals the lawyer owns live here.
 */
export const SITE_IMAGE_KEYS = ['portraitHome', 'portraitCabinet', 'heroLibrary', 'monogram'] as const;
export type SiteImageKey = (typeof SITE_IMAGE_KEYS)[number];
export interface SiteImage { key: SiteImageKey; url: string; alt: string; updatedAt: string | null }
/** Bundled defaults (empty url = keep the file shipped with the build). */
export const SITE_IMAGE_DEFAULTS: Record<SiteImageKey, { url: string; alt: string }> = {
  portraitHome: { url: '', alt: 'Maître Chaima Bhiri, avocate au Barreau de Tunisie, à son bureau' },
  portraitCabinet: { url: '', alt: 'Portrait de Maître Chaima Bhiri en robe d’avocat' },
  heroLibrary: { url: '', alt: 'Bibliothèque d’ouvrages juridiques' },
  monogram: { url: '', alt: 'Monogramme CMCB' },
};
export function getSiteImages(db: DatabaseSync): Record<SiteImageKey, SiteImage> {
  const rows = db.prepare('SELECT key,url,alt,updated_at FROM site_images').all() as unknown as { key: string; url: string; alt: string; updated_at: string }[];
  const stored = new Map(rows.map(row => [row.key, row]));
  return Object.fromEntries(SITE_IMAGE_KEYS.map(key => {
    const row = stored.get(key);
    return [key, { key, url: row?.url ?? SITE_IMAGE_DEFAULTS[key].url, alt: row?.alt ?? SITE_IMAGE_DEFAULTS[key].alt, updatedAt: row?.updated_at ?? null }];
  })) as Record<SiteImageKey, SiteImage>;
}
export function setSiteImage(db: DatabaseSync, key: SiteImageKey, url: string, alt: string): SiteImage {
  const now = new Date().toISOString();
  db.prepare('INSERT INTO site_images (key,url,alt,updated_at) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET url=excluded.url,alt=excluded.alt,updated_at=excluded.updated_at').run(key, url, alt, now);
  return getSiteImages(db)[key];
}
/** Previous uploads that no stored row references any more, so replaced files can be removed. */
export function orphanMediaNames(db: DatabaseSync, mediaRootNames: string[]): string[] {
  const referenced = new Set<string>();
  for (const row of db.prepare('SELECT url FROM site_images').all() as unknown as { url: string }[]) {
    const match = /^\/media\/([a-f0-9]{32}\.(?:jpg|png|webp))$/.exec(row.url);
    if (match) referenced.add(match[1]);
  }
  for (const row of db.prepare('SELECT image FROM articles').all() as unknown as { image: string }[]) {
    const match = /^\/media\/([a-f0-9]{32}\.(?:jpg|png|webp))$/.exec(row.image);
    if (match) referenced.add(match[1]);
  }
  return mediaRootNames.filter(name => !referenced.has(name));
}
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** Random tracking reference, e.g. CMCB-7K3Q-M2XD. Entropy (30^8 ≈ 6.5e11) is enough to resist guessing behind a rate limit. */
export function generateTrackingCode(): string {
  let group = '',
    code = 'CMCB-';
  for (const byte of randomBytes(8)) {
    group += CODE_ALPHABET[byte % CODE_ALPHABET.length];
    if (group.length === 4) { code += group; group = ''; if (code.length < 14) code += '-'; }
  }
  return code;
}
export function createReservation(db: DatabaseSync, input: ReservationInput, id: string, key: string, payloadHash: string, mailEnabled: boolean): Reservation {
  const now = new Date().toISOString();
  transaction(db, () => {
    let code = generateTrackingCode();
    for (let attempt = 0; db.prepare('SELECT 1 FROM reservations WHERE code=?').get(code); attempt++) {
      if (attempt >= 4) throw new Error('Could not allocate a unique tracking reference.');
      code = generateTrackingCode();
    }
    db.prepare('INSERT INTO reservations (id,code,idempotency_key,payload_hash,created_at,updated_at,consent_at,status,name,email,phone,domain,urgency,message,lang) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id, code, key, payloadHash, now, now, now, 'new', input.name, input.email, input.phone, input.domain, input.urgency, input.message, input.lang);
    db.prepare("INSERT INTO outbox (reservation_id,kind,status) VALUES (?,'firm',?)").run(id, mailEnabled ? 'pending' : 'disabled');
    // A receipt row only exists when the visitor left an address. It waits as 'disabled'
    // without SMTP and is reactivated by the worker once SMTP is configured.
    if (input.email) db.prepare("INSERT INTO outbox (reservation_id,kind,status) VALUES (?,'visitor','disabled')").run(id);
  });
  return getReservation(db, id)!;
}
export type PublicReservation = ReservationTracking;
/**
 * Public lookup by reference. Only non-sensitive fields are returned: no message, no
 * name, no identifier. The reference is the credential, protected by a strict rate limit.
 */
export function findPublicReservation(db: DatabaseSync, code: string): PublicReservation | undefined {
  const row = db.prepare('SELECT code,status,domain,urgency,lang,created_at,updated_at,email FROM reservations WHERE code=?').get(code) as unknown as { code: string; status: PublicReservation['status']; domain: string; urgency: PublicReservation['urgency']; lang: PublicReservation['lang']; created_at: string; updated_at: string; email: string } | undefined;
  if (!row) return undefined;
  return { code: row.code, status: row.status, domain: row.domain, urgency: row.urgency, lang: row.lang, createdAt: row.created_at, updatedAt: row.updated_at, email: maskEmail(row.email) };
}
/** "amina@example.com" -> "a***@example.com": enough to recognise your own request. */
export function maskEmail(email: string): string {
  if (!email) return '';
  const [local, domain] = email.split('@');
  if (!domain) return '***';
  return `${local.slice(0, 1)}${'*'.repeat(Math.max(3, local.length - 1))}@${domain}`;
}
