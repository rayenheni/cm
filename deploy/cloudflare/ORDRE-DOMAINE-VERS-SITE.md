# Ordre complet : du DOMAINE jusqu'au SITE

Ce document suit **l'ordre exact** : on configure d'abord le domaine, puis l'API, puis le site.
Chaque étape se termine par un test. **Si un test échoue, ne passe pas à la suivante.**

```
ÉTAPE 1  Le domaine passe chez Cloudflare     (nameservers chez OXA)
ÉTAPE 2  La base de données                    (D1 + R2 + articles)
ÉTAPE 3  L'API monte en ligne                  (Worker + api.cmcbavocat.tn)
ÉTAPE 4  L'administration est protégée         (Cloudflare Access)
ÉTAPE 5  Le site est déployé                   (Pages)
ÉTAPE 6  Le site répond sur le domaine         (cmcbavocat.tn)
ÉTAPE 7  Recette finale                        (12 vérifications)
```

Durée totale : **1 h 30**, plus l'attente de propagation DNS (2 à 24 h) entre l'étape 1 et 2.

---

## Pourquoi le domaine en premier ?

Parce qu'un **Worker sur `api.cmcbavocat.tn` exige que le domaine soit hébergé chez Cloudflare.**
Si tu fais le site d'abord, tu dois revenir en arrière. On fait donc dans l'ordre.

---

# ÉTAPE 1 — Le domaine passe chez Cloudflare

Ton domaine est enregistré chez un registraire tunisien et **hébergé** chez OXA
(`ns1.tn.oxa.host`, `ns2.tn.oxa.host`). On déplace seulement l'**hébergement DNS** :
le registraire, lui, ne change pas.

### 1.1 Sauvegarder l'existant AVANT (15 min)

> ⚠️ **La messagerie est le vrai risque.** Si des adresses `@cmcbavocat.tn` reçoivent
> du courrier chez OXA, il faut noter les enregistrements **MX** avant de continuer.

Dans le panneau OXA (zone DNS du domaine), note sur papier ou en capture d'écran :

- tous les enregistrements **MX** (serveurs de messagerie)
- les enregistrements **TXT** (surtout ceux qui commencent par `v=spf1`)
- tous les **CNAME** existants (souvent `mail`, `webmail`, `ftp`)
- l'enregistrement **A** actuel (`102.219.176.111`)

Sauvegarde aussi les fichiers de l'ancien site (FTP ou File Manager OXA).

**Si tu as une messagerie sur ce domaine et que tu ne saisis pas ces MX, tu perds tes e-mails.**

### 1.2 Ajouter le site dans Cloudflare (5 min)

1. `dash.cloudflare.com` → **Add a site**
2. Tape `cmcbavocat.tn` → **Continue**
3. Choisis le plan **Free** → **Continue**
4. Cloudflare scanne le domaine et affiche les enregistrements trouvés.

**Vérifie ligne par ligne** que les MX notés en 1.1 sont bien présents.
Si un MX manque : **Add record** → `MX` → recopie nom et priorité exactement.

5. Les enregistrements **A/AAAA qui pointent vers `102.219.176.111`** (l'ancien site) :
   **supprime-les**, ils seront remplacés à l'étape 6.
   *(Garde-les de côté : c'est la sauvegarde de 1.1.)*

6. **Continue** → Cloudflare affiche **deux nameservers**, du type :

```
anna.ns.cloudflare.com
bob.ns.cloudflare.com
```

**Note-les.** Ce sont les seules valeurs à recopier.

### 1.3 Changer les nameservers chez OXA (5 min)

Dans le panneau OXA → gestion du domaine → **Nameservers** (ou *Serveurs DNS*) :

- remplace `ns1.tn.oxa.host` par le **premier** nom Cloudflare
- remplace `ns2.tn.oxa.host` par le **second**
- enregistre

### 1.4 Attendre (2 à 24 h)

Cloudflare envoie un e-mail **« cmcbavocat.tn is now active »**. Tu peux vérifier :

```bash
npx wrangler whoami        # doit lister ton compte
curl -s "https://dns.google/resolve?name=cmcbavocat.tn&type=NS"
```

Tu dois voir des `*.ns.cloudflare.com`. Tant que tu vois `oxa.host`, **attends**.

✅ **Étape 1 terminée** quand : Cloudflare affiche le domaine en **Active**.

> 💡 Pendant l'attente, tu peux déjà faire l'étape 2 — elle ne dépend pas du DNS.

---

# ÉTAPE 2 — La base de données (10 min)

Ouvre un terminal dans le dossier du projet.

```bash
npm ci
npx wrangler login          # navigateur → Allow
bash deploy/cloudflare/preparer-cloudflare.sh
```

Le script crée la base D1, le stockage R2, les tables, et importe les 4 articles.

**Test :**

```bash
npx wrangler d1 execute cmcb --remote --command="SELECT COUNT(*) AS n FROM articles"
```

Attendu : `"n": 4`

✅ **Étape 2 terminée.**

---

# ÉTAPE 3 — L'API en ligne sur `api.cmcbavocat.tn` (5 min)

`wrangler.toml` contient déjà la route, commentée. **Décommente-la :**

```toml
routes = [
  { pattern = "api.cmcbavocat.tn", custom_domain = true }
]
```

*(Supprime les `#` devant les 3 lignes, à la fin du fichier.)*

Puis :

```bash
npx wrangler deploy
```

**Test :**

```bash
curl https://api.cmcbavocat.tn/api/health
```

Attendu : `{"status":"ok"}`

Si tu obtiens une erreur DNS : l'étape 1 n'est pas encore active. Attends et relance `npx wrangler deploy`.

✅ **Étape 3 terminée.**

---

# ÉTAPE 4 — Protéger l'administration (10 min)

Sans cette étape, **n'importe qui peut modifier tes articles**.

1. Cloudflare → **Zero Trust** *(menu de gauche)*
2. **Access** → **Applications** → **Add an application**
3. **Self-hosted** → **Continue**
4. Nom : `CMCB Admin`
5. **Application domain** :

| Champ | Valeur |
|---|---|
| Subdomain | `api` |
| Domain | `cmcbavocat.tn` |
| Path | *(laisser vide)* |

6. **Next** → **Add a policy**
   - Name : `Avocate`
   - Action : **Allow**
   - **Include** → **Emails** → l'adresse e-mail de Maître Bhiri
7. **Next** → **Next** → **Save**

### 4.1 Récupérer les deux valeurs

Sur la page de l'application que tu viens de créer :

- **Application Audience (AUD) Tag** → une longue chaîne
- **Team domain** → visible dans *Zero Trust → Settings → Custom Pages* ou dans l'URL `cmcb.cloudflareaccess.com` (ici : `cmcb`)

### 4.2 Les enregistrer

```bash
npx wrangler secret put ACCESS_AUD
# colle l'AUD → Entrée

npx wrangler secret put ACCESS_TEAM_DOMAIN
# tape cmcb → Entrée
```

Puis redéploie pour que les secrets soient pris en compte :

```bash
npx wrangler deploy
```

**Test :**

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://api.cmcbavocat.tn/api/admin/dashboard
```

Attendu : **302** (ou 401). **Jamais 200.**

Ensuite, dans ton navigateur, ouvre `https://api.cmcbavocat.tn/api/admin/dashboard` :
tu dois être redirigé vers un écran de connexion Cloudflare. Connecte-toi avec l'adresse autorisée.

✅ **Étape 4 terminée.**

---

# ÉTAPE 5 — Le site sur Cloudflare Pages (10 min)

1. Cloudflare → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**
2. Autorise GitHub et sélectionne ton dépôt (`rayenheni/cm`, branche `main`)
3. **Begin setup**, puis remplis **exactement** :

| Champ | Valeur |
|---|---|
| Project name | `cmcb` |
| Production branch | `main` |
| Framework preset | `None` |
| Build command | `npm run build:pages` |
| Build output directory | `dist` |

4. Ouvre **Environment variables (advanced)** et ajoute :

| Nom | Valeur |
|---|---|
| `NODE_VERSION` | `22` |
| `VITE_API_BASE` | `https://api.cmcbavocat.tn` |

5. **Save and Deploy** — environ 2 minutes.

**Test (provisoire) :** ouvre `https://cmcb.pages.dev`

- la page d'accueil s'affiche avec le portrait
- **les 4 articles apparaissent**
- le sélecteur de langue passe en arabe

> ⚠️ **Pas d'articles ?** `VITE_API_BASE` manque → l'ajouter puis
> *Deployments → ⋯ → Retry deployment*. Le build doit être relancé pour l'intégrer.

✅ **Étape 5 terminée.**

---

# ÉTAPE 6 — Le site répond sur `cmcbavocat.tn` (10 min + propagation)

### 6.1 Déclarer le domaine dans Pages

Pages → projet `cmcb` → **Custom domains** → **Set up a custom domain** →
tape `cmcbavocat.tn` → **Continue** → **Activate domain**

Recommence avec `www.cmcbavocat.tn`.

Cloudflare crée automatiquement les enregistrements DNS (tu n'as rien à faire,
puisque le domaine est chez lui depuis l'étape 1).

### 6.2 HTTPS

Cloudflare → **SSL/TLS** → **Overview** → choisis **Full (strict)**
Puis **SSL/TLS → Edge Certificates** → active **Always Use HTTPS**

### 6.3 `www` → `cmcbavocat.tn`

**Rules** → **Redirect Rules** → **Create rule**

- Name : `www vers racine`
- **If** : `Hostname` → `equals` → `www.cmcbavocat.tn`
- **Then** : `Static redirect` → `https://cmcbavocat.tn` → **301**

### 6.4 Autoriser l'origine définitive (piège n°1)

Dans `wrangler.toml` :

```toml
[vars]
ALLOWED_ORIGINS = "https://cmcbavocat.tn,https://www.cmcbavocat.tn,https://cmcb.pages.dev"
```

Puis :

```bash
npx wrangler deploy
```

**Test :**

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://cmcbavocat.tn/
```

Attendu : `200`

✅ **Étape 6 terminée.**

---

# ÉTAPE 7 — Recette finale (15 min)

### Automatique

```bash
curl -s https://api.cmcbavocat.tn/api/health
curl -s "https://api.cmcbavocat.tn/api/articles?lang=fr" | head -c 120
curl -s -o /dev/null -w "%{http_code}\n" https://api.cmcbavocat.tn/api/admin/dashboard
curl -s -o /dev/null -w "%{http_code}\n" https://cmcbavocat.tn/
curl -s -D - -o /dev/null "https://api.cmcbavocat.tn/api/articles?lang=fr" -H "Origin: https://cmcbavocat.tn" | grep -i access-control-allow-origin
```

| # | Attendu |
|---|---|
| 1 | `{"status":"ok"}` |
| 2 | du JSON avec `"articles"` |
| 3 | `302` ou `401` — jamais `200` |
| 4 | `200` |
| 5 | `Access-Control-Allow-Origin: https://cmcbavocat.tn` |

### Dans le navigateur

- [ ] `https://cmcbavocat.tn` s'affiche avec le portrait et les 4 articles
- [ ] `https://www.cmcbavocat.tn` redirige vers la racine
- [ ] le cadenas HTTPS est présent (pas d'avertissement)
- [ ] le sélecteur de langue passe en arabe, texte de droite à gauche correct
- [ ] envoyer le formulaire de contact → recevoir une référence `CMCB-XXXX-XXXX`
- [ ] « Suivre ma demande » avec cette référence → statut affiché
- [ ] aller sur `https://cmcbavocat.tn/#/admin` → connexion Cloudflare demandée
- [ ] après connexion : tableau de bord visible
- [ ] onglet **Images** → téléverser une photo → elle apparaît sur le site après rechargement
- [ ] onglet **Articles** → publier un brouillon → il apparaît sur `/articles`
- [ ] onglet **Demandes** → la demande du formulaire est bien là

---

# Les 3 erreurs qui coûtent le plus de temps

| Erreur | Symptôme | Correction |
|---|---|---|
| `VITE_API_BASE` oubliée | site sans articles | Variables → ajouter → **Retry deployment** |
| `ALLOWED_ORIGINS` incomplète | formulaire : « Cross-origin writes are not allowed » | ajouter l'URL exacte (`https://`, sans `/` final) → redéployer le Worker |
| MX non recopiés | **e-mails perdus** | revenir à OXA, noter les MX, les ajouter chez Cloudflare |

---

# Où en es-tu ?

| Étape | État |
|---|---|
| 1 — Domaine chez Cloudflare | ☐ |
| 2 — Base de données | ☐ |
| 3 — API sur `api.cmcbavocat.tn` | ☐ |
| 4 — Admin protégée | ☐ |
| 5 — Site sur Pages | ☐ |
| 6 — Site sur le domaine | ☐ |
| 7 — Recette | ☐ |

Si tu bloques, dis-moi **le numéro de l'étape** et **le message exact** : on reprend là.
