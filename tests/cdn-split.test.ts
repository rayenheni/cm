import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import type { DatabaseSync } from 'node:sqlite';
import { createApp } from '../server/app.js';
import { openDatabase } from '../server/db.js';
import { hashPassword } from '../server/password.js';

/**
 * Split deployment: the SPA is served by a CDN (Cloudflare Pages) on one origin,
 * the Express API on kapi.example.tn. Cookies are cross-site, so every API call is
 * credentialed and the API must answer CORS precisely — no wildcard on writes.
 */
const site = 'https://cmcbavocat.tn';
const api = 'https://api.cmcbavocat.tn';
const config = {
  port: 5173, production: false, databasePath: ':memory:', trustProxy: 0,
  appOrigin: site, apiOrigins: [site], serveStatic: false, allowPreviewBearer: false,
  sessionCookie: { secure: true, sameSite: 'none' as const, partitioned: true },
};
const password = 'Split-admin-password-2026!';
let db: DatabaseSync;
let app: ReturnType<typeof createApp>;

before(async () => {
  db = openDatabase(':memory:');
  db.prepare('INSERT INTO admins (email,password_hash,created_at) VALUES (?,?,?)')
    .run('admin@example.com', await hashPassword(password), new Date().toISOString());
  app = createApp({ config, db, disableRateLimits: true });
});
after(() => db.close());

test('preflight from the site origin authorises a credentialed POST', async () => {
  const res = await request(app).options('/api/reservations')
    .set('Origin', site)
    .set('Access-Control-Request-Method', 'POST')
    .set('Access-Control-Request-Headers', 'content-type,idempotency-key');
  assert.equal(res.status, 204);
  assert.equal(res.headers['access-control-allow-origin'], site);
  assert.equal(res.headers['access-control-allow-credentials'], 'true');
  assert.match(res.headers['access-control-allow-headers'], /idempotency-key/);
});

test('preflight from an unknown origin is not granted access', async () => {
  const res = await request(app).options('/api/reservations')
    .set('Origin', 'https://evil.example').set('Access-Control-Request-Method', 'POST');
  assert.equal(res.status, 204);
  assert.equal(res.headers['access-control-allow-origin'], undefined);
});

test('public reads are readable from the CDN origin', async () => {
  const res = await request(app).get('/api/articles?lang=fr').set('Origin', site);
  assert.equal(res.status, 200);
  assert.equal(res.headers['access-control-allow-origin'], site);
  assert.equal(res.headers['cache-control'], 'no-store');
});

test('a write from the site origin is accepted and sets a cross-site cookie', async () => {
  const res = await request(app).post('/api/auth/login').set('Origin', site)
    .send({ email: 'admin@example.com', password });
  assert.equal(res.status, 200);
  const cookie = res.headers['set-cookie'][0];
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=None/i);
  assert.match(cookie, /Secure/i);
  // Then a state-changing call using the returned CSRF token.
  const token = cookie.split(';')[0];
  const write = await request(app).post('/api/auth/logout').set('Origin', site)
    .set('Cookie', token).set('X-CSRF-Token', res.body.csrfToken).send({});
  assert.equal(write.status, 200);
  assert.equal(write.headers['access-control-allow-origin'], site);
});

test('a write from another origin is still rejected', async () => {
  const res = await request(app).post('/api/auth/login').set('Origin', 'https://evil.example')
    .send({ email: 'admin@example.com', password });
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'ORIGIN_REJECTED');
});

test('uploaded media is readable cross-origin', async () => {
  const res = await request(app).get('/media/0123456789abcdef0123456789abcdef.png').set('Origin', api);
  assert.equal(res.headers['access-control-allow-origin'], '*');
  assert.equal(res.headers['cross-origin-resource-policy'], 'cross-origin');
});
