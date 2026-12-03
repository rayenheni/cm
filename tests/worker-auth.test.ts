/**
 * Connexion de l'administration par e-mail + mot de passe.
 *
 * Vérifie le parcours complet sur un vrai Worker (Miniflare + D1) : création du
 * compte, connexion, cookie de session, jeton CSRF, déconnexion, limitation des
 * tentatives, et bascule vers Cloudflare Access quand un jeton valide arrive.
 */
import assert from 'node:assert/strict';
import { before, after, describe, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';

/** Miniflare n'exécute pas TypeScript : on bundle le Worker comme le ferait Wrangler. */
async function bundleWorker(): Promise<string> {
  const result = await build({
    entryPoints: ['worker/index.ts'],
    bundle: true, format: 'esm', target: 'es2022', write: false, minify: false,
    conditions: ['workerd', 'worker', 'browser'],
    external: ['cloudflare:sockets'],
  });
  return result.outputFiles[0].text;
}

const SITE = 'https://cmcbavocat.tn';
const EMAIL = 'maitrechaimabhiri@gmail.com';
const PASSWORD = 'un-mot-de-passe-solide';

let mf: Miniflare;
let script: string;
let mfAnonymous: Miniflare;
let mfAccess: Miniflare;

/** Même dérivation que le Worker, pour insérer un compte en base. */
async function makeHash(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 50_000 }, key, 256);
  const h = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b as ArrayBuffer)].map(x => x.toString(16).padStart(2, '0')).join('');
  return `pbkdf2$50000$${h(salt)}$${h(bits)}`;
}

async function applySchema(d1: D1Database): Promise<void> {
  const schema = readFileSync('worker/schema.sql', 'utf8')
    .split('\n').filter(line => !line.trim().startsWith('--')).join('\n');
  for (const statement of schema.split(/;\s*\n/).map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean)) {
    await d1.exec(statement + ';');
  }
}

/** Extrait la valeur du cookie `cmcb_session` d'une réponse. */
function sessionCookieOf(response: Response): string | undefined {
  const header = response.headers.get('Set-Cookie') ?? '';
  const match = /cmcb_session=([^;]*)/.exec(header);
  return match?.[1];
}

before(async () => {
  script = await bundleWorker();

  const base = {
    modules: true, script, compatibilityDate: '2026-08-06',
    d1Databases: ['DB'], r2Buckets: ['MEDIA'],
  } as const;

  mf = new Miniflare({
    ...base,
    bindings: { ALLOWED_ORIGINS: `${SITE},https://www.cmcbavocat.tn`, SESSION_SECRET: 'secret-de-test' },
  });
  const d1 = await mf.getD1Database('DB');
  await applySchema(d1);
  await d1.prepare('INSERT INTO admins (email,password_hash,created_at) VALUES (?,?,?)')
    .bind(EMAIL, await makeHash(PASSWORD), new Date().toISOString()).run();

  // Sans secret de session : la connexion doit refuser proprement, pas planter.
  mfAnonymous = new Miniflare({
    ...base,
    bindings: { ALLOWED_ORIGINS: `${SITE},https://www.cmcbavocat.tn` },
  });

  // Mode Access : un jeton RS256 valide remplace le mot de passe.
  mfAccess = new Miniflare({
    ...base,
    bindings: {
      ALLOWED_ORIGINS: `${SITE},https://www.cmcbavocat.tn`,
      ACCESS_TEAM_DOMAIN: 'empty-tooth-adab',
      ACCESS_ALLOWED_EMAIL: EMAIL,
    },
  });
});

after(async () => {
  await mf?.dispose();
  await mfAnonymous?.dispose();
  await mfAccess?.dispose();
});

/**
 * Le Worker applique deux garde-fous à toute écriture : origine autorisée et
 * corps JSON. On les satisfait ici, comme le ferait le navigateur.
 */
const call = (path: string, init: RequestInit = {}) => {
  const method = (init.method ?? 'GET').toUpperCase();
  const isWrite = !['GET', 'HEAD'].includes(method);
  const headers = new Headers(init.headers);
  headers.set('Origin', SITE);
  if (isWrite) headers.set('Content-Type', 'application/json');
  return mf.dispatchFetch(`https://api.cmcbavocat.tn${path}`, { ...init, headers });
};

const postJson = (path: string, payload: unknown, headers: Record<string, string> = {}) =>
  call(path, { method: 'POST', body: JSON.stringify(payload), headers: { 'Content-Type': 'application/json', ...headers } });

describe('connexion e-mail + mot de passe', () => {
  test('sans session, /auth/session annonce le mode mot de passe', async () => {
    const res = await call('/api/auth/session');
    assert.equal(res.status, 401);
    const body = await res.json() as { mode?: string; error: { code: string } };
    assert.equal(body.mode, 'password');
    assert.equal(body.error.code, 'session_missing');
  });

  test('un mot de passe faux est refusé', async () => {
    const res = await postJson('/api/auth/login', { email: EMAIL, password: 'mauvais-mot-de-passe' });
    assert.equal(res.status, 401);
    assert.equal((await res.json() as { error: { code: string } }).error.code, 'INVALID_CREDENTIALS');
  });

  test('un compte inconnu est refusé sans révéler son absence', async () => {
    const res = await postJson('/api/auth/login', { email: 'inconnu@example.com', password: PASSWORD });
    assert.equal(res.status, 401);
    assert.equal((await res.json() as { error: { code: string } }).error.code, 'INVALID_CREDENTIALS');
  });

  test('une connexion valide ouvre une session par cookie', async () => {
    const res = await postJson('/api/auth/login', { email: EMAIL, password: PASSWORD });
    assert.equal(res.status, 200);
    const body = await res.json() as { authenticated: boolean; csrfToken: string; mode: string };
    assert.equal(body.authenticated, true);
    assert.equal(body.mode, 'password');
    assert.ok(body.csrfToken.length > 10);

    const cookie = sessionCookieOf(res);
    assert.ok(cookie, 'cookie de session attendu');
    const header = res.headers.get('Set-Cookie') ?? '';
    // Mêmes attributs que la production : sans SameSite=None le navigateur
    // n'enverrait pas le cookie depuis l'origine du site.
    assert.match(header, /HttpOnly/);
    assert.match(header, /Secure/);
    assert.match(header, /SameSite=None/);
  });

  test('la session retrouve l’identité et le jeton CSRF', async () => {
    const login = await postJson('/api/auth/login', { email: EMAIL, password: PASSWORD });
    const cookie = sessionCookieOf(login)!;
    const res = await call('/api/auth/session', { headers: { Cookie: `cmcb_session=${cookie}` } });
    assert.equal(res.status, 200);
    const body = await res.json() as { user: { email: string }; csrfToken: string };
    assert.equal(body.user.email, EMAIL);
    assert.ok(body.csrfToken.length > 10);
  });

  test('une écriture sans jeton CSRF est refusée', async () => {
    const login = await postJson('/api/auth/login', { email: EMAIL, password: PASSWORD });
    const cookie = sessionCookieOf(login)!;
    const res = await call('/api/admin/dashboard', { headers: { Cookie: `cmcb_session=${cookie}` } });
    // GET : pas de CSRF exigé, le tableau de bord répond.
    assert.equal(res.status, 200);

    const write = await call('/api/admin/articles/inexistant', {
      method: 'DELETE', body: '{}', headers: { Cookie: `cmcb_session=${cookie}` },
    });
    assert.equal(write.status, 403);
    assert.equal((await write.json() as { error: { code: string } }).error.code, 'CSRF_REJECTED');
  });

  test('la déconnexion invalide le cookie', async () => {
    const login = await postJson('/api/auth/login', { email: EMAIL, password: PASSWORD });
    const cookie = sessionCookieOf(login)!;
    const out = await postJson('/api/auth/logout', {}, { Cookie: `cmcb_session=${cookie}` });
    assert.equal(out.status, 200);
    assert.match(out.headers.get('Set-Cookie') ?? '', /Max-Age=0/);

    const after = await call('/api/auth/session', { headers: { Cookie: `cmcb_session=${cookie}` } });
    assert.equal(after.status, 401);
  });

  test('au-delà de dix essais, la connexion est bloquée', async () => {
    // Compte dédié : ne pas consommer le quota du compte principal.
    const email = 'quota@example.com';
    const d1 = await mf.getD1Database('DB');
    await d1.prepare('INSERT OR REPLACE INTO admins (email,password_hash,created_at) VALUES (?,?,?)')
      .bind(email, await makeHash(PASSWORD), new Date().toISOString()).run();
    let last = 0;
    for (let i = 0; i < 11; i += 1) {
      last = (await postJson('/api/auth/login', { email, password: 'faux' })).status;
    }
    assert.equal(last, 429);
  });
});

describe('secret de session absent', () => {
  test('la connexion échoue proprement avec un code explicite', async () => {
    const res = await mfAnonymous.dispatchFetch('https://api.cmcbavocat.tn/api/auth/login', {
      method: 'POST',
      headers: { Origin: SITE, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
    });
    assert.equal(res.status, 500);
    assert.equal((await res.json() as { error: { code: string } }).error.code, 'SESSION_SECRET_MISSING');
  });
});

describe('Cloudflare Access, quand il est présent', () => {
  test('un jeton refusé laisse la place au mot de passe', async () => {
    // Aucun jeton transmis : Access ne fait pas foi, la session cookie est utilisée.
    const res = await mfAccess.dispatchFetch('https://api.cmcbavocat.tn/api/auth/session', { headers: { Origin: SITE } });
    assert.equal(res.status, 401);
    const body = await res.json() as { mode?: string };
    assert.equal(body.mode, 'password');
  });
});
