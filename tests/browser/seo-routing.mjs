/**
 * Vérifie le routage et le SEO dans un vrai navigateur.
 *
 *   npx serve dist -l 8080 &
 *   BASE=http://localhost:8080 node tests/browser/seo-routing.mjs
 */
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const base = process.env.BASE ?? 'http://localhost:8080';
const navigateur = await chromium.launch();
const page = await navigateur.newPage();
const erreurs = [];
page.on('pageerror', (erreur) => erreurs.push(erreur.message));

const contenu = async (selecteur = 'main h1') =>
  (await page.locator(selecteur).first().textContent({ timeout: 5000 }))?.trim();

/* 1. L'accueil s'affiche et React a remplacé le contenu de secours. */
await page.goto(base + '/', { waitUntil: 'networkidle' });
assert.ok(await contenu(), 'aucun titre sur la page d’accueil');
assert.equal(await page.locator('main[data-seo]').count(), 0, 'le contenu de secours n’a pas été remplacé');
console.log('  ✓ accueil rendu par React');

/* 2. Les balises SEO sont posées par useSeo. */
assert.equal(await page.title(), 'Avocat à Msaken, Sousse — Maître Chaima Bhiri');
const canonique = await page.locator('link[rel="canonical"]').getAttribute('href');
assert.equal(canonique, 'https://cmcbavocat.tn/');
assert.equal(await page.locator('link[hreflang="ar"]').getAttribute('href'), 'https://cmcbavocat.tn/?lang=ar');
assert.ok(await page.locator('script#seo-jsonld').count(), 'JSON-LD absent');
console.log('  ✓ canonical, hreflang et JSON-LD');

/* 3. Navigation interne : URL réelle, pas de rechargement, titre mis à jour. */
await page.locator('a[href="/expertises"]').first().click();
await page.waitForURL('**/expertises');
assert.equal(new URL(page.url()).pathname, '/expertises');
assert.match(await page.title(), /Domaines d'expertise/);
console.log('  ✓ navigation interne vers /expertises');

/* 4. Un article : titre, description et données structurées Article. */
await page.goto(base + '/articles/divorce-consentement-mutuel', { waitUntil: 'networkidle' });
assert.match(await page.title(), /Divorce par consentement mutuel/);
assert.equal(
  await page.locator('link[rel="canonical"]').getAttribute('href'),
  'https://cmcbavocat.tn/articles/divorce-consentement-mutuel'
);
const jsonld = await page.locator('script#seo-jsonld').textContent();
assert.match(jsonld, /"@type":"Article"/, 'JSON-LD Article absent');
console.log('  ✓ fiche article indexable');

/* 5. Un ancien lien en ancre est converti sans rechargement. */
await page.goto(base + '/#/articles', { waitUntil: 'networkidle' });
assert.equal(new URL(page.url()).pathname, '/articles', 'ancien lien #/ non converti');
assert.equal(new URL(page.url()).hash, '');
console.log('  ✓ ancien lien #/articles → /articles');

/* 6. La langue dans l'URL pilote la page. */
await page.goto(base + '/faq?lang=ar', { waitUntil: 'networkidle' });
assert.equal(await page.locator('html').getAttribute('lang'), 'ar');
assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
console.log('  ✓ ?lang=ar applique l’arabe et le sens RTL');

/* 7. Les pages utilitaires restent hors index. */
await page.goto(base + '/suivi', { waitUntil: 'networkidle' });
assert.match(await page.locator('meta[name="robots"]').getAttribute('content'), /noindex/);
console.log('  ✓ /suivi en noindex');

assert.deepEqual(erreurs, [], `erreurs JavaScript : ${erreurs.join(' | ')}`);
await navigateur.close();
console.log('\nTous les contrôles navigateur passent.');
