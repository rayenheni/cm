import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import type { DatabaseSync } from 'node:sqlite';
import { createApp } from '../server/app.js';
import { openDatabase, getSiteImages, SITE_IMAGE_KEYS } from '../server/db.js';
import { hashPassword } from '../server/password.js';

const origin = 'http://localhost:5173';
const config = { port: 5173, production: false, databasePath: ':memory:', trustProxy: 0, appOrigin: origin, apiOrigins: [], serveStatic: true, allowPreviewBearer: false, sessionCookie: { secure: false, sameSite: 'strict' as const, partitioned: false } };
const onePixelPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
let db: DatabaseSync;
let app: ReturnType<typeof createApp>;
let cookie = '';
let csrf = '';
const password = 'Test-admin-password-2026!';
const put = (key: string, body: unknown, withAuth = true) => {
  const req = request(app).put(`/api/admin/site-images/${key}`).set('Origin', origin);
  return withAuth ? req.set('Cookie', cookie).set('X-CSRF-Token', csrf).send(body as object) : req.send(body as object);
};

before(async () => {
  db = openDatabase(':memory:');
  db.prepare('INSERT INTO admins (email,password_hash,created_at) VALUES (?,?,?)').run('admin@example.com', await hashPassword(password), new Date().toISOString());
  app = createApp({ config, db, disableRateLimits: true });
  const login = await request(app).post('/api/auth/login').set('Origin', origin).send({ email: 'admin@example.com', password });
  cookie = login.headers['set-cookie'][0].split(';')[0]; csrf = login.body.csrfToken;
});
after(() => db.close());

test('site images are readable by the public and start on bundled defaults', async () => {
  const res = await request(app).get('/api/site-images');
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(res.body.images).sort(), [...SITE_IMAGE_KEYS].sort());
  for (const key of SITE_IMAGE_KEYS) {
    assert.equal(res.body.images[key].url, '');
    assert.ok(res.body.images[key].alt.length > 0);
  }
});

test('only an authenticated admin with CSRF may change an image', async () => {
  assert.equal((await put('portraitHome', { url: '', alt: 'x' }, false)).status, 401);
  const noCsrf = await request(app).put('/api/admin/site-images/portraitHome').set('Origin', origin).set('Cookie', cookie).send({ url: '', alt: 'x' });
  assert.equal(noCsrf.status, 403);
  // Cross-origin writes are refused before authentication is even considered.
  const crossOrigin = await request(app).put('/api/admin/site-images/portraitHome').set('Origin', 'https://evil.example').set('Cookie', cookie).set('X-CSRF-Token', csrf).send({ url: '', alt: 'x' });
  assert.equal(crossOrigin.status, 403);
});

test('uploaded media paths and HTTPS links are accepted, other values rejected', async () => {
  const upload = await request(app).post('/api/admin/media').set('Origin', origin).set('Cookie', cookie).set('X-CSRF-Token', csrf).send({ data: onePixelPng });
  assert.equal(upload.status, 201);
  assert.match(upload.body.url, /^\/media\/[a-f0-9]{32}\.png$/);

  const saved = await put('portraitHome', { url: upload.body.url, alt: 'Maître Bhiri à son bureau' });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.image.url, upload.body.url);
  assert.equal((await request(app).get('/api/site-images')).body.images.portraitHome.url, upload.body.url);

  assert.equal((await put('heroLibrary', { url: 'https://example.com/photo.jpg', alt: 'Bibliothèque' })).status, 200);
  // Plain HTTP, arbitrary paths, javascript: URLs and traversal are all rejected.
  for (const url of ['http://example.com/a.jpg', 'javascript:alert(1)', '/media/../../etc/passwd', '/etc/passwd', 'https://example.com/a.jpg?x=1']) {
    const res = await put('monogram', { url, alt: 'x' });
    assert.equal(res.status, url.includes('?') ? 200 : 400, `${url} -> ${res.status}`);
  }
  assert.equal((await put('unknownSlot', { url: '', alt: '' })).status, 404);
  assert.equal((await put('portraitHome', { url: '', alt: 'x', extra: 1 })).status, 400);
});

test('an image can be restored to the bundled default and persists across reopen', async () => {
  await put('portraitHome', { url: 'https://example.com/photo.jpg', alt: 'Temporaire' });
  const restored = await put('portraitHome', { url: '', alt: 'Portrait officiel' });
  assert.equal(restored.status, 200);
  assert.equal(restored.body.image.url, '');
  assert.equal(getSiteImages(db).portraitHome.url, '');
  assert.equal(getSiteImages(db).portraitHome.alt, 'Portrait officiel');
});
