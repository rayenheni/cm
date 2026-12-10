/**
 * Écrit `dist/_headers` avec une CSP qui autorise les API réellement utilisées.
 *
 * Deux origins sont possibles : `VITE_API_BASE` (site public) et
 * `VITE_ADMIN_API_BASE` (administration, derrière Cloudflare Access). Oublier la
 * seconde bloquait tous les appels `/api/admin` et `/api/auth/*` par `connect-src`,
 * alors même que le Worker et Access fonctionnaient — le navigateur refusait la
 * requête avant de l'envoyer.
 *
 * Sans variable définie, la CSP reste permissive (`https:`) : mieux vaut autoriser
 * trop que casser le site pour une variable oubliée dans le tableau de bord.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const normalize = (value) => (value ?? '').trim().replace(/\/+$/, '');

// `api-admin.<domaine>` est ignoré : cette adresse n'existe plus (route retirée de
// wrangler.toml). La garder dans la CSP ne servirait qu'à perpétuer l'erreur.
const origins = [normalize(process.env.VITE_API_BASE), normalize(process.env.VITE_ADMIN_API_BASE)]
  .filter(Boolean)
  .filter((origin) => !/\/\/api-admin\./.test(origin))
  // Dédoublonne : les deux variables pointent souvent vers la même origin en local.
  .filter((origin, index, all) => all.indexOf(origin) === index);

const connectSrc = origins.length
  ? `connect-src 'self' ${origins.join(' ')}`
  : "connect-src 'self' https:";

const headers = readFileSync('deploy/cloudflare/static/_headers', 'utf8');
const written = headers.replace(/connect-src[^;]*/, connectSrc);
writeFileSync('dist/_headers', written, 'utf8');
console.log(`dist/_headers écrit — ${connectSrc}`);
