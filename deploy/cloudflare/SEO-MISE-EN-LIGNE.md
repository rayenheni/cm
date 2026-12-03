# SEO — mise en ligne et suivi

Ce qui a été ajouté au site, et les gestes à faire une fois, dans l'ordre.

## Ce que le site fait désormais tout seul

| Élément | Avant | Maintenant |
|---|---|---|
| `robots.txt` | absent | autorise le site, exclut `/admin` et `/suivi`, indique le sitemap |
| `sitemap.xml` | absent | 12 adresses, avec les variantes fr / ar / en |
| URL des pages | `cmcbavocat.tn/#/expertises` | `cmcbavocat.tn/expertises` |
| HTML par page | page vide, contenu ajouté par JavaScript | titre, description et texte réel dès le téléchargement |
| `canonical` | une seule adresse pour tout le site | une adresse par page |
| `hreflang` | absent | fr / ar / en + x-default sur chaque page |
| Données structurées | absentes | fiche « cabinet d'avocats », fil d'Ariane, articles, questions-réponses |
| Titre d'accueil | 64 caractères (coupé par Google) | 45 caractères |
| Description d'accueil | 246 caractères (coupée) | 143 caractères |

Les anciens liens `cmcbavocat.tn/#/articles` continuent de fonctionner : ils sont convertis
automatiquement vers `cmcbavocat.tn/articles`.

## 1. Publier

Dans Git Bash, à la racine du dépôt :

```
export VITE_API_BASE=https://api.cmcbavocat.tn
npm run build:pages
npx wrangler pages deploy dist --project-name cm --branch main
```

Ne pas définir `VITE_ADMIN_API_BASE` ni `VITE_ADMIN_MODE` (l'administration passe par
`api.cmcbavocat.tn`).

À la fin du build, la ligne suivante doit apparaître :

```
[seo] 12 pages prérendues + sitemap.xml (4 articles)
```

## 2. Vérifier en ligne

Ouvrir ces deux adresses dans le navigateur :

```
https://cmcbavocat.tn/robots.txt
https://cmcbavocat.tn/sitemap.xml
```

Puis cliquer, depuis la page d'accueil, sur « Expertises » : l'adresse doit devenir
`https://cmcbavocat.tn/expertises` (sans `#`).

## 3. Google Search Console — une fois

1. Aller sur `https://search.google.com/search-console`
2. **Ajouter une propriété** → **Préfixe d'URL** → `https://cmcbavocat.tn`
3. Validation : choisir **Domaine** n'est pas nécessaire ici ; le site étant déjà derrière
   Cloudflare, la validation par **balise HTML** ou par **DNS** fonctionne directement.
4. Onglet **Sitemaps** → saisir `sitemap.xml` → **Envoyer**
5. Onglet **Inspection de l'URL** → `https://cmcbavocat.tn/` → **Demander l'indexation**

Recommencer « Demander l'indexation » pour ces quatre pages, qui portent le trafic :

```
https://cmcbavocat.tn/articles/divorce-consentement-mutuel
https://cmcbavocat.tn/articles/creer-sa-societe-suarl-sarl
https://cmcbavocat.tn/articles/licenciement-abusif-reflexes
https://cmcbavocat.tn/articles/diffamation-en-ligne-usurpation-identite
```

## 4. Ce qui reste à faire (hors code)

| Action | Pourquoi |
|---|---|
| Créer la fiche **Google Business Profile** « CMCB — Maître Chaima Bhiri », Rue des Fleurs, Msaken | c'est elle qui fait apparaître le cabinet sur « avocat Msaken » avec la carte |
| Ajouter 3 à 5 photos réelles du cabinet sur cette fiche | Google valorise les fiches avec photos |
| Demander un avis à 5 à 10 clients satisfaits | les avis pèsent lourd en droit (secteur YMYL) |
| Vérifier que l'adresse et le téléphone sont identiques partout (site, fiche, annuaires) | une incohérence pénalise le classement local |

## 5. Pour vérifier les données structurées

```
https://search.google.com/test/rich-results
```

Coller `https://cmcbavocat.tn/` puis « Tester l'URL ». Les types `LegalService`,
`BreadcrumbList` et, sur un article, `Article` doivent être détectés sans erreur.

## 6. Modifier un titre ou une description

Tout est dans `src/lib/seo-data.ts`, objet `ROUTES_SEO`. Ce fichier alimente à la fois
le site et le HTML prérendu : une seule modification suffit. Relancer ensuite
`npm run build:pages` et redéployer.
