# CMCB sur Cloudflare Pages + API VPS + Gmail SMTP

Objectif : **site public gratuit et illimité sur Cloudflare Pages**, API + base + e-mails sur un petit VPS, le tout derrière le domaine `cmcbavocat.tn`.

```
                    ┌──────────────────────────────┐
   cmcbavocat.tn →  │  Cloudflare Pages (gratuit)  │  SPA statique, bande passante illimitée
                    └──────────────┬───────────────┘
                                   │  fetch() cross-origin + cookie
                    api.cmcbavocat.tn  (même site ⇒ cookie 1st-party)
                                   │
                    ┌──────────────▼───────────────┐
                    │  VPS 1 vCPU / 1 Go           │  Express + SQLite + /media
                    │  systemd + nginx + Let's Enc │  Gmail SMTP (nodemailer)
                    └──────────────────────────────┘
```

## Pourquoi cette architecture

Cloudflare Pages ne peut pas exécuter ce serveur :

| Contrainte Cloudflare | Conséquence ici |
|---|---|
| Functions = Workers Free, **10 ms de CPU** | `scrypt` (N=32768) ≈ 60–100 ms ⇒ **login admin impossible** |
| Workers Paid 5 $/mois | lève la limite CPU, mais… |
| Pas de socket TCP | obligation de réécrire les 22 requêtes Postgres → **D1/SQLite** |
| Express/helmet/cookie | incompatibles Workers → réécriture en Hono |
| Aucun envoi d'e-mail | or c'est le cœur du formulaire de contact |

Le VPS à ~3 €/mois est donc le seul endroit où **Gmail SMTP + SQLite + Express** tournent sans réécriture. Cloudflare Pages garde la partie qui coûte cher en bande passante : le site statique. Total réel : **~3 €/mois**, sans filigrane.

---

## Étape 1 — Cloudflare Pages (le site)

### 1.1 Créer le projet

1. `dash.cloudflare.com` → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**.
2. Autoriser GitHub, choisir le dépôt `rayenheni/cm`.
3. Renseigner :

| Champ | Valeur |
|---|---|
| Project name | `cmcb` |
| Production branch | `main` |
| Framework preset | `None` |
| Build command | `npm run build:pages` |
| Build output directory | `dist` |

4. **Environment variables** (Production) :

```
NODE_VERSION = 22
VITE_API_BASE = https://api.cmcbavocat.tn
```

`VITE_API_BASE` est gravé dans le bundle au build : **il faut relancer un déploiement** si l'URL de l'API change.

5. **Save and Deploy**. Le build prend ~2 min (`✓ built in 2.12s` en local).
6. Le site est en ligne sur `cmcb.pages.dev`.

> Tous les fichiers du déploiement sont dans `deploy/cloudflare/` :
> `pages.toml` (équivalent de `netlify.toml`), `_redirects`, `static/`.

### 1.2 En-têtes de sécurité et SPA

Déjà gérés par le build :
- `deploy/cloudflare/_redirects` est copié dans `dist/` par `npm run build:pages` ;
- la CSP et le cache des assets sont dans `pages.toml` — **si vous passez par Git**, ajoutez aussi un `_headers` dans `deploy/cloudflare/static/` si vous voulez les même en-têtes hors Netlify-format (Cloudflare lit `_headers`, pas `pages.toml` pour les en-têtes).

> ⚠️ `pages.toml` n'est **pas** lu par Cloudflare Pages (c'est un format Netlify-like, gardé ici comme documentation et pour un futur `wrangler pages deploy`). En déploiement Git, ce sont **`_redirects`** et **`_headers`** dans le dossier publié qui comptent.

Créez donc `deploy/cloudflare/static/_headers` (déjà fourni) — il est copié dans `dist/` par le build.

### 1.3 Domaine

1. Cloudflare Pages → projet → **Custom domains** → **Set up a custom domain**.
2. `cmcbavocat.tn` puis `www.cmcbavocat.tn`.
3. Si le domaine est déjà chez Cloudflare (nameservers `*.ns.cloudflare.com`) : record **CNAME `@` → `cmcb.pages.dev`** (ou AAAA fourni). Sinon, changez les nameservers chez le registraire (`.tn` : registrar local, propagation 24–48 h).
4. **SSL/TLS → Overview → Full (strict)** ; activer **Always Use HTTPS** et **Automatic HTTPS Rewrites**.
5. **Rules → Redirect Rules** : `www.cmcbavocat.tn/*` → `https://cmcbavocat.tn/$1` (301).

---

## Étape 2 — Le VPS (API + base + e-mails)

### 2.1 Commander

OVH VPS Starter / Hetzner CX22 / Scaleway DEV1-S — **Ubuntu 24.04**, 1 vCPU, 1 Go de RAM, IP publique. (~3–6 €/mois.)

### 2.2 Installer

```bash
# sur le VPS
apt-get update && apt-get install -y git
git clone https://github.com/rayenheni/cm.git /opt/cmcb
cd /opt/cmcb
cp .env.example .env
nano .env          # voir 2.3
bash deploy/cloudflare/installer-api.sh
```

Le script installe Node 22, nginx, crée l'utilisateur `cmcb`, compile, enregistre le service systemd `cmcb-api` et l'active.

### 2.3 `.env` complet

```sh
NODE_ENV=production
PORT=5173

DATABASE_PATH=/opt/cmcb/data/cmcb.sqlite
MEDIA_PATH=/opt/cmcb/data/media

# Le site public (la SPA sur Pages) — c'est la seule origine autorisée à écrire.
APP_ORIGIN=https://cmcbavocat.tn
API_ORIGINS=https://cmcbavocat.tn

# Cette machine ne sert QUE l'API et /media.
SERVE_STATIC=false
TRUST_PROXY=1

# SPA et API sur le même domaine enregistrable → SameSite=Strict reste acceptable,
# le cookie est first-party. (Choisissez `none` seulement si les deux sont sur des
# domaines différents : pages.dev + autre domaine.)
SESSION_COOKIE_SAMESITE=strict

ADMIN_EMAIL=maitrechaimabhiri@gmail.com
ADMIN_PASSWORD=...   # supprimer cette ligne après npm run admin:create

# --- Gmail SMTP ---
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=maitrechaimabhiri@gmail.com
SMTP_PASS=            # mot de passe d'application, 16 caractères sans espaces
SMTP_FROM=CMCB <maitrechaimabhiri@gmail.com>
NOTIFICATION_EMAIL=maitrechaimabhiri@gmail.com
```

Créer l'administrateur une seule fois :

```bash
cd /opt/cmcb && set -a && . ./.env && set +a && npm run admin:create
```

Puis **supprimer `ADMIN_PASSWORD` du `.env`** et `systemctl restart cmcb-api`.

### 2.4 DNS + certificat

| Type | Nom | Contenu | Proxy |
|---|---|---|---|
| A | `api` | IP du VPS | 🟠 Proxied (recommandé) |

```bash
certbot --nginx -d api.cmcbavocat.tn
```

> Si le nuage est orange, certbot doit utiliser la **validation DNS** (`certbot -a dns-cloudflare`), sinon le challenge HTTP est intercepté par Cloudflare. Astuce simple : passer le record en **DNS only** le temps du renouvellement.

### 2.5 Vérifier

```bash
curl -s https://api.cmcbavocat.tn/api/health
journalctl -u cmcb-api -f
```

---

## Étape 3 — Gmail SMTP

1. Compte Google → **Sécurité** → activer la **validation en 2 étapes**.
2. `https://myaccount.google.com/apppasswords` → créer un mot de passe pour « Autre » → `CMCB`.
3. Copier les **16 caractères sans espaces** dans `SMTP_PASS`.
4. `systemctl restart cmcb-api`.

### ⚠️ Gmail réécrit l'expéditeur

Gmail **remplace toujours le `From`** par le compte authentifié. `SMTP_FROM=contact@cmcbavocat.tn` affichera `maitrechaimabhiri@gmail.com` chez le destinataire. C'est pourquoi le `.env` ci-dessus met l'adresse Gmail en `From`.

Pour un expéditeur au nom du cabinet, deux options sans toucher au code :

| Option | Coût | Ce qui change |
|---|---|---|
| Google Workspace sur le domaine | 7 €/mois | `SMTP_USER=contact@cmcbavocat.tn`, SPF/DKIM gérés par Google |
| **Brevo** (relais) | gratuit, 300 mails/jour | `SMTP_HOST=smtp-relay.brevo.com`, port 587, identifiants Brevo, `From` = adresse vérifiée |

Limite Gmail : ~500 destinataires/jour — largement suffisant ici. Risque : délivrabilité moyenne sans DKIM du domaine, et suspension possible du compte en cas de volume anormal (ce qui couperait aussi la boîte de réception de l'avocate).

### Comment vérifier l'envoi

Admin → **Réservations** : chaque demande porte l'état des deux messages.

| Badge | Sens |
|---|---|
| `E-mail envoyé` | parti |
| `En attente` | en file, réessai auto (8 tentatives, backoff jusqu'à 1 h) |
| `Échec e-mail` | 8 échecs → bouton **Réessayer** |

Cause n°1 d'échec : mot de passe Google normal au lieu du mot de passe d'application, ou `SMTP_SECURE=true` sur le port 587.

---

## Étape 4 — Sauvegardes (à ne pas zapper)

```bash
# /etc/cron.daily/cmcb-backup
#!/bin/sh
cd /opt/cmcb && npm run db:backup
tar czf /var/backups/cmcb-media-$(date +\%F).tar.gz /opt/cmcb/data/media
find /var/backups -name 'cmcb-*' -mtime +30 -delete
```

SQLite est un simple fichier : `data/cmcb.sqlite` + `data/media/` suffisent à tout reconstruire.

---

## Étape 5 — Coûts et limites

| Poste | Coût | Limite utile |
|---|---|---|
| Cloudflare Pages | 0 € | 500 builds/mois, 100 Go de bande passante… en réalité **illimité** en statique |
| VPS | ~3–6 €/mois | des milliers de visites/jour sans effort |
| Certificat | 0 € | Let's Encrypt, renouvellement auto |
| Gmail SMTP | 0 € | ~500 destinataires/jour |
| Domaine `.tn` | ~30–60 DT/an | selon le registraire |

**Total : ~40–70 €/an**, sans filigrane, avec admin, e-mails et domaine propre.

---

## Dépannage

| Symptôme | Cause probable |
|---|---|
| `Le serveur est indisponible` sur le site | `VITE_API_BASE` absent → rebuild Pages avec la variable |
| `Cross-origin writes are not allowed` | `API_ORIGINS` ne contient pas l'origine exacte (`https://`, sans `/` final) |
| Login OK puis 401 au rechargement | cookie refusé : vérifier que les deux sont sur `cmcbavocat.tn`, sinon `SESSION_COOKIE_SAMESITE=none` |
| Images admin cassées | `img-src` de la CSP doit inclure `https:` (déjà le cas) et `/media/` être servi par l'API |
| CORS bloqué par le navigateur | l'API doit renvoyer `Access-Control-Allow-Origin: https://cmcbavocat.tn` — tester `curl -I` avec `-H "Origin: ..."` |
| E-mails non partis | `journalctl -u cmcb-api` puis bouton **Réessayer** dans l'admin |

---

## Ce qui fonctionne, ce qui manque

✅ Pages publiques, articles, SEO, images éditables, formulaire, suivi de demande, admin, Gmail SMTP, domaine.
⚠️ Les PDF/images d'articles supprimés restent dans `data/media/orphans` jusqu'au prochain nettoyage (`orphanMediaNames`).

## Voir aussi

- `deploy/cloudflare/pages.toml` — réglages du projet (documentation)
- `deploy/cloudflare/_redirects` — règle SPA
- `deploy/cloudflare/static/_headers` — CSP et cache
- `deploy/cloudflare/cmcb-api.service` — unité systemd
- `deploy/cloudflare/nginx-api.conf` — reverse proxy + TLS
- `deploy/cloudflare/installer-api.sh` — installation scriptée
