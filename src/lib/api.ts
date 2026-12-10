import type { ApiErrorBody } from './api-types';
export class ApiError extends Error {
  constructor(message: string, public status: number, public code: string, public fields?: Record<string, string>) { super(message); }
}
/**
 * Set at build time for split deployments (SPA on a CDN, API on api.<domain>).
 * Empty means same origin: the Express server, Vite dev and Netlify all use that.
 */
export const API_BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/+$/, '');
/**
 * Origin des appels d'administration.
 *
 * Elle suit désormais `VITE_API_BASE` : le Worker sert à la fois le site public et
 * l'administration, et Cloudflare Access n'est plus utilisé (un formulaire
 * e-mail + mot de passe l'a remplacé).
 *
 * `VITE_ADMIN_API_BASE` reste lue, mais seulement si elle est définie ET ne pointe
 * pas vers `api-admin.<domaine>` : une valeur oubliée dans les variables du projet
 * Cloudflare envoyait l'administration vers un sous-domaine qui renvoyait vers
 * Access, et l'écran de connexion affichait « le serveur n'a pas répondu ».
 */
const adminOverride = (import.meta.env.VITE_ADMIN_API_BASE ?? '').replace(/\/+$/, '');
const adminOverrideUsable = adminOverride !== '' && !/\/\/api-admin\./.test(adminOverride);
export const ADMIN_API_BASE = adminOverrideUsable ? adminOverride : API_BASE;

/**
 * La connexion se fait par défaut avec une adresse e-mail et un mot de passe
 * stockés dans D1. Mettre `VITE_ADMIN_MODE=access` pour déléguer l'identité à
 * Cloudflare Access (aucun formulaire, écran Cloudflare à la place).
 */
export const ADMIN_USES_ACCESS = import.meta.env.VITE_ADMIN_MODE === 'access';
/** Vrai si la requête touche une route réservée à l'administration. */
const isAdminPath = (path: string): boolean =>
  path.startsWith('/admin')
  || path.startsWith('/auth/session')
  || path.startsWith('/auth/login')
  || path.startsWith('/auth/logout')
  || path.startsWith('/auth/password');
/** Absolute URL for an uploaded file (/media/…) served by the API host. */
export function mediaUrl(path: string): string {
  return path.startsWith('/media/') ? `${API_BASE}${path}` : path;
}
let csrfToken: string | null = null;
let sessionToken: string | null = null;
export function setSessionToken(token: string | null): void { sessionToken = token; }
export function clearSession(): void { csrfToken = null; sessionToken = null; }
export function isEmbeddedPreview(): boolean { try { return window.self !== window.top; } catch { return true; } }
export function setCsrfToken(token: string | null): void { csrfToken = token; }
export async function api<T>(path: string, options: { method?: string; body?: unknown; headers?: Record<string, string>; signal?: AbortSignal } = {}): Promise<T> {
  const method = options.method ?? 'GET';
  // L'écran d'admin doit lire la session sur l'origin qui porte l'identité
  // Cloudflare Access : seule cette adresse reçoit le jeton. Un 401 y est normal
  // quand aucune session n'existe, et c'est ce qui déclenche l'écran de connexion.
  const base = isAdminPath(path) ? ADMIN_API_BASE : API_BASE;
  let response: Response;
  try {
    response = await fetch(`${base}/api${path}`, {
      // Split deployment: session cookies are cross-site but first-party to the API host.
      method, credentials: base ? 'include' : 'same-origin', cache: 'no-store', signal: options.signal,
      headers: { ...(sessionToken ? { Authorization: `Bearer ${sessionToken}`, 'X-CMCB-Session': sessionToken } : {}), ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(method !== 'GET' && csrfToken ? { 'X-CSRF-Token': csrfToken } : {}), ...options.headers },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch (error) {
    // Requête annulée : ce n'est pas une panne. `AbortError` est le cas standard,
    // mais un abandon pendant la poignée de main TLS remonte parfois comme
    // `TypeError: NetworkError when attempting to fetch resource` (Firefox). Sans
    // ce test, une simple annulation affichait « le serveur n'a pas répondu ».
    if (options.signal?.aborted) throw new ApiError('Requête annulée.', 499, 'ABORTED');
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    // Message volontairement explicite : il donne l'adresse réellement appelée.
    // Sans elle, un blocage CORS (mauvaise origine autorisée sur le Worker) et une
    // vraie coupure réseau produisent le même écran, impossible à distinguer.
    const cible = `${base}/api${path}`;
    throw new ApiError(
      base
        ? `Le serveur ${base} n'a pas répondu. La connexion est peut-être bloquée par le navigateur (adresse non autorisée côté API). Détail technique : ${cible}`
        : `Le serveur n'a pas répondu (adresse de l'API non configurée dans ce build). Détail technique : ${cible}`,
      0,
      'NETWORK_ERROR',
    );
  }
  const body = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    const error = (body as ApiErrorBody | null)?.error;
    if (response.status === 401 && path !== '/auth/login') { clearSession(); window.dispatchEvent(new Event('cmcb-session-expired')); }
    // `hint` décrit la correction à apporter (ex. Access non branché sur l'adresse) :
    // sans lui, l'admin n'affichait qu'un « Connexion requise » sans piste.
    const explained = [error?.message ?? 'La demande a échoué. Veuillez réessayer.', error?.hint].filter(Boolean).join(' ');
    throw new ApiError(explained, response.status, error?.code ?? 'REQUEST_FAILED', error?.fields);
  }
  return body as T;
}
export function errorMessage(error: unknown): string { return error instanceof Error ? error.message : 'Une erreur est survenue.'; }
