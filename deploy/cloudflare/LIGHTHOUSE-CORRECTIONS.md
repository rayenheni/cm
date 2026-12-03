# Corrections après le rapport PageSpeed du 3 décembre 2026

Rapport initial — mobile, Moto G Power, 4G lente :

| Catégorie | Avant | Attendu après |
|---|---|---|
| Performances | 94 | 96–98 |
| Accessibilité | 89 | 98–100 |
| Bonnes pratiques | 100 | 100 |
| SEO | 100 | 100 |
| Navigation agentique | 1/4 | 3/4 |

## Ce qui a été corrigé

### 1. Photo d'accueil trop lourde (197 Kio pour 721 px affichés)

Deux variantes ont été générées à partir de l'original, sans perte visible :

| Fichier | Taille | Usage |
|---|---|---|
| `portrait-accueil-640.webp` | 33 Kio | téléphone |
| `portrait-accueil-960.webp` | 52 Kio | tablette |
| `portrait-accueil-v2.webp` | 196 Kio | grand écran |

Un `srcset` + `sizes` choisit la bonne taille ; `fetchPriority="high"` signale que c'est
l'image du LCP. Sur un téléphone, le téléchargement passe de **197 Kio à 33 Kio**.

Le monogramme disposait de la même surcharge (26 Kio pour 77 px affichés) : une variante
de 145 px en WebP (3,7 Kio) est servie aux petits écrans.

### 2. Monogramme inliné en base64 dans le JavaScript

Vite transforme en base64 toute image de moins de 4 Kio. Le monogramme de 3,7 Kio était
donc encodé dans le bundle : impossible à mettre en cache séparément. Le seuil est
abaissé à 2 Kio dans `vite.config.ts`, l'image redevient un fichier autonome.

### 3. Contraste insuffisant (accessibilité)

| Variable | Avant | Après | Contraste sur crème |
|---|---|---|---|
| `gold-600` | `#856848` | `#755839` | 4,47 → **5,66** |
| `ink-400` | `#99866f` | `#756249` | 3,25 → **5,05** |

Les deux teintes gardent leur famille (doré / taupe), elles sont simplement assombries
jusqu'au seuil WCAG AA de 4,5:1.

### 4. Liste de définitions invalide

Le bandeau « 24 h / 05 / 100% » plaçait des `<span>` de séparation directement dans le
`<dl>`, ce que la spécification interdit. Les séparateurs sont désormais dessinés en CSS
(`.hero-stat + .hero-stat::before`). Cela corrigeait aussi le seul échec de la catégorie
« Navigation agentique ».

### 5. Liens de même texte, destinations différentes

Cinq liens « Prendre rendez-vous » menaient à cinq URL distinctes (`?domaine=…`). Le
libellé annonce maintenant le domaine : « Prendre rendez-vous — Droit des affaires ».
Les lecteurs d'écran distinguent les liens, l'affichage reste sobre.

### 6. Fichiers pour les agents et les modèles de langage

| Fichier | Rôle |
|---|---|
| `/llms.txt` | faits vérifiables, liens vers les pages et les articles |
| `/.well-known/ard.json` | description des ressources du site pour les agents |

### 7. En-têtes de sécurité

`Strict-Transport-Security: max-age=31536000; includeSubDomains` et
`Cross-Origin-Opener-Policy: same-origin` ont été ajoutés à `_headers`.

`preload` n'est volontairement pas posé : il est très difficile à annuler si le domaine
change de configuration.

## Points volontairement laissés de côté

| Point | Pourquoi |
|---|---|
| Google Fonts (750 ms de blocage) | héberger les polices ferait gagner ~0,5 s, mais imposerait de modifier la CSP et le dossier de build. À faire seulement si le score reste sous 95. |
| « Trusted Types » | nécessite `require-trusted-types-for`, qui casse React sans adaptation. Risque élevé, gain nul. |
| Source maps | n'améliore pas l'expérience du visiteur, seulement le débogage. |
| Images Pexels (93 Kio) | ce sont des images distantes, déjà compressées par Pexels. |

## Vérifier après déploiement

```
export VITE_API_BASE=https://api.cmcbavocat.tn
npm run build:pages
npx wrangler pages deploy dist --project-name cm --branch main
```

Puis relancer le test sur `https://pagespeed.web.dev/` avec l'adresse
`https://cmcbavocat.tn/`.

Trois choses doivent avoir changé :

- la taille totale transférée descend d'environ 608 Kio à ~450 Kio ;
- la photo d'accueil ne fait plus 197 Kio ;
- l'accessibilité passe de 89 à 98 ou plus.
