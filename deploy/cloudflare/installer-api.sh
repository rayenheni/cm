#!/usr/bin/env bash
# CMCB — installation de l'API sur un VPS Ubuntu 24.04 (1 vCPU / 1 Go suffit).
# Usage : sudo bash deploy/cloudflare/installer-api.sh
# Le dépôt doit être présent dans /opt/cmcb (git clone ...).
set -euo pipefail

APP_DIR=/opt/cmcb
APP_USER=cmcb

echo "==> 1/7 Paquets système"
apt-get update -qq
apt-get install -y -qq curl git nginx ca-certificates

echo "==> 2/7 Node.js 22"
if ! command -v node >/dev/null || [ "$(node -v | cut -d. -f1 | tr -d v)" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y -qq nodejs
fi
node -v

echo "==> 3/7 Utilisateur système sans shell"
id -u "$APP_USER" >/dev/null 2>&1 || useradd --system --home "$APP_DIR" --shell /usr/sbin/nologin "$APP_USER"

echo "==> 4/7 Dépendances et compilation"
cd "$APP_DIR"
[ -f .env ] || { echo "ERREUR : créez /opt/cmcb/.env avant de continuer (voir .env.example)."; exit 1; }
npm ci
npm run build
mkdir -p data/media
chown -R "$APP_USER:$APP_USER" "$APP_DIR/data"
chmod 600 "$APP_DIR/.env"

echo "==> 5/7 Compte administrateur (une seule fois)"
if ! sudo -u "$APP_USER" node -e "process.exit(0)" 2>/dev/null; then :; fi
set -a; . ./.env; set +a
sudo -u "$APP_USER" env $(grep -v '^#' .env | grep -E '^(ADMIN_EMAIL|ADMIN_PASSWORD|DATABASE_PATH)=' | xargs) \
  npm run admin:create || echo "(compte déjà créé ou ADMIN_PASSWORD absent — ignorez ce message)"

echo "==> 6/7 Service systemd"
install -m 644 deploy/cloudflare/cmcb-api.service /etc/systemd/system/cmcb-api.service
systemctl daemon-reload
systemctl enable --now cmcb-api
sleep 2
systemctl --no-pager --lines=5 status cmcb-api || true

echo "==> 7/7 Nginx (à adapter : nom de domaine + certificat)"
install -m 644 deploy/cloudflare/nginx-api.conf /etc/nginx/sites-available/cmcb-api
ln -sf /etc/nginx/sites-available/cmcb-api /etc/nginx/sites-enabled/cmcb-api
nginx -t
systemctl reload nginx

cat <<'MESSAGE'

Installation terminée. Vérifications :

  curl -s http://127.0.0.1:5173/api/health
  journalctl -u cmcb-api -n 20 --no-pager

Il reste à faire manuellement :
  1. DNS : record A  api.cmcbavocat.tn → IP du VPS (nuage orange activé)
  2. Certificat : certbot --nginx -d api.cmcbavocat.tn
  3. .env : APP_ORIGIN=https://cmcbavocat.tn
           API_ORIGINS=https://cmcbavocat.tn
           TRUST_PROXY=1
           SERVE_STATIC=false
           SESSION_COOKIE_SAMESITE=none
  4. Sauvegardes : npm run db:backup (cron quotidien) + copie de data/media
MESSAGE
