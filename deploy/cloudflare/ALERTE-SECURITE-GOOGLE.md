# Alerte Google « Pages trompeuses » — que faire

## Ce que dit le message

```
Problèmes de sécurité — 1 problème détecté
Pages trompeuses
Exemples d'URL : Sans objet
```

Google n'a désigné **aucune URL**. C'est normal : l'avertissement vise le site entier,
pas une page précise.

## La cause probable dans notre code

`deploy/cloudflare/static/installation.html` était publiée à l'adresse

```
https://cmcbavocat.tn/installation.html
```

C'est une page **publique** qui demandait :

- une « clé secrète d'installation » (64 caractères hexadécimaux) ;
- un « e-mail administrateur » ;
- un « mot de passe administrateur ».

Et son formulaire envoyait le tout à `/api/setup`, une route qui **n'existe plus depuis
le passage à Cloudflare Worker** (vérifié : 0 occurrence dans `server/` comme dans
`worker/`).

Autrement dit : une page publique qui réclame des identifiants d'administrateur à des
visiteurs, pour les envoyer à une adresse morte. C'est exactement le schéma que les
détecteurs de phishing signalent.

Il s'y ajoute le sous-domaine `api-admin.cmcbavocat.tn`, qui renvoie encore une
redirection vers un écran de connexion Cloudflare Access (`empty-tooth-adab`). Un domaine
qui affiche une page de connexion inattendue figure aussi parmi les signaux de phishing.

## Ce qui a été corrigé

| Action | Détail |
|---|---|
| Page supprimée (Cloudflare) | `installation.html`, `.js`, `.css` retirés de `deploy/cloudflare/static/` |
| Page supprimée (Netlify) | les mêmes fichiers retirés de `deploy/netlify/static/`, où ils étaient **aussi** publiés par `npm run build:netlify` |
| Redirections | `/installation.html` et `/setup` → `/confidentialite` en 301 |
| `robots.txt` | `Disallow: /installation.html` ajouté |
| Build vérifié | aucun fichier `installation.*` dans `dist/`, ni en Cloudflare ni en Netlify |

Les comptes administrateur se créent désormais autrement, sans page publique :

```
npm run admin:create
```

## À faire de ton côté, dans cet ordre

### 1. Déployer

```
export VITE_API_BASE=https://api.cmcbavocat.tn
npm run build:pages
npx wrangler pages deploy dist --project-name cm --branch main
```

Puis vérifier que l'adresse ne répond plus :

```
https://cmcbavocat.tn/installation.html
```

Elle doit rediriger vers la page de confidentialité, pas afficher un formulaire.

### 2. Le sous-domaine `api-admin` : c'est réglé dans le code

Il n'y a plus rien à supprimer à la main. La route a été retirée de
`wrangler.toml` : elle disparaît au prochain déploiement du Worker, et ne revient
plus.

C'était le piège : le supprimer depuis le tableau de bord ne servait à rien, car
cette ligne le recréait à chaque déploiement.

Ce sous-domaine ne sert plus à rien depuis que l'administration utilise un
formulaire e-mail + mot de passe (Cloudflare Access est abandonné).

Il reste une chose à vérifier **dans le tableau de bord Pages**, parce qu'elle est
invisible depuis le code :

**Workers & Pages** → projet **`cm`** → **Settings** → **Variables and Secrets**

Si tu y vois une variable `VITE_ADMIN_API_BASE` qui pointe vers
`https://api-admin.cmcbavocat.tn` : **supprime-la**, puis
**Deployments** → **Retry deployment** (ou pousse un commit).

Tant qu'elle est là, l'écran de connexion continue d'appeler `api-admin`.

### 3. Demander la révision dans Search Console

```
https://search.google.com/search-console
```

1. **Sécurité et actions manuelles** → **Problèmes de sécurité**
2. Vérifier que « Pages trompeuses » est bien listé
3. Cliquer sur **Demander une révision**

Google répond en général sous quelques jours. L'avertissement disparaît ensuite des
résultats de recherche, puis de Chrome (le navigateur a son propre cache, qui peut
mettre un peu plus longtemps).

## Comment vérifier soi-même que le site est propre

Ces trois contrôles suffisent pour un site vitrine :

```
https://cmcbavocat.tn/installation.html     → doit rediriger
https://cmcbavocat.tn/robots.txt            → doit lister les Disallow
https://transparencyreport.google.com/safe-browsing/search?url=cmcbavocat.tn
```

Le troisième lien affiche l'état réel du site dans la base Safe Browsing de Google.
S'il indique « Aucune présence de logiciels malveillants », le signalement est en cours
de traitement.

## Si la révision est refusée

Cela signifierait qu'un autre contenu est en cause. Les pistes à examiner alors :

- les fichiers réellement servis par Cloudflare Pages (comparer avec `dist/`) ;
- les éventuels sous-domaines oubliés qui affichent une page de connexion ;
- les images externes chargées depuis Pexels (un domaine tiers compromis est possible).

Dans ce cas, le plus efficace est de suspendre temporairement les sous-domaines inutilisés
avant la nouvelle demande.
