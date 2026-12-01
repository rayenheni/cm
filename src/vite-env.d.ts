/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Empty = same-origin API; set to e.g. https://api.cmcbavocat.tn for a split deployment. */
  readonly VITE_API_BASE?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
