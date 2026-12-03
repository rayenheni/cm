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
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
