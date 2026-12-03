/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Empty = same-origin API; set to e.g. https://api.cmcbavocat.tn for a split deployment. */
  readonly VITE_API_BASE?: string;
  /**
   * Origin à utiliser pour les seuls appels d'administration. Il diffère de
   * VITE_API_BASE quand l'admin passe par une adresse protégée par Cloudflare Access
   * (ex. https://api-admin.<domaine>) : le site public garde l'adresse non protégée.
   */
  readonly VITE_ADMIN_API_BASE?: string;
  /**
   * `access` : l'identité est déléguée à Cloudflare Access (aucun mot de passe).
   * Toute autre valeur (ou absente) : connexion e-mail + mot de passe sur D1.
   */
  readonly VITE_ADMIN_MODE?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
