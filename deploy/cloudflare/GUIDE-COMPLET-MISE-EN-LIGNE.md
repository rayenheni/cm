# Guide complet — mettre CMCB en ligne sur Cloudflare

> **État actuel de ton domaine** (vérifié) : `cmcbavocat.tn` est **actif**, délégué aux
> nameservers **OXA Host** (`ns1.tn.oxa.host`, `ns2.tn.oxa.host`), et pointe sur `102.219.176.111`.
> Deux chemins possibles — choisis-en un **avant** de commencer, tout le reste en découle.

| | Chemin A — DNS chez OXA | Chemin B — DNS chez Cloudflare |
|---|---|---|
| Qui garde le DNS | OXA Host | Cloudflare |
| Nameservers | inchangés | à changer chez OXA |
| Propagation | **30 min** | 2 à 24 h |
| Certificat HTTPS | fourni par Cloudflare Pages | automatique |
| API (`api.cmcbavocat.tn`) | déconseillé | ✅ natif |
| Risque | faible (rien à casser) | moyen (ancien site perdu si mal préparé) |

**Point technique décisif** : un Worker Cloudflare sur domaine personnalisé **exige** que la zone soit chez Cloudflare. Donc :
- **Chemin A** → le site marche sur `cmcbavocat.tn`, mais l'API reste sur `*.workers.dev` (adresse technique dans l'URL, le site fonctionne quand même).
- **Chemin B** → `cmcbavocat.tn` + `api.cmcbavocat.tn` propres, cookies first-party, setup idéal.

---

## Partie 0 — Préparation (15 min, une seule fois)

### 0.1 Outils

```bash
node -v      # 22.16+ requis — v22.22.3 ✅
npm ci
npx wrangler --version
```

### 0.2 Mettre le code à jour

La branche de travail contient tout (Worker, schéma D1, script de peuplement).
**Merge-la dans `main` avant de connecter Pages**, sinon tu déploies l'ancienne version :

```bash
git checkout main
git merge arena/f59e7479-cm
git push origin main
```

### 0.3 Connaître l'état de l'ancien site

Sauvegarde ce qui tourne actuellement sur OXA (`102.219.176.111`) **avant** tout changement :
fichiers via FTP/cPanel, base MySQL si elle existe, et les e-mails du domaine.

```bash
mkdir -p ~/sauvegarde-oxa && cd ~/sauvegarde-oxa
# si tu as un accès FTP/SFTP : wget -r ftp://user:pass@102.219.176.111/ (ou FileZilla)
# exporte la base MySQL depuis cPanel > phpMyAdmin > Exporter
```

---

## Partie 1 — Compte et ressources Cloudflare (20 min)

### 1.1 Créer le compte

`https://dash.cloudflare.com/sign-up` — gratuit, **aucune carte bancaire demandée**.

### 1.2 Se connecter en ligne de commande

```bash
npx wrangler login       # ouvre le navigateur, autorise le compte
npx wrangler whoami      # doit afficher ton compte
```

> **Raccourci** : les étapes 1.3 à 1.5 et 2.1 sont automatisées par
> `bash deploy/cloudflare/preparer-cloudflare.sh` (idempotent, ne déploie rien).
> Le détail ci-dessous reste utile pour comprendre ce qui est créé.

### 1.3 Base de données D1

```bash
npx wrangler d1 create cmcb
```

Sortie attendue :

```
✅ Successfully created DB 'cmcb'
database_id = "8f2c1d4a-…-…"
```

**Copie ce `database_id`** et colle-le dans `wrangler.toml`, ligne 24 :

```toml
[[d1_databases]]
binding = "DB"
database_name = "cmcb"
database_id = "8f2c1d4a-…"          # ← ton ID
```

### 1.4 Stockage d'images R2

```bash
npx wrangler r2 bucket create cmcb-media
```

### 1.5 Créer les tables (sans e-mail, sans mot de passe)

```bash
npx wrangler d1 execute cmcb --remote --file=worker/schema.sql
npm run seed:d1                     # les 4 articles de départ
```

Vérification :

```bash
npx wrangler d1 execute cmcb --remote --command="SELECT id,status FROM articles"
```

---

## Partie 2 — L'API (30 min)

### 2.1 Choisir le domaine de l'API

**Chemin B (recommandé)** — déploie directement sur `api.cmcbavocat.tn` :
`wrangler.toml` est déjà prêt (`routes`, ligne 41). Rien à modifier.

**Chemin A** — retire la section `routes` du fichier :

```toml
# routes = [
#   { pattern = "api.cmcbavocat.tn", custom_domain = true }
# ]
```

Tu obtiendras `https://cmcb-api.<ton-compte>.workers.dev`.

### 2.2 Déployer

```bash
npx wrangler deploy
```

Note l'URL renvoyée. Test immédiat :

```bash
# Chemin B
curl https://api.cmcbavocat.tn/api/health
curl "https://api.cmcbavocat.tn/api/articles?lang=fr" | head -c 200

# Chemin A
curl https://cmcb-api.<ton-compte>.workers.dev/api/health
```

Réponse attendue : `{"status":"ok"}` puis les 4 articles en JSON. **Si ça échoue ici, arrête-toi** : le reste en dépend.

### 2.3 Cloudflare Access — protéger l'admin (indispensable)

Sans cette étape, **n'importe qui peut modifier tes articles**.

1. `dash.cloudflare.com` → **Zero Trust** (menu de gauche).
2. **Access** → **Applications** → **Add an application** → **Self-hosted**.
3. Nom : `CMCB Admin`
4. **Application domain** :
   - Chemin B : `api.cmcbavocat.tn`, chemin `api` (couvre `/api/admin` **et** `/api/auth` — ajoute une 2ᵉ entrée `api/auth` si l'interface le demande)
   - Chemin A : `cmcb-api.<ton-compte>.workers.dev`, même logique
5. **Policy** : `Allow` → *Include* → **Emails** → l'adresse de Maître Bhiri.
6. (Recommandé) **Authentication** : ajoute Google comme fournisseur pour un login en 1 clic.
7. **Save**.

Puis récupère trois valeurs et enregistre-les comme secrets :

```bash
npx wrangler secret put ACCESS_TEAM_DOMAIN    # ex. "cmcb" (voir Zero Trust → Settings → Team domain)
npx wrangler secret put ACCESS_AUD            # Application Audience Tag, dans l'app Access
npx wrangler secret put ACCESS_SUB_SHA256     # empreinte du compte autorisé, voir 2.4
```

### 2.4 Calculer l'empreinte du compte (`sub`)

Connecte-toi une fois à `https://<domaine-api>/cdn-cgi/access/get-identity` : la réponse JSON contient `"sub": "…"`. Ensuite, sur ta machine :

```bash
node -e "crypto.subtle.digest('SHA-256', new TextEncoder().encode('COLLE_LE_SUB_ICI')).then(b => console.log(Buffer.from(b).toString('hex')))"
```

Colle l'empreinte (64 caractères hexadécimaux) dans `ACCESS_SUB_SHA256`.

> C'est une seconde barrière : même si l'AUD fuitait, seule cette identité obtient les droits d'écriture.

### 2.5 Autoriser l'origine du site (piège n°1)

Dans `wrangler.toml` :

```toml
[vars]
ALLOWED_ORIGINS = "https://cmcbavocat.tn,https://www.cmcbavocat.tn"
```

Ajoute **aussi** l'URL Pages de test (`https://cmcb.pages.dev`) tant que le DNS n'est pas basculé, puis :

```bash
npx wrangler deploy
```

Sans cette ligne exacte (`https://`, sans `/` final), le formulaire renvoie `403 ORIGIN_REJECTED`.

---

## Partie 3 — Le site sur Cloudflare Pages (20 min)

### 3.1 Connecter le dépôt

1. **Workers & Pages** → **Create** → **Pages** → **Connect to Git**.
2. Autoriser GitHub, choisir `rayenheni/cm` (branche `main`).

| Champ | Valeur |
|---|---|
| Project name | `cmcb` |
| Framework preset | `None` |
| Build command | `npm run build:pages` |
| Build output directory | `dist` |

3. **Environment variables (Production)** :

```
NODE_VERSION    = 22
VITE_API_BASE   = https://api.cmcbavocat.tn     (ou l'URL workers.dev — Chemin A)
```

4. **Save and Deploy** — environ 2 minutes.

> `VITE_API_BASE` est gravé dans le bundle au moment du build. **Si tu le changes, relance un déploiement** (Deployments → Retry), sinon le site continuera d'appeler l'ancienne adresse.

### 3.2 Vérifier avant de toucher au domaine

Ouvre `https://cmcb.pages.dev` :
- la page d'accueil s'affiche avec le portrait et les 4 articles ;
- le formulaire de contact accepte une demande et renvoie une référence `CMCB-XXXX-XXXX` ;
- `/#/admin` redirige vers Google (Access), puis revient sur le tableau de bord.

**Ne passe à la partie 4 qu'une fois ces trois points validés.**

---

## Partie 4 — Le domaine (variable selon le chemin)

### Chemin A — DNS chez OXA (30 min de propagation)

Récupère d'abord les valeurs : Pages → projet `cmcb` → **Custom domains** → **Set up a custom domain** → `cmcbavocat.tn`. Cloudflare affiche un **CNAME cible** (`cmcb.pages.dev`) ou une adresse A selon les cas.

Dans le panneau OXA (gestion DNS du domaine) :

| Type | Nom | Valeur | TTL |
|---|---|---|---|
| A | `@` | l'adresse fournie par Cloudflare Pages | 3600 |
| CNAME | `www` | `cmcb.pages.dev` | 3600 |

Puis dans Pages → **Custom domains**, ajoute `cmcbavocat.tn` et `www.cmcbavocat.tn`, et attend que Cloudflare valide (quelques minutes à 1 h selon la propagation OXA).

**Limite à connaître** : sans zone Cloudflare, tu n'as pas le CDN ni les règles de redirection Cloudflare. Le HTTPS est quand même assuré (certificat géré par Pages).

### Chemin B — DNS chez Cloudflare (2 à 24 h)

1. Cloudflare → **Add a site** → `cmcbavocat.tn` → plan **Free**.
2. Cloudflare scanne les enregistrements existants. **Vérifie la liste** : si l'ancien site OXA apparaît, supprime les enregistrements A/AAAA que tu ne veux plus (sauvegarde faite en 0.3).
3. Ajoute :

| Type | Nom | Contenu | Proxy |
|---|---|---|---|
| CNAME | `@` | `cmcb.pages.dev` | 🟠 Proxied |
| CNAME | `www` | `cmcb.pages.dev` | 🟠 Proxied |
| CNAME | `api` | créé automatiquement par Wrangler | 🟠 Proxied |

> Le CNAME sur l'apex (`@`) est accepté par Cloudflare grâce à la *CNAME flattening*.

4. Chez **OXA**, remplace les nameservers `ns1.tn.oxa.host` / `ns2.tn.oxa.host` par les deux fournis par Cloudflare (`xxx.ns.cloudflare.com`).
5. Attends l'activation (e-mail de Cloudflare « Site is active »). Compte 2 à 24 h pour un `.tn`.
6. **SSL/TLS** → Overview → **Full (strict)** + **Always Use HTTPS**.
7. **Rules** → **Redirect Rules** → `www.cmcbavocat.tn/*` → `https://cmcbavocat.tn/$1` (301).

⚠️ **Ne supprime pas l'ancien hébergement OXA le jour même** : garde-le 2 semaines, le temps de vérifier que tout fonctionne et que la messagerie (si elle est chez OXA) continue de recevoir.

---

## Partie 5 — Vérifications finales (10 min)

```bash
# 1. API vivante
curl -s https://api.cmcbavocat.tn/api/health

# 2. Contenu servi
curl -s "https://api.cmcbavocat.tn/api/articles?lang=fr" | head -c 150

# 3. Admin protégé (doit renvoyer 302 vers Access, ou 401)
curl -s -o /dev/null -w "%{http_code}\n" https://api.cmcbavocat.tn/api/admin/dashboard

# 4. Site public
curl -s -o /dev/null -w "%{http_code}\n" https://cmcbavocat.tn/

# 5. CORS correct pour ton origine
curl -s -D - -o /dev/null https://api.cmcbavocat.tn/api/articles?lang=fr -H "Origin: https://cmcbavocat.tn" | grep -i access-control
```

| Étape | Attendu |
|---|---|
| 1 | `{"status":"ok"}` |
| 2 | du JSON avec `"articles"` |
| 3 | `302` ou `401` (jamais `200`) |
| 4 | `200` |
| 5 | `Access-Control-Allow-Origin: https://cmcbavocat.tn` |

Puis **manuellement dans le navigateur** :
- [ ] l'accueil affiche le portrait, les 4 articles, les images des expertises
- [ ] le sélecteur de langue passe en arabe (RTL correct)
- [ ] envoyer le formulaire → recevoir une référence
- [ ] chercher cette référence dans « Suivre ma demande »
- [ ] se connecter à `/#/admin` via Google
- [ ] téléverser une image dans l'onglet Images → elle apparaît sur le site après rechargement
- [ ] publier un article → il apparaît sur la page Articles

---

## Ce qui a changé dans le produit (à savoir)

L'e-mailing a été **retiré** (décision explicite) : pas d'accusé de réception, pas de notification au cabinet, pas de « Répondre au client ». Les demandes restent enregistrées et consultables par le client via sa référence.

| Avant (Express + SMTP) | Maintenant (Worker) |
|---|---|
| Mot de passe admin (`scrypt`) | **Cloudflare Access** (Google/e-mail) |
| Base SQLite sur disque | **D1** |
| Images dans `data/media/` | **R2** |
| Onglet Système : état SMTP | « E-mails désactivés » |

Le serveur Express reste disponible et fonctionnel (guide `GUIDE-CLOUDFLARE.md` + Gmail SMTP) si tu reviens sur cette décision.

---

## Dépannage — les 8 pannes réelles

| Symptôme | Cause | Correction |
|---|---|---|
| Site sans articles | `VITE_API_BASE` absent du build | ajouter la variable puis **Retry deployment** |
| `403 ORIGIN_REJECTED` au formulaire | origine absente de `ALLOWED_ORIGINS` | ajouter l'URL exacte (`https://`, sans `/` final) + redéployer le Worker |
| `401 UNAUTHENTICATED` partout sur l'admin | domaine non couvert par l'app Access | vérifier le chemin couvert (`/api/admin`) |
| Admin : « session non autorisée » | `ACCESS_AUD` ou `ACCESS_SUB_SHA256` incorrect | recalculer l'empreinte (2.4) |
| `Error 1102` sur une requête | dépassement des 10 ms CPU | n'a pas dû arriver ; vérifier qu'aucun hachage n'a été réintroduit |
| Images cassées en admin | CSP trop stricte | `img-src` doit inclure `https:` (déjà le cas) |
| `database_id` invalide | ID non remplacé dans `wrangler.toml` | recopier la sortie de `d1 create` |
| `409 EMAILS_DISABLED` | normal | l'e-mailing est retiré par conception |

---

## Coûts

| Poste | Coût |
|---|---|
| Cloudflare Pages | 0 € (bande passante illimitée, 500 builds/mois) |
| Workers | 0 € (100 000 req/jour, 10 ms CPU) |
| D1 | 0 € (5 Go) |
| R2 | 0 € (10 Go, égress gratuit) |
| Access | 0 € (≤ 50 utilisateurs) |
| Domaine `.tn` | déjà payé |
| **Total** | **0 €/mois** |

---

## Ordre d'exécution, en une page

```
0. sauvegarde OXA  →  merge main  →  npm ci  →  wrangler login
1. wrangler d1 create cmcb        → coller database_id dans wrangler.toml
2. wrangler r2 bucket create cmcb-media
3. wrangler d1 execute … schema.sql   →  npm run seed:d1
4. ALLOWED_ORIGINS dans wrangler.toml →  wrangler deploy
5. Access : créer l'app, 3 secrets
6. Pages : connecter le dépôt, build:pages, dist, VITE_API_BASE
7. tester sur *.pages.dev   ← NE PAS SAUTER
8. brancher le domaine (chemin A ou B)
9. checklist Partie 5
```

Durée réaliste : **1 h 30 à 2 h** hors propagation DNS.

---

## Fichiers de référence

| Fichier | Rôle |
|---|---|
| `deploy/cloudflare/GUIDE-CLOUDFLARE-FREE.md` | guide Cloudflare détaillé (variante courte) |
| `deploy/cloudflare/GUIDE-CLOUDFLARE.md` | variante VPS + Gmail SMTP |
| `worker/index.ts` | toute l'API (D1, R2, Access) |
| `worker/schema.sql` | schéma de la base |
| `wrangler.toml` | bindings, routes, variables |
| `scripts/seed-d1.ts` | import des articles |
| `tests/worker-d1.test.ts` | 25 tests sur un vrai runtime Workers |
| `deploy/cloudflare/preparer-cloudflare.sh` | création D1/R2, schéma, articles (guidé) |
