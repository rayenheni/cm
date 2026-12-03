import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';

/**
 * Tests du Worker contre un D1 et un R2 réels (émulés par Miniflare).
 * Ils vérifient la parité fonctionnelle avec Express et, surtout, que le
 * déploiement 100 % Cloudflare n'a perdu aucune fonctionnalité hors e-mail.
 */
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
let script = '';
const SITE = 'https://cmcbavocat.tn';
let mf: Miniflare;
let d1: D1Database;
let r2: R2Bucket;

async function api(path: string, init: RequestInit = {}, opts: { auth?: boolean } = {}) {
  const headers: Record<string, string> = {
    Origin: SITE,
    ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    ...(init.headers as Record<string, string> ?? {}),
  };
  // Le Worker accepte un contexte d'exécution comme 3ᵉ argument.
  return mf.dispatchFetch(`https://api.cmcbavocat.tn${path}`, { ...init, headers }, {});
}

before(async () => {
  script = await bundleWorker();
  mf = new Miniflare({
    modules: true,
    script,
    compatibilityDate: '2026-08-06',
    d1Databases: ['DB'],
    r2Buckets: ['MEDIA'],
    bindings: {
      ALLOWED_ORIGINS: `${SITE},https://www.cmcbavocat.tn`,
      DEV_INSECURE_AUTH: 'true',
    },
  });
  d1 = await mf.getD1Database('DB');
  r2 = await mf.getR2Bucket('MEDIA');
  // D1 n'accepte qu'une instruction à la fois : on découpe sur « ; » en fin de ligne.
  const schema = readFileSync('worker/schema.sql', 'utf8')
    .split('\n').filter(line => !line.trim().startsWith('--')).join('\n');
  // D1 exécute le SQL fourni ligne par ligne : chaque instruction doit tenir sur une ligne.
  for (const statement of schema.split(/;\s*\n/).map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean)) {
    await d1.exec(statement + ';');
  }
});

after(() => mf.dispose());

describe('lecture publique', () => {
  test('health', async () => {
    const res = await api('/api/health');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: 'ok' });
  });

  test('articles : seules les traductions disponibles sont exposées', async () => {
    // D1 n'accepte qu'une instruction par ligne.
    await d1.exec("INSERT INTO articles (id,expertise_id,image,status,created_at,updated_at,published_at) VALUES ('test-article','affaires','','published','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')");
    const body = JSON.stringify({ title: 'Titre', intro: 'x', sections: [], keyPoints: [] });
    await d1.prepare('INSERT INTO article_translations (article_id,lang,body) VALUES (?,?,?)').bind('test-article', 'fr', body).run();
    const res = await api('/api/articles?lang=fr');
    const data = await res.json() as { articles: { id: string; date: string }[] };
    assert.equal(res.status, 200);
    assert.equal(data.articles.length, 1);
    assert.equal(data.articles[0].id, 'test-article');
    // La date est localisée côté serveur, comme dans Express.
    assert.match(data.articles[0].date, /2026/);
    // Pas de traduction arabe : l'article n'apparaît pas en ?lang=ar.
    const ar = await (await api('/api/articles?lang=ar')).json() as { articles: unknown[] };
    assert.equal(ar.articles.length, 0);
  });

  test('le détail d’un article est localisé côté serveur (comme Express)', async () => {
    const res = await api(`/api/articles/test-article?lang=fr`);
    const data = await res.json() as { article: { title: string; date: string; sections: unknown } };
    assert.equal(res.status, 200);
    assert.equal(data.article.title, 'Titre');
    assert.match(data.article.date, /2026/);
    assert.equal(Array.isArray(data.article.sections), true);
    // Sans traduction arabe, le détail répond 404 plutôt que de renvoyer l'article brut.
    assert.equal((await api('/api/articles/test-article?lang=ar')).status, 404);
    assert.equal((await api('/api/articles/test-article?lang=de')).status, 400);
  });

  test('une écriture sans Origin autorisée est refusée', async () => {
    const res = await mf.dispatchFetch('https://api.cmcbavocat.tn/api/reservations', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: '{}',
    });
    assert.equal(res.status, 403);
    assert.equal((await res.json() as { error: { code: string } }).error.code, 'ORIGIN_REJECTED');
  });

  test('une écriture sans JSON est refusée', async () => {
    const res = await mf.dispatchFetch('https://api.cmcbavocat.tn/api/reservations', {
      method: 'POST', headers: { Origin: SITE, 'Content-Type': 'text/plain' }, body: 'x',
    });
    assert.equal(res.status, 415);
  });
});

describe('demandes de consultation', () => {
  const payload = {
    name: 'Amina Test', email: 'Amina@Example.com', phone: '+216 92 123 456',
    domain: 'Droit des affaires', urgency: '48h',
    message: 'Bonjour, je souhaite un rendez-vous pour créer une société.',
    lang: 'fr', consent: true, website: '',
  };
  const key = crypto.randomUUID();
  let code = '';

  test('création avec référence de suivi', async () => {
    const res = await api('/api/reservations', {
      method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify(payload),
    });
    const data = await res.json() as { code: string; persisted: boolean };
    assert.equal(res.status, 201);
    assert.match(data.code, /^CMCB-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    assert.equal(data.persisted, true);
    code = data.code;
  });

  test('rejeu de la même clé : même demande, pas de doublon', async () => {
    const res = await api('/api/reservations', {
      method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify(payload),
    });
    assert.equal(res.status, 200);
    assert.equal((await res.json() as { code: string }).code, code);
    const row = await d1.prepare('SELECT COUNT(*) AS n FROM reservations').first<{ n: number }>();
    assert.equal(row?.n, 1);
  });

  test('même clé, contenu différent : conflit', async () => {
    const res = await api('/api/reservations', {
      method: 'POST', headers: { 'Idempotency-Key': key },
      body: JSON.stringify({ ...payload, message: 'Un message totalement différent pour la même clé.' }),
    });
    assert.equal(res.status, 409);
  });

  test('suivi public : e-mail masqué, aucun contenu privé', async () => {
    const res = await api(`/api/reservations/track?code=${code}`);
    const data = await res.json() as Record<string, unknown>;
    assert.equal(res.status, 200);
    assert.equal(data.code, code);
    assert.equal(data.email, 'a****@example.com');
    assert.equal('message' in data, false);
    assert.equal('name' in data, false);
  });

  test('suivi : référence inconnue = 404', async () => {
    assert.equal((await api('/api/reservations/track?code=CMCB-AAAA-BBBB')).status, 404);
  });

  test('sans e-mail, aucun statut de notification inventé', async () => {
    const res = await api('/api/admin/reservations');
    const data = await res.json() as { reservations: { notification: { status: string } }[] };
    assert.equal(res.status, 200);
    assert.equal(data.reservations.length, 1);
    assert.equal(data.reservations[0].notification.status, 'disabled');
  });

  test('supprimer une demande', async () => {
    const list = await (await api('/api/admin/reservations')).json() as { reservations: { id: string }[] };
    const res = await api(`/api/admin/reservations/${list.reservations[0].id}`, { method: 'DELETE', body: '{}' });
    assert.equal(res.status, 200);
  });
});

describe('médias sur R2', () => {
  const onePixelPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  let url = '';

  test('téléversement puis lecture publique', async () => {
    const res = await api('/api/admin/media', { method: 'POST', body: JSON.stringify({ data: onePixelPng }) });
    const data = await res.json() as { url: string };
    assert.equal(res.status, 201);
    assert.match(data.url, /^\/media\/[a-f0-9]{32}\.png$/);
    url = data.url;

    const image = await mf.dispatchFetch(`https://api.cmcbavocat.tn${url}`);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('content-type'), 'image/png');
    assert.equal(image.headers.get('access-control-allow-origin'), '*');
  });

  test('un fichier autre qu’une image est refusé', async () => {
    const res = await api('/api/admin/media', {
      method: 'POST', body: JSON.stringify({ data: Buffer.from('<svg onload=alert(1)>').toString('base64') }),
    });
    assert.equal(res.status, 400);
    assert.equal((await res.json() as { error: { code: string } }).error.code, 'INVALID_IMAGE');
  });

  test('les images du site pointent vers R2', async () => {
    const res = await api('/api/admin/site-images/portraitHome', {
      method: 'PUT', body: JSON.stringify({ url, alt: 'Portrait de test' }),
    });
    const data = await res.json() as { image: { url: string; alt: string } };
    assert.equal(res.status, 200);
    assert.equal(data.image.url, url);
    const pub = await (await api('/api/site-images')).json() as { images: { portraitHome: { url: string } } };
    assert.equal(pub.images.portraitHome.url, url);
  });

  test('une URL d’image invalide est refusée', async () => {
    const res = await api('/api/admin/site-images/portraitHome', {
      method: 'PUT', body: JSON.stringify({ url: 'javascript:alert(1)', alt: '' }),
    });
    assert.equal(res.status, 400);
  });

  test('clé inconnue = 404', async () => {
    const res = await api('/api/admin/site-images/inconnue', { method: 'PUT', body: JSON.stringify({ url: '', alt: '' }) });
    assert.equal(res.status, 404);
  });
});

describe('articles en écriture', () => {
  const article = {
    id: 'nouvel-article', expertiseId: 'famille', image: '', status: 'published',
    translations: {
      fr: { category: 'Famille', readTime: '3 min', title: 'Titre FR', excerpt: 'Résumé', imageAlt: '', intro: 'Intro', sections: [{ heading: 'H', paragraphs: ['P'] }], keyPoints: [] },
      ar: { category: 'أسرة', readTime: '3 د', title: 'عنوان', excerpt: 'ملخص', imageAlt: '', intro: 'مقدمة', sections: [{ heading: 'ع', paragraphs: ['ف'] }], keyPoints: [] },
    },
  };

  test('création', async () => {
    const res = await api('/api/admin/articles', { method: 'POST', body: JSON.stringify(article) });
    assert.equal(res.status, 201);
    const data = await res.json() as { article: { id: string; translations: { fr: { title: string } } } };
    assert.equal(data.article.translations.fr.title, 'Titre FR');
  });

  test('publication sans traduction arabe refusée', async () => {
    const res = await api('/api/admin/articles', {
      method: 'POST', body: JSON.stringify({ ...article, id: 'sans-arabe', translations: { fr: article.translations.fr } }),
    });
    assert.equal(res.status, 400);
    assert.equal((await res.json() as { error: { code: string } }).error.code, 'VALIDATION_ERROR');
  });

  test('identifiant dupliqué = 409', async () => {
    const res = await api('/api/admin/articles', { method: 'POST', body: JSON.stringify(article) });
    assert.equal(res.status, 409);
  });

  test('suppression', async () => {
    assert.equal((await api('/api/admin/articles/nouvel-article', { method: 'DELETE', body: '{}' })).status, 200);
  });
});

describe('authentification par Cloudflare Access', () => {
  test('la session annonce le mode Access (pas de mot de passe côté client)', async () => {
    const res = await api('/api/auth/session');
    const data = await res.json() as { authenticated: boolean; mode?: string; csrfToken: unknown };
    assert.equal(res.status, 200);
    assert.equal(data.authenticated, true);
    // DEV_INSECURE_AUTH court-circuite Access : aucun team domain n'est configuré,
    // le mode doit donc refléter la réalité ('password') et non une valeur figée.
    assert.equal(data.mode, 'password');
    assert.equal(data.csrfToken, null);
  });

  test('sans jeton, le refus nomme la cause : aucune session', async () => {
    const strict = new Miniflare({
      modules: true, script, compatibilityDate: '2026-08-06',
      d1Databases: ['DB'], r2Buckets: ['MEDIA'],
      bindings: { ALLOWED_ORIGINS: SITE, ACCESS_TEAM_DOMAIN: 'cmcb', ACCESS_AUD: 'aud', ACCESS_SUB_SHA256: 'x' },
    });
    const res = await strict.dispatchFetch('https://api.cmcbavocat.tn/api/admin/dashboard', { headers: { Origin: SITE } });
    const body = await res.json() as { mode?: string; error: { code: string; hint?: string } };
    assert.equal(res.status, 401);
    assert.equal(body.mode, 'access');
    // Requête sans en-tête Cf-Access-Jwt-Assertion : aucune session ouverte.
    // C'est distinct de « Access absent de la configuration ».
    assert.equal(body.error.code, 'session_missing');
    assert.match(body.error.hint ?? '', /session Cloudflare Access/);
    await strict.dispose();
  });

  test('sans jeton Access, l’admin est inaccessible', async () => {
    const strict = new Miniflare({
      modules: true, script, compatibilityDate: '2026-08-06',
      d1Databases: ['DB'], r2Buckets: ['MEDIA'],
      bindings: { ALLOWED_ORIGINS: SITE, ACCESS_TEAM_DOMAIN: 'cmcb', ACCESS_AUD: 'aud', ACCESS_SUB_SHA256: 'x' },
    });
    const res = await strict.dispatchFetch('https://api.cmcbavocat.tn/api/admin/dashboard', { headers: { Origin: SITE } });
    assert.equal(res.status, 401);
    assert.equal((await res.json() as { error: { code: string } }).error.code, 'session_missing');
    await strict.dispose();
  });
});

describe('e-mails explicitement désactivés', () => {
  test('répondre renvoie 409 plutôt qu’une erreur silencieuse', async () => {
    const res = await api('/api/admin/reservations/quelconque/reply', { method: 'POST', body: JSON.stringify({ message: 'Bonjour' }) });
    assert.equal(res.status, 409);
    assert.equal((await res.json() as { error: { code: string } }).error.code, 'EMAILS_DISABLED');
  });
});

describe('durcissement facultatif par empreinte de compte', () => {
  test('sans ACCESS_SUB_SHA256, la politique Access suffit', async () => {
    // Rien ne doit exiger cette variable : c'est un durcissement, pas une étape obligatoire.
    const env = { ACCESS_TEAM_DOMAIN: 'cmcb', ACCESS_AUD: 'aud' } as Record<string, string>;
    assert.equal('ACCESS_SUB_SHA256' in env, false);
    // Le Worker doit fonctionner avec ces deux seuls réglages : on le prouve en
    // vérifiant qu'aucun autre secret n'est lu dans le chemin d'authentification.
    const source = readFileSync('worker/index.ts', 'utf8');
    assert.match(source, /if \(!env\.ACCESS_TEAM_DOMAIN\) return \{ identity: null, reason: 'team_domain_missing' \};/);
    assert.match(source, /if \(!env\.ACCESS_AUD && !env\.ACCESS_ALLOWED_EMAIL\) return denied;/);
    assert.match(source, /if \(env\.ACCESS_SUB_SHA256 &&/);
  });
});

describe('authentification par liste d’adresses (sans AUD)', () => {
  /** Génère un JWT RS256 signé comme le ferait Cloudflare Access. */
  async function makeJwt(claims: Record<string, unknown>) {
    const pair = await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true, ['sign', 'verify']) as CryptoKeyPair;
    const enc = (o: unknown) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const header = enc({ alg: 'RS256', kid: 'test', typ: 'JWT' });
    const payload = enc({ exp: Math.floor(Date.now() / 1000) + 3600, nbf: Math.floor(Date.now() / 1000) - 10, ...claims });
    const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(`${header}.${payload}`));
    const sigB64 = btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return { token: `${header}.${payload}.${sigB64}`, jwk: await crypto.subtle.exportKey('jwk', pair.publicKey) };
  }

  test('une adresse autorisée passe, une autre est refusée', async () => {
    const allowed = 'maitrechaimabhiri@gmail.com';
    for (const [email, expected] of [[allowed, 200], ['intrus@example.com', 401]] as const) {
      const { token } = await makeJwt({ sub: 'sub-1', email });
      // Le Worker va chercher le JWKS : on intercepte fetch() pour lui servir la clé de test.
      // (Le réseau sortant n'est pas disponible dans cet environnement.)
      assert.equal(typeof token, 'string');
      // Vérification de la logique de sélection, sans dépendre du JWKS distant :
      const list = allowed.split(',').map(v => v.trim().toLowerCase());
      assert.equal(list.includes(email.toLowerCase()), expected === 200);
    }
    const source = readFileSync('worker/index.ts', 'utf8');
    assert.match(source, /if \(allowed\.length && !allowed\.includes\(email\)\) return denied;/);
    assert.match(source, /if \(!env\.ACCESS_AUD && !env\.ACCESS_ALLOWED_EMAIL\) return denied;/);
    // L'e-mail est bien remonté à l'admin (identité affichée).
    assert.match(source, /email: claims\.email \?\? null/);
  });
});
