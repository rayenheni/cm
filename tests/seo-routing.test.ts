import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';

/**
 * Vérifie la conversion des URL du routeur (`src/router.tsx`) sans navigateur.
 *
 * Le module est compilé tel quel par esbuild puis exécuté avec un `window` minimal :
 * les fonctions testées (`normaliserChemin`, `migrerAncienneUrl`, `urlLangue`) sont
 * celles qui décident des URL réellement indexées par Google.
 */
// Dans le dépôt (et non /tmp) : le bundle doit résoudre `react`, installé ici.
const dossier = mkdtempSync(path.join(process.cwd(), '.seo-test-'));
const bundle = path.join(dossier, 'router.mjs');

execFileSync(
  path.join('node_modules', '.bin', process.platform === 'win32' ? 'esbuild.cmd' : 'esbuild'),
  [
    'src/router.tsx',
    '--bundle',
    '--format=esm',
    '--platform=neutral',
    // React n'est pas nécessaire : on ne teste que la logique d'URL.
    '--external:react',
    '--external:react/jsx-runtime',
    `--outfile=${bundle}`,
  ],
  { stdio: 'inherit' },
);

/** `window` minimal : ce que `router.tsx` lit au chargement et à la migration. */
function monterDom(href: string) {
  const url = new URL(href);
  const historique = {
    state: null as unknown,
    replaceState(_state: unknown, _titre: string, cible: string) {
      const suivant = new URL(cible, url.origin);
      url.pathname = suivant.pathname;
      url.search = suivant.search;
      url.hash = suivant.hash;
      const fenetre = (globalThis as unknown as { window: any }).window;
      fenetre.location.pathname = suivant.pathname;
      fenetre.location.search = suivant.search;
      fenetre.location.hash = suivant.hash;
    },
    pushState() {},
  };
  // Le code lit `history` en global (comme dans un navigateur), pas `window.history`.
  (globalThis as unknown as { history: unknown }).history = historique;
  (globalThis as unknown as { window: unknown }).window = {
    location: {
      pathname: url.pathname,
      search: url.search,
      hash: url.hash,
      origin: url.origin,
    },
    history: historique,
    addEventListener() {},
    removeEventListener() {},
  };
  return url;
}

const module = await import(bundle);
// Le bundle compilé ne doit pas rester dans le dépôt.
process.on('exit', () => rmSync(dossier, { recursive: true, force: true }));

test('les anciennes URL en ancre deviennent des chemins réels', () => {
  const url = monterDom('https://cmcbavocat.tn/#/articles/divorce-consentement-mutuel');
  const converti = module.migrerAncienneUrl();
  assert.equal(converti, true);
  assert.equal(url.pathname, '/articles/divorce-consentement-mutuel');
  assert.equal(url.hash, '');
});

test('un ancien lien avec paramètre conserve sa requête', () => {
  const url = monterDom('https://cmcbavocat.tn/#/suivi?ref=CMCB-1234-5678');
  module.migrerAncienneUrl();
  assert.equal(url.pathname, '/suivi');
  assert.equal(url.search, '?ref=CMCB-1234-5678');
});

test('les clés historiques sont redirigées vers leur nouvelle page', () => {
  const url = monterDom('https://cmcbavocat.tn/#/methode');
  module.migrerAncienneUrl();
  assert.equal(url.pathname, '/cabinet');
});

test('une URL déjà propre n’est pas modifiée', () => {
  const url = monterDom('https://cmcbavocat.tn/expertises');
  assert.equal(module.migrerAncienneUrl(), false);
  assert.equal(url.pathname, '/expertises');
});

test('/index.html est ramené à la racine', () => {
  const url = monterDom('https://cmcbavocat.tn/index.html');
  module.migrerAncienneUrl();
  assert.equal(module.lireRouteInterne().path, '/');
});

test('chaque langue a sa propre URL', () => {
  assert.equal(module.urlLangue('/articles/x', 'fr'), '/articles/x');
  assert.equal(module.urlLangue('/articles/x', 'ar'), '/articles/x?lang=ar');
  assert.equal(module.urlLangue('/faq', 'en'), '/faq?lang=en');
});
