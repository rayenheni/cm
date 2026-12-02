/**
 * Copie les en-têtes dans dist/ en écrivant une CSP qui autorise l'API réellement
 * utilisée (VITE_API_BASE). Sans cela, une API sur *.workers.dev était bloquée par
 * `connect-src`, et le site affichait « Le serveur est indisponible ».
 */
import { readFileSync, writeFileSync } from 'node:fs';

const apiOrigin = (process.env.VITE_API_BASE ?? '').replace(/\/+$/, '');
const headers = readFileSync('deploy/cloudflare/static/_headers', 'utf8');
const connectSrc = `connect-src 'self'${apiOrigin ? ` ${apiOrigin}` : ''}`;
const written = headers.replace(/connect-src[^;]*/, connectSrc);
writeFileSync('dist/_headers', written, 'utf8');
console.log(`dist/_headers écrit — ${connectSrc}`);
