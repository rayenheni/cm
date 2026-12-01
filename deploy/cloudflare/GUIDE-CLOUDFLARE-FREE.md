# CMCB — 100 % Cloudflare, gratuit, sans e-mail

Objectif : site **et** API chez Cloudflare, **0 €**, base D1, images R2, admin protégé par Cloudflare Access. L'envoi d'e-mails est retiré du produit (décision explicite) : les demandes de consultation restent enregistrées dans l'admin et consultables par le client via sa référence de suivi.

```
cmcbavocat.tn      →  Cloudflare Pages        (SPA statique, bande passante illimitée)
api.cmcbavocat.tn  →  Cloudflare Worker       (router maison, ~10 ms de CPU)
                        ├── D1    : articles, demandes, images du site, statistiques
                        ├── R2    : images téléversées (/media/…)
                        └── Access: identité de l'admin (gratuit ≤ 50 utilisateurs)
```

## Pourquoi ça tient dans le plan gratuit

Les seuls coûts CPU réels de cette API ont été mesurés :

| Opération | CPU mesuré | Budget 10 ms |
|---|---|---|
| Vérification JWT Access (RS256) | ~0,1 ms | ✅ |
| Sérialisation `/api/articles` (29 Ko réels) | 0,08 ms | ✅ |
| Routage + Zod + requête D1 | ~2–4 ms | ✅ |
| Calcul de référence de suivi | < 0,1 ms | ✅ |
| ~~scrypt (mot de passe)~~ | ~~95 ms~~ | ❌ **supprimé** |

`scrypt` disparaît parce qu'il n'y a plus de mot de passe applicatif : l'identité est portée par Cloudflare Access. C'est le seul changement qui rend le plan gratuit viable.

## Ce qui change par rapport à la version Express

| | Express + SQLite (VPS) | Worker + D1 + R2 |
|---|---|---|
| E-mails (accusé, notification, réponse) | oui | **retiré** |
| Mot de passe admin / page de login | oui | **Cloudflare Access** (Google, e-mail OTP) |
| Changer le mot de passe | oui | géré par Access (compte Google) |
| Base | `node:sqlite` | D1 |
| Images | `data/media/` | R2 |
| Articles, demandes, suivi, images du site, statistiques | oui | **oui, identique** |

Les endpoints `POST /api/admin/reservations/:id/reply` et `/retry` répondent `409 EMAILS_DISABLED` plutôt que d'échouer silencieusement.

## Étape 1 — Créer les ressources

```bash
npm ci
npx wrangler login                    # ouvre le navigateur, autorise le compte Cloudflare

npx wrangler d1 create cmcb
# → notez le database_id renvoyé et collez-le dans wrangler.toml

npx wrangler r2 bucket create cmcb-media

# Schéma (sans outbox ni tables d'authentification)
npx wrangler d1 execute cmcb --remote --file=worker/schema.sql

# Articles de départ
npm run seed:d1
```

## Étape 2 — Déployer l'API

```bash
# Remplacez REMPLACER_PAR_L_ID... dans wrangler.toml, puis :
npm run deploy:cf
```

Le Worker est publié sur `https://api.cmcbavocat.tn` (route `custom_domain = true`, le certificat est automatique). Vérification :

```bash
curl https://api.cmcbavocat.tn/api/health
curl "https://api.cmcbavocat.tn/api/articles?lang=fr" | head -c 200
```

## Étape 3 — Cloudflare Access (l'admin)

1. **Zero Trust** → *Access* → *Applications* → **Add an application** → **Self-hosted**.
2. Nom : `CMCB Admin`. Domaine : `api.cmcbavocat.tn`. Chemin : `api/admin` **et** `api/auth` (deux applications, ou une seule en incluant `/api/*` — les routes publiques restent sans risque).
3. Politique : **Allow** → *Include* → `Emails` → l'adresse de l'avocate.
4. Enregistrez, puis récupérez les deux valeurs :
   - **Application Audience (AUD) Tag** → `ACCESS_AUD`
   - **Team domain** (ex. `cmcb`) → `ACCESS_TEAM_DOMAIN`

5. Récupérez l'identifiant `sub` de l'avocate : connectez-vous une fois au domaine protégé, inspectez le JWT (`Cf-Access-Jwt-Assertion`) dans les outils de développement, ou utilisez `GET /cdn-cgi/access/get-identity`. Puis :

```bash
node -e "crypto.subtle.digest('SHA-256', new TextEncoder().encode('LE_SUB')).then(b => console.log(Buffer.from(b).toString('hex')))"
npx wrangler secret put ACCESS_SUB_SHA256   # collez l'empreinte
npx wrangler secret put ACCESS_AUD
npx wrangler secret put ACCESS_TEAM_DOMAIN
```

> L'empreinte du `sub` est une seconde barrière : même si l'AUD fuite, seule cette identité obtient les droits d'écriture. Vérifiable dans le code (`worker/index.ts`, `accessIdentity`).

6. L'admin s'ouvre alors sur `https://cmcbavocat.tn/#/admin` : Access intercepte la requête vers `api.*`, l'utilisateur s'authentifie chez Google, le Worker reçoit un JWT et le vérifie en ~0,1 ms.

## Étape 4 — Le site (Cloudflare Pages)

| Champ | Valeur |
|---|---|
| Build command | `npm run build:pages` |
| Build output directory | `dist` |
| Variable `NODE_VERSION` | `22` |
| Variable `VITE_API_BASE` | `https://api.cmcbavocat.tn` |

Puis **Custom domains** → `cmcbavocat.tn` et `www.cmcbavocat.tn`. `.tn` : le registraire local doit pointer les nameservers vers Cloudflare (24–48 h).

`VITE_API_BASE` est gravé dans le bundle : **relancez un déploiement** si l'URL de l'API change.

## Étape 5 — Finitions

- **SSL/TLS** → *Full (strict)*, **Always Use HTTPS**.
- **Redirect Rules** : `www.cmcbavocat.tn/*` → `https://cmcbavocat.tn/$1` (301).
- **R2 → Settings → Public access** : inutile, les images passent par le Worker (`/media/…`).

## Ce que l'admin affiche désormais

| Élément | Avant | Maintenant |
|---|---|---|
| Onglet Réservations | badges d'envoi, bouton Répondre | badges « E-mail non configuré », boutons masqués |
| Onglet Système | état SMTP | « E-mails désactivés », stockage `cloudflare-d1+r2` |
| Changement de mot de passe | formulaire | remplacé par le compte Access |

## Coûts et limites

| Ressource | Gratuit | Suffisant ? |
|---|---|---|
| Pages (statique) | bande passante illimitée, 500 builds/mois | largement |
| Workers | 100 000 requêtes/jour, 10 ms CPU | oui (mesuré ~2–4 ms) |
| D1 | 5 Go, 5 M lectures/jour | oui |
| R2 | 10 Go, 10 M lectures/mois, égress gratuit | oui |
| Access | 50 utilisateurs | oui |
| Domaine `.tn` | — | ~30–60 DT/an (seul coût) |

## Dépannage

| Symptôme | Cause |
|---|---|
| `401 UNAUTHENTICATED` sur `/api/admin` | requête hors Access : le domaine n'est pas couvert par l'application, ou `ACCESS_AUD` incorrect |
| Access s'ouvre mais écriture refusée | `ACCESS_SUB_SHA256` ne correspond pas au `sub` du compte |
| `ORIGIN_REJECTED` | `ALLOWED_ORIGINS` ne contient pas l'origine exacte (`https://`, sans `/` final) |
| `409 EMAILS_DISABLED` | normal : l'e-mailing est retiré |
| Images cassées | `VITE_API_BASE` absent du build Pages → rebuild |
| `Error 1102` | une requête dépasse 10 ms : vérifier qu'aucun code de hachage lourd n'a été réintroduit |

## Fichiers

| Fichier | Rôle |
|---|---|
| `worker/index.ts` | toute l'API (router, D1, R2, Access) |
| `worker/schema.sql` | schéma D1, sans les tables d'e-mail |
| `wrangler.toml` | bindings, routes, variables |
| `scripts/seed-d1.ts` | import des articles de départ |
| `tests/worker-d1.test.ts` | 22 tests sur un vrai runtime Workers (Miniflare) |
| `deploy/cloudflare/` | configuration Pages (`_redirects`, `_headers`) |

Les guides VPS et Netlify restent valables si tu reviens un jour sur la décision « sans e-mail » : `GUIDE-CLOUDFLARE.md` (VPS + Gmail SMTP) et `deploy/netlify/README.md`.
