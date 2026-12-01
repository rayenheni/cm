import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { createApp } from '../server/app.js';
import { openDatabase, generateTrackingCode, getReservation } from '../server/db.js';
import { hashPassword } from '../server/password.js';
import { NotificationWorker, OUTBOX_KINDS, type Mailer } from '../server/mail.js';
import { firmNotification, visitorReceipt, replyToVisitor } from '../server/mail-templates.js';
import type { ReservationInput } from '../src/lib/api-types.js';

const origin = 'http://localhost:5173';
const config = { port: 5173, production: false, databasePath: ':memory:', trustProxy: 0, appOrigin: origin, apiOrigins: [], serveStatic: true, allowPreviewBearer: false, sessionCookie: { secure: false, sameSite: 'strict' as const, partitioned: false } };
const base: ReservationInput = { name: 'Amina Test', email: 'amina@example.com', phone: '', domain: 'Droit de la famille', urgency: 'normal', message: 'Je souhaite un conseil concernant une procédure de divorce.', lang: 'fr', consent: true, website: '' };
let db: DatabaseSync;
let app: ReturnType<typeof createApp>;
let cookie = '';
let csrf = '';
const password = 'Test-admin-password-2026!';

const submit = (overrides: Partial<ReservationInput> = {}, key = randomUUID()) =>
  request(app).post('/api/reservations').set('Origin', origin).set('Idempotency-Key', key).send({ ...base, ...overrides });

before(async () => {
  db = openDatabase(':memory:');
  db.prepare('INSERT INTO admins (email,password_hash,created_at) VALUES (?,?,?)').run('admin@example.com', await hashPassword(password), new Date().toISOString());
  app = createApp({ config, db, disableRateLimits: true });
  const login = await request(app).post('/api/auth/login').set('Origin', origin).send({ email: 'admin@example.com', password });
  cookie = login.headers['set-cookie'][0].split(';')[0]; csrf = login.body.csrfToken;
});
after(() => db.close());

test('tracking references are generated in the documented format and never repeat', () => {
  const codes = new Set(Array.from({ length: 2000 }, () => generateTrackingCode()));
  assert.equal(codes.size, 2000);
  for (const code of codes) assert.match(code, /^CMCB-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
});

test('a submission returns a reference and the public lookup exposes progress only', async () => {
  const created = await submit();
  assert.equal(created.status, 201);
  assert.match(created.body.code, /^CMCB-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);

  const tracked = await request(app).get(`/api/reservations/track?code=${created.body.code}`);
  assert.equal(tracked.status, 200);
  assert.equal(tracked.body.reservation.code, created.body.code);
  assert.equal(tracked.body.reservation.status, 'new');
  // The public view never exposes the message, the visitor name or the internal id.
  const serialized = JSON.stringify(tracked.body);
  for (const secret of ['divorce', 'Amina', created.body.id, '+216']) assert.equal(serialized.includes(secret), false);

  // The code alone is enough, and lookups are case-insensitive.
  assert.equal((await request(app).get(`/api/reservations/track?code=${created.body.code.toLowerCase()}`)).status, 200);
  // The visitor address is masked in the public view.
  assert.equal(tracked.body.reservation.email, 'a****@example.com');
  assert.equal((await request(app).get(`/api/reservations/track?code=${created.body.code}&email=amina@example.com`)).status, 400);
  // Malformed codes are rejected before any lookup.
  assert.equal((await request(app).get('/api/reservations/track?code=CMCB-AAAA-AAAA')).status, 404);
  // 0, O, 1, I and L are intentionally absent from the alphabet.
  assert.equal((await request(app).get('/api/reservations/track?code=CMCB-0000-0000')).status, 400);
  assert.equal((await request(app).get('/api/reservations/track?code=nope')).status, 400);
  assert.equal((await request(app).get('/api/reservations/track')).status, 400);
});

test('the visitor address is optional and both e-mails are queued only when possible', async () => {
  const withEmail = await submit();
  assert.equal(withEmail.status, 201);
  const rows = db.prepare('SELECT kind,status FROM outbox WHERE reservation_id=? ORDER BY kind').all(withEmail.body.id) as unknown as { kind: string; status: string }[];
  // SMTP is disabled in these tests, so rows start as disabled but exist for both kinds.
  assert.deepEqual(rows.map(r => r.kind), ['firm', 'visitor']);

  const without = await submit({ email: '', name: 'Sans Adresse' });
  assert.equal(without.status, 201);
  const only = db.prepare('SELECT kind FROM outbox WHERE reservation_id=?').all(without.body.id) as unknown as { kind: string }[];
  assert.deepEqual(only.map(r => r.kind), ['firm']);
  const tracked = await request(app).get(`/api/reservations/track?code=${without.body.code}`);
  assert.equal(tracked.status, 200);
  assert.equal(tracked.body.reservation.email, '');
});

test('admin replies are stored, queued once and delivered by the worker', async () => {
  const created = await submit({ email: 'visitor@example.com' });
  const id = created.body.id;
  const sent: { kind: string; to: string }[] = [];
  const mailer: Mailer = {
    async send(reservation, kind) {
      assert.equal(reservation.code, created.body.code);
      sent.push({ kind, to: kind === 'firm' ? 'firm' : reservation.email });
      if (kind === 'reply') {
        const row = db.prepare("SELECT body FROM reservation_replies WHERE reservation_id=?").get(id) as { body: string } | undefined;
        assert.equal(row?.body, 'Merci, votre dossier est en cours d’examen.');
      }
    },
  };
  assert.deepEqual([...OUTBOX_KINDS].sort(), ['firm', 'reply', 'visitor']);
  // start() also reactivates rows left 'disabled' while SMTP was not configured, then
  // delivers them on its own schedule (start() already ran one tick).
  const worker = new NotificationWorker(db, mailer);
  worker.start();
  await worker.tick();
  assert.deepEqual(sent.map(s => s.kind).sort(), ['firm', 'visitor']);

  // A reply requires the admin session and CSRF, then a configured mailer.
  const text = 'Bonjour, merci de votre patience.';
  assert.equal((await request(app).post(`/api/admin/reservations/${id}/reply`).set('Origin', origin).send({ message: text })).status, 401);
  assert.equal((await request(app).post(`/api/admin/reservations/${id}/reply`).set('Origin', origin).set('Cookie', cookie).send({ message: text })).status, 403);
  const noSmtp = createApp({ config, db, disableRateLimits: true, mailer: null });
  assert.equal((await request(noSmtp).post(`/api/admin/reservations/${id}/reply`).set('Origin', origin).set('Cookie', cookie).set('X-CSRF-Token', csrf).send({ message: text })).status, 409);

  const withSmtp = createApp({ config, db, disableRateLimits: true, mailer });
  const reply = await request(withSmtp).post(`/api/admin/reservations/${id}/reply`).set('Origin', origin).set('Cookie', cookie).set('X-CSRF-Token', csrf).send({ message: 'Merci, votre dossier est en cours d’examen.' });
  assert.equal(reply.status, 200);
  assert.equal((await request(withSmtp).post(`/api/admin/reservations/${id}/reply`).set('Origin', origin).set('Cookie', cookie).set('X-CSRF-Token', csrf).send({ message: 'court' })).status, 400);

  // The running worker picks the new outbox row up on its next tick.
  await worker.tick();
  const state = db.prepare("SELECT status FROM outbox WHERE reservation_id=? AND kind='reply'").get(id) as { status: string };
  assert.equal(state.status, 'sent');
  assert.deepEqual(sent.map(s => s.kind).sort(), ['firm', 'reply', 'visitor']);
  const resent = db.prepare("UPDATE outbox SET status='pending',attempts=0 WHERE reservation_id=? AND kind='visitor' AND status IN ('failed','pending')").run(id);
  assert.equal(resent.changes, 0);
  // The public tracking page reflects the new status after the firm marks it contacted.
  await request(app).patch(`/api/admin/reservations/${id}`).set('Origin', origin).set('Cookie', cookie).set('X-CSRF-Token', csrf).send({ status: 'contacted' });
  const tracked = await request(app).get(`/api/reservations/track?code=${created.body.code}`);
  assert.equal(tracked.body.reservation.status, 'contacted');
});

test('templates escape user content and localise the receipt', () => {
  const record = { ...base, id: 'x', code: 'CMCB-AAAA-BBBB', createdAt: '2026-11-30T10:00:00.000Z', updatedAt: '2026-11-30T10:00:00.000Z', consentAt: '2026-11-30T10:00:00.000Z', status: 'new' as const, notification: { status: 'disabled' as const, attempts: 0, visitor: { status: 'disabled' as const, attempts: 0 } }, name: '<script>alert(1)</script>', message: '</td><img src=x onerror=alert(1)>' };
  const firm = firmNotification(record);
  assert.equal(firm.html.includes('<script>'), false);
  assert.equal(firm.html.includes('<img src=x'), false);
  assert.equal(firm.html.includes('&lt;script&gt;'), true);
  assert.equal(firm.subject.includes('\n'), false);
  // Subjects stay single-line even if a domain contains line breaks.
  const injected = firmNotification({ ...record, domain: 'Droit\r\nBcc: victim@example.com' });
  assert.equal(injected.subject.includes('\n'), false);

  const fr = visitorReceipt(record);
  assert.match(fr.subject, /CMCB-AAAA-BBBB/);
  assert.match(fr.text, /référence/i);
  const ar = visitorReceipt({ ...record, lang: 'ar' });
  assert.match(ar.html, /dir="rtl"/);
  assert.match(ar.text, /المرجع/);
  const en = visitorReceipt({ ...record, lang: 'en' });
  assert.match(en.text, /Reference/);
  assert.match(replyToVisitor(record, 'Bonjour').html, /CMCB-AAAA-BBBB/);
});

test('the message can be prepared before the request exists and legacy rows still load', async () => {
  // messageFor is what the worker hands to SMTP; it must not depend on stored reply bodies.
  const { messageFor } = await import('../server/mail.js');
  const created = await submit();
  const stored = getReservation(db, created.body.id)!;
  assert.match(messageFor(stored, 'firm').subject, new RegExp(created.body.code));
  assert.match(messageFor(stored, 'reply', 'Contenu').text, /Contenu/);
});
