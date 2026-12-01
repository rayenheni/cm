#!/usr/bin/env bash
# CMCB — préparation Cloudflare, guidée et idempotente.
#
#   bash deploy/cloudflare/preparer-cloudflare.sh
#
# Ce script ne déploie RIEN : il crée D1 et R2, applique le schéma, importe les
# articles et écrit le database_id dans wrangler.toml. Le déploiement reste une
# décision explicite (`npx wrangler deploy`), affichée à la fin.
set -euo pipefail
cd "$(dirname "$0")/../.."

step() { printf '\n\033[1;35m▸ %s\033[0m\n' "$1"; }
ok()   { printf '  \033[32mOK\033[0m %s\n' "$1"; }
warn() { printf '  \033[33m!/\033[0m %s\n' "$1"; }
die()  { printf '\n\033[31mERREUR: %s\033[0m\n' "$1"; exit 1; }

step "1/5 Vérifications"
command -v npx >/dev/null || die "npx introuvable : installe Node.js 22."
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
[ "$NODE_MAJOR" -ge 22 ] || die "Node.js 22+ requis (actuel : $(node -v))."
ok "Node $(node -v)"
[ -f wrangler.toml ] || die "wrangler.toml introuvable : lance ce script depuis le dépôt."
# `wrangler whoami` sort avec le code 0 même sans session : on inspecte sa sortie.
WHOAMI=$(npx wrangler whoami 2>&1 || true)
if printf '%s' "$WHOAMI" | grep -qi "not authenticated"; then
  warn "Non connecté à Cloudflare."
  echo "     Lance d'abord :  npx wrangler login"
  echo "     puis relance ce script."
  exit 1
fi
ok "Session Cloudflare active"

step "2/5 Base D1"
if grep -q "REMPLACER_PAR_L_ID_RENVOYE_PAR_D1_CREATE" wrangler.toml; then
  echo "  Création de la base « cmcb »…"
  OUT=$(npx wrangler d1 create cmcb 2>&1 || true)
  echo "$OUT" | grep -E "database_id|already exists" || true
  DB_ID=$(echo "$OUT" | grep -oE '"database_id" *= *"[^"]+"' | head -1 | sed 's/.*"\([^"]*\)"$/\1/')
  if [ -z "$DB_ID" ]; then
    # La base existe peut-être déjà : on la retrouve dans la liste.
    DB_ID=$(npx wrangler d1 list --json 2>/dev/null | tr ',' '\n' | grep -A0 -B0 'uuid' | head -1 | grep -oE '[0-9a-f-]{36}' || true)
  fi
  [ -n "$DB_ID" ] || die "database_id introuvable. Crée la base à la main : npx wrangler d1 create cmcb"
  # Remplacement portable (GNU sed et BSD sed).
  python3 - "$DB_ID" <<'PY'
import sys, pathlib
db_id = sys.argv[1]
p = pathlib.Path('wrangler.toml')
s = p.read_text().replace('REMPLACER_PAR_L_ID_RENVOYE_PAR_D1_CREATE', db_id)
p.write_text(s)
print(f"  database_id écrit : {db_id}")
PY
  ok "D1 prête"
else
  ok "database_id déjà renseigné"
fi

step "3/5 Stockage R2"
if npx wrangler r2 bucket list 2>/dev/null | grep -q "cmcb-media"; then
  ok "Bucket cmcb-media déjà présent"
else
  npx wrangler r2 bucket create cmcb-media >/dev/null && ok "Bucket cmcb-media créé"
fi

step "4/5 Schéma et articles"
npx wrangler d1 execute cmcb --remote --file=worker/schema.sql --yes >/dev/null
ok "Tables créées (sans outbox ni tables d'authentification)"
npm run seed:d1 >/dev/null 2>&1 && ok "Articles de départ importés"

COUNT=$(npx wrangler d1 execute cmcb --remote --json --command="SELECT COUNT(*) AS n FROM articles" 2>/dev/null \
  | grep -oE '"n": *[0-9]+' | grep -oE '[0-9]+' | head -1 || echo "?")
ok "Articles en base : $COUNT"

step "5/5 Il reste trois actions manuelles"
cat <<'FIN'

  1. ORIGINES AUTORISÉES  (wrangler.toml, section [vars])
     ALLOWED_ORIGINS doit contenir l'URL exacte du site, par exemple :
       "https://cmcbavocat.tn,https://www.cmcbavocat.tn,https://cmcb.pages.dev"

  2. CLOUDFLARE ACCESS  (obligatoire : sans lui, l'admin est ouvert à tous)
     dash.cloudflare.com → Zero Trust → Access → Applications → Add
     Self-hosted sur le domaine de l'API, chemin « api »
     Politique Allow → l'e-mail de Maître Bhiri.
     Puis :
       npx wrangler secret put ACCESS_TEAM_DOMAIN
       npx wrangler secret put ACCESS_AUD
       npx wrangler secret put ACCESS_SUB_SHA256

  3. DÉPLOIEMENT
       npx wrangler deploy

  Détail de chaque étape, y compris le branchement du domaine :
  deploy/cloudflare/GUIDE-COMPLET-MISE-EN-LIGNE.md

FIN
