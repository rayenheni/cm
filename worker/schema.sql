-- CMCB · schéma D1 (SQLite) pour le déploiement 100 % Cloudflare.
-- Identique à server/db.ts, à trois différences près, toutes liées à la suppression
-- de l'e-mailing et au passage à Access :
--   * pas de table `outbox`            (aucun envoi de message)
--   * pas de table `reservation_replies` (aucune réponse envoyée)
--   * pas de table `admins` / `sessions` (l'identité vient de Cloudflare Access)

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS articles (
  id           TEXT PRIMARY KEY,
  expertise_id TEXT NOT NULL,
  image        TEXT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('draft','published')),
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  published_at TEXT
);

CREATE TABLE IF NOT EXISTS article_translations (
  article_id TEXT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  lang       TEXT NOT NULL CHECK (lang IN ('fr','ar','en')),
  body       TEXT NOT NULL,
  PRIMARY KEY (article_id, lang)
);

CREATE TABLE IF NOT EXISTS reservations (
  id              TEXT PRIMARY KEY,
  code            TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  payload_hash    TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  consent_at      TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('new','contacted','closed')),
  name            TEXT NOT NULL,
  email           TEXT NOT NULL,
  phone           TEXT NOT NULL,
  domain          TEXT NOT NULL,
  urgency         TEXT NOT NULL,
  message         TEXT NOT NULL,
  lang            TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS reservations_created ON reservations(created_at DESC);
CREATE INDEX IF NOT EXISTS reservations_status  ON reservations(status);
CREATE UNIQUE INDEX IF NOT EXISTS reservations_code ON reservations(code);

CREATE TABLE IF NOT EXISTS site_images (
  key        TEXT PRIMARY KEY,
  url        TEXT NOT NULL,
  alt        TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_limits (
  key      TEXT PRIMARY KEY,
  hits     INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS article_visitors (
  article_id    TEXT NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  visitor_hash  TEXT NOT NULL,
  last_seen     INTEGER NOT NULL,
  PRIMARY KEY (article_id, visitor_hash)
);
CREATE INDEX IF NOT EXISTS article_visitors_last_seen ON article_visitors(last_seen);
