/**
 * Génère `sitemap.xml` et un `index.html` par page, après le build Vite.
 *
 * Pourquoi prérendre : le site est une SPA (React). Sans cela, l'unique `dist/index.html`
 * ne contient aucun texte — Google doit exécuter le JavaScript pour voir la page, ce qui
 * retarde l'indexation de plusieurs semaines et prive les autres robots de tout contenu.
 * Chaque route reçoit donc son propre HTML : titre, description, `canonical`, `hreflang`,
 * JSON-LD et un résumé lisible du contenu, puis le JavaScript prend le relais.
 *
 * Cloudflare Pages sert automatiquement `dist/<route>/index.html` pour `/<route>`.
 *
 *   node scripts/prerendre.mjs    (appelé par `npm run build:pages`)
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(racine, 'dist');

let seo;
try {
  seo = await import(path.join(racine, 'src/lib/seo-data.ts'));
} catch {
  // Sans tsx, on prévient sans casser le build : le site reste fonctionnel, sans sitemap.
  console.warn('[seo] src/lib/seo-data.ts illisible — sitemap et prérendu ignorés.');
  process.exit(0);
}

const { ROUTES_SEO, SITE, jsonLdCabinet, jsonLdFilAriane, urlLangue } = seo;

let cabinet;
try {
  ({ CABINET: cabinet } = await import(path.join(racine, 'src/data/cabinet.ts')));
} catch {
  cabinet = { phone: '', email: '' };
}

/**
 * Image du LCP de la page d'accueil.
 *
 * Lighthouse mesure 4,1 s de LCP sur mobile : la photo est demandée par React, donc
 * seulement après le téléchargement et l'exécution des 550 Ko de JavaScript. On la
 * déclare ici en `preload`, avec ses variantes, pour que le navigateur la télécharge
 * en parallèle du script au lieu d'attendre qu'il s'exécute.
 *
 * Le nom de fichier contient un empreinte calculée par Vite : on le retrouve en lisant
 * le bundle produit, une fois le build terminé.
 */
function trouverImage(nomDEBase) {
  const dossier = path.join(dist, 'assets');
  const trouve = readdirSync(dossier).find(
    (fichier) => fichier.startsWith(`${nomDEBase}-`) && fichier.endsWith('.webp'),
  );
  return trouve ? `/assets/${trouve}` : null;
}

const portraitHero = trouverImage('portrait-accueil-v2');
const portrait960 = trouverImage('portrait-accueil-960');
const portrait640 = trouverImage('portrait-accueil-640');

const preloadHero = portraitHero
  ? `    <link rel="preload" as="image" href="${portraitHero}" imagesrcset="${portrait640} 640w, ${portrait960} 960w, ${portraitHero} 1536w" imagesizes="(min-width: 1024px) 46vw, 100vw" fetchpriority="high" />`
  : '';

/**
 * Relancer ce script sur un `dist` déjà prérendu ne doit rien empiler : tout ce qui a
 * été injecté est encadré de marqueurs, retirés ici avant de réinjecter.
 * (Sans cela, deux exécutions imbriquaient deux `<main>` et deux `<h1>`.)
 */
function nettoyer(html) {
  let propre = html.replace(/<!--\/?seo-head-->/g, '');
  propre = propre.replace(/<link rel="alternate" hreflang="[^"]*"[^>]*>\s*/g, '');
  propre = propre.replace(/<link rel="preload" as="image"[^>]*>\s*/g, '');
  propre = propre.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>\s*/g, '');
  propre = propre.replace(/<style>main\[data-seo\][\s\S]*?<\/style>\s*/g, '');
  propre = propre.replace(/<noscript data-seo>[\s\S]*?<\/noscript>\s*/g, '');
  // Le contenu de secours est le seul enfant de #root : on le vide.
  propre = propre.replace(/<div id="root">[\s\S]*?<\/div>(\s*)<\/body>/, '<div id="root"></div>$1</body>');
  return propre;
}

const indexHtml = nettoyer(readFileSync(path.join(dist, 'index.html'), 'utf8'));
const echapper = (texte) =>
  String(texte).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* Les 4 articles publiés : servis par l'API, donc lus ici via le seed du dépôt. */
let articles = [];
try {
  const seed = await import(path.join(racine, 'server/seed.ts'));
  articles = (seed.SEED_ARTICLES ?? []).filter((a) => a.status === 'published');
} catch {
  console.warn('[seo] server/seed.ts illisible — articles absents du sitemap.');
}

/* ————————————————— Écriture d'une page ————————————————— */

function htmlPour({ chemin, titre, description, reseau, contenu }) {
  // La photo d'accueil n'est demandée que par la page d'accueil.
  const preloadPage = chemin === '/' ? preloadHero : '';
  let html = indexHtml;

  html = html
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${echapper(titre)}</title>`)
    .replace(
      /<meta\s+name="description"[\s\S]*?\/?>/,
      `<meta name="description" content="${echapper(description)}" />`
    )
    .replace(
      /<meta property="og:title"[^>]*>/,
      `<meta property="og:title" content="${echapper(titre)}" />`
    )
    .replace(
      /<meta property="og:description"[^>]*>/,
      `<meta property="og:description" content="${echapper(description)}" />`
    )
    .replace(/<link rel="canonical"[^>]*>/, `<link rel="canonical" href="__CANONIQUE__" />${preloadPage ? `\n${preloadPage}` : ''}`)
    .replace(
      /<meta property="og:url"[^>]*>/,
      `<meta property="og:url" content="${SITE}${chemin}" />`
    )
    .replace(/<meta property="og:type"[^>]*>/, `<meta property="og:type" content="${chemin.startsWith('/articles/') ? 'article' : 'website'}" />`)
    .replace(
      /<meta name="twitter:title"[^>]*>/,
      `<meta name="twitter:title" content="${echapper(titre)}" />`
    );

  const alternates = ['fr', 'ar', 'en', 'x-default']
    .map(
      (code) =>
        `<link rel="alternate" hreflang="${code}" href="${SITE}${urlLangue(chemin, code === 'x-default' ? 'fr' : code)}" />`
    )
    .join('\n    ');

  const jsonld = JSON.stringify(reseau);
  const bloc = `    <!--seo-head-->
    ${alternates}
    <script type="application/ld+json">${jsonld}</script>
    <style>main[data-seo]{max-width:64rem;margin:0 auto;padding:2.5rem 1.25rem;font-family:Georgia,serif;color:#24070e;line-height:1.65}main[data-seo] h1{font-size:2rem;line-height:1.2;margin:0 0 1rem}main[data-seo] h2{font-size:1.25rem;margin:2rem 0 .5rem}main[data-seo] a{color:#7a1f33}</style><!--/seo-head-->
  </head>`;

  html = html.replace('</head>', bloc).replace('__CANONIQUE__', `${SITE}${urlLangue(chemin, 'fr')}`);

  /**
   * Contenu de secours : du texte réel, à l'endroit où React montera.
   * React le remplace au premier rendu, mais un robot qui n'exécute pas JavaScript
   * (Bing, aperçus de liens, outils d'IA) lit ici le titre et le résumé de la page.
   */
  const secours = `<div id="root"><main data-seo><h1>${echapper(titre)}</h1>${contenu}</main></div>`;
  html = html.replace('<div id="root"></div>', secours);

  return html;
}

/* ————————————————— Pages ————————————————— */

const pages = [];

for (const route of ROUTES_SEO) {
  const reseau = {
    '@context': 'https://schema.org',
    '@graph': [jsonLdCabinet(cabinet), ...(route.path === '/' ? [] : [jsonLdFilAriane(route.path, route.title.fr)])],
  };
  pages.push({
    chemin: route.path,
    titre: route.title.fr,
    description: route.description.fr,
    reseau,
    contenu: `<p>${echapper(route.description.fr)}</p><p><a href="${SITE}/contact">Prendre rendez-vous</a></p>`,
    priorite: route.path === '/' ? '1.0' : '0.8',
    frequence: route.path === '/' ? 'weekly' : 'monthly',
  });
}

for (const article of articles) {
  const fr = article.translations?.fr;
  if (!fr) continue;
  const chemin = `/articles/${article.id}`;
  const reseau = {
    '@context': 'https://schema.org',
    '@graph': [
      jsonLdCabinet(cabinet),
      jsonLdFilAriane(chemin, fr.title),
      {
        '@type': 'Article',
        '@id': `${SITE}${chemin}#article`,
        headline: fr.title,
        description: fr.excerpt,
        image: [article.image],
        datePublished: article.publishedAt ?? article.createdAt,
        dateModified: article.updatedAt ?? article.createdAt,
        inLanguage: 'fr-TN',
        mainEntityOfPage: { '@type': 'WebPage', '@id': `${SITE}${chemin}` },
        author: { '@type': 'Person', name: 'Chaima Bhiri', url: `${SITE}/cabinet` },
        publisher: { '@id': `${SITE}/#cabinet` },
      },
    ],
  };
  pages.push({
    chemin,
    titre: fr.title,
    description: fr.excerpt,
    reseau,
    contenu: `<p>${echapper(fr.excerpt)}</p>${(fr.sections ?? [])
      .map((s) => `<h2>${echapper(s.heading)}</h2>${(s.paragraphs ?? []).map((p) => `<p>${echapper(p)}</p>`).join('')}`)
      .join('')}`,
    priorite: '0.7',
    frequence: 'yearly',
  });
}

/* ————————————————— Écriture ————————————————— */

for (const page of pages) {
  if (page.chemin === '/') {
    writeFileSync(path.join(dist, 'index.html'), htmlPour(page), 'utf8');
    continue;
  }
  const dossier = path.join(dist, page.chemin);
  mkdirSync(dossier, { recursive: true });
  writeFileSync(path.join(dossier, 'index.html'), htmlPour(page), 'utf8');
}

const aujourdhui = new Date().toISOString().slice(0, 10);
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${pages
  .map((page) => {
    const alternates = ['fr', 'ar', 'en']
      .map(
        (code) =>
          `    <xhtml:link rel="alternate" hreflang="${code}" href="${SITE}${urlLangue(page.chemin, code)}" />`
      )
      .join('\n');
    return `  <url>
    <loc>${SITE}${page.chemin}</loc>
    <lastmod>${aujourdhui}</lastmod>
    <changefreq>${page.frequence}</changefreq>
    <priority>${page.priorite}</priority>
${alternates}
  </url>`;
  })
  .join('\n')}
</urlset>
`;

writeFileSync(path.join(dist, 'sitemap.xml'), sitemap, 'utf8');

/**
 * `llms.txt` et `.well-known/ard.json` sont copiés par Vite depuis le dossier statique,
 * mais Vite ignore les dossiers commençant par un point : on les écrit ici.
 */
try {
  const { copyFileSync } = await import('node:fs');
  copyFileSync(path.join(racine, 'deploy/cloudflare/static/.well-known/ard.json'), path.join(dist, '.well-known/ard.json'));
} catch {
  console.warn('[seo] ard.json non copié.');
}

// `robots.txt` est copié depuis deploy/cloudflare/static par Vite ; on vérifie sa présence.
if (!existsSync(path.join(dist, 'robots.txt'))) {
  console.warn('[seo] robots.txt absent de dist/ — vérifier CMCB_STATIC_DIR.');
}

console.log(`[seo] ${pages.length} pages prérendues + sitemap.xml (${articles.length} articles)`);
