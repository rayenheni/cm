# Mettre le site en ligne — version simple

Pas de jargon. Juste ce qu'il faut faire, dans l'ordre.
Compte le temps à chaque étape. Si une étape échoue, tu t'arrêtes et tu m'écris.

---

## Avant de commencer : c'est quoi le plan ?

Ton site a deux morceaux :

1. **Les pages** (ce que le visiteur voit) → vont chez **Cloudflare Pages**. Gratuit, illimité.
2. **Les données** (les articles, les demandes de contact) → vont dans une petite base chez **Cloudflare** aussi.

Aujourd'hui, ce site n'est nulle part. On va le mettre chez Cloudflare. Ça ne coûte rien.

Ton domaine `cmcbavocat.tn` existe déjà et il est chez **OXA**. On va le faire pointer vers Cloudflare. C'est la seule chose un peu délicate, et elle est à la fin.

---

## Étape 1 — Créer un compte Cloudflare (5 minutes)

1. Va sur **cloudflare.com**
2. Clique sur **Sign up**
3. Mets ton e-mail et un mot de passe
4. Confirme l'e-mail qu'ils t'envoient

C'est tout. Pas de carte bancaire demandée.

**Quand c'est fait, tu vois une page avec « Add a site ».** Tu ne cliques pas dessus maintenant. On y revient à l'étape 6.

---

## Étape 2 — Installer le programme sur ton ordinateur (10 minutes)

Tu vas taper des commandes dans un terminal. Ça fait peur, mais il n'y en a que 3.

**Ouvre un terminal** (Mac : Terminal / Windows : PowerShell) et place-toi dans le dossier du projet :

```bash
cd chemin/vers/le/projet
npm ci
```

Ça installe tout ce qu'il faut. Ça prend 1 à 2 minutes et ça affiche beaucoup de texte — c'est normal.

Puis connecte-toi à Cloudflare :

```bash
npx wrangler login
```

**Une page du navigateur s'ouvre.** Clique sur **Allow**. Le terminal dit « Successfully logged in ».

---

## Étape 3 — Créer la base de données (1 commande)

```bash
bash deploy/cloudflare/preparer-cloudflare.sh
```

Ce script fait tout le travail ennuyeux : il crée la base, le stockage des images, les tables, et met les 4 articles en place.

À la fin il affiche :

```
OK Articles en base : 4
```

Si tu vois `4`, **c'est bon**. Passe à l'étape 4.

Si tu vois une erreur : copie-colle-la moi, on règle ça.

---

## Étape 4 — Mettre l'API en ligne (1 commande)

```bash
npx wrangler deploy
```

Ça affiche une adresse, quelque chose comme :

```
https://cmcb-api.ton-compte.workers.dev
```

**Note cette adresse.** Tu en as besoin deux fois.

Vérifie que ça répond — remplace l'adresse par la tienne :

```bash
curl https://cmcb-api.ton-compte.workers.dev/api/health
```

Tu dois voir : `{"status":"ok"}`

---

## Étape 5 — Protéger l'administration (10 minutes, IMPORTANT)

Sans ça, **n'importe qui peut modifier tes articles**. On ne saute pas cette étape.

1. Dans Cloudflare, menu de gauche → **Zero Trust**
2. **Access** → **Applications** → **Add an application**
3. Choisis **Self-hosted**
4. Nom : `CMCB Admin`
5. Domaine : l'adresse de l'étape 4 (sans le `https://`)
6. Chemin : `api`
7. **Next** → politique **Allow** → **Include** → **Emails** → mets ton adresse e-mail
8. **Save**

Puis, dans l'application que tu viens de créer, cherche **Application Audience (AUD) Tag**. Copie cette valeur.

Dans le terminal :

```bash
npx wrangler secret put ACCESS_AUD
```

Il te demande la valeur → colle-la → Entrée.

Puis :

```bash
npx wrangler secret put ACCESS_TEAM_DOMAIN
```

La valeur, c'est ton « team domain » : il est affiché dans Zero Trust → Settings. Souvent c'est un mot simple, genre `cmcb`.

---

## Étape 6 — Mettre le site en ligne (10 minutes)

1. Cloudflare → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**
2. Autorise GitHub, choisis ton projet
3. Remplis exactement :

| Case | Ce que tu mets |
|---|---|
| Project name | `cmcb` |
| Build command | `npm run build:pages` |
| Output directory | `dist` |

4. Cherche **Environment variables** et ajoute :

| Nom | Valeur |
|---|---|
| `NODE_VERSION` | `22` |
| `VITE_API_BASE` | l'adresse de l'étape 4 |

5. Clique **Save and Deploy**

Attends 2 minutes. Une adresse apparaît : `https://cmcb.pages.dev`

**Ouvre-la dans ton navigateur.** Tu dois voir ton site avec les 4 articles.

> ⚠️ **Si tu ne vois pas les articles** : retourne dans les réglages du projet, vérifie que `VITE_API_BASE` est bien là, puis clique **Retry deployment**.

---

## Étape 7 — Le domaine (on le fait ensemble)

**Ne fais pas cette étape seul.** Ton domaine est chez OXA, et un mauvais réglage peut couper ta messagerie.

Quand tu es arrivé ici, écris-moi :

> « J'ai fini l'étape 6, le site marche sur cmcb.pages.dev »

Je te donnerai alors les 2 lignes exactes à copier dans OXA. C'est 5 minutes.

---

## Si tu bloques

| Ce que tu vois | Ce que ça veut dire |
|---|---|
| `npm: command not found` | Node.js n'est pas installé → installe-le depuis nodejs.org |
| `Not authenticated` | tu as sauté `npx wrangler login` |
| `database_id` invalide | relance le script de l'étape 3 |
| Le site s'affiche sans articles | `VITE_API_BASE` manque (étape 6) → Retry deployment |
| Le formulaire dit « Cross-origin » | c'est normal, on le règle à l'étape 7 |

**En cas de doute, tu m'envoies le message d'erreur tel quel.** Ne devine pas.
