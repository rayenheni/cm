import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, mediaUrl } from "@/lib/api";
import type { SiteImageKey } from "@/lib/api-types";
import homePortrait from "@/assets/portrait-accueil-v2.webp";
import homePortrait960 from "@/assets/portrait-accueil-960.webp";
import homePortrait640 from "@/assets/portrait-accueil-640.webp";
import cabinetPortrait from "@/assets/portrait-cabinet.webp";
import monogramAsset from "@/assets/cmcb-monogram.png";
import monogram145 from "@/assets/cmcb-monogram-145.webp";
import { IMAGES } from "@/data/content";

/**
 * Identity images (portraits, monogram, library) that the firm can replace from the admin.
 * Bundled files are the defaults; a stored value overrides them once uploaded.
 */
const DEFAULTS: Record<SiteImageKey, string> = {
  portraitHome: homePortrait,
  portraitCabinet: cabinetPortrait,
  monogram: monogramAsset,
  heroLibrary: IMAGES.library,
};

/**
 * Variantes d'affichage des images embarquées.
 *
 * La photo d'accueil pèse 197 Kio en 1536 px, alors qu'elle s'affiche sur 721 px
 * (mesuré par Lighthouse) : deux tailles intermédiaires évitent d'envoyer quatre fois
 * les pixels nécessaires sur un téléphone. Les `srcset` ne s'appliquent qu'aux images
 * livrées avec le site ; une image téléversée depuis l'administration garde son URL.
 */
const SRCSETS: Partial<Record<SiteImageKey, string>> = {
  portraitHome: `${homePortrait640} 640w, ${homePortrait960} 960w, ${homePortrait} 1536w`,
  monogram: `${monogram145} 145w, ${monogramAsset} 290w`,
};

const SIZES: Partial<Record<SiteImageKey, string>> = {
  // Le portrait occupe toute la colonne droite sur grand écran, la largeur du mobile en dessous.
  portraitHome: "(min-width: 1024px) 46vw, 100vw",
  monogram: "44px",
};

export interface SiteImages {
  url: (key: SiteImageKey) => string;
  /** Variantes de largeur, à passer à `srcSet` ; `undefined` si l'image n'en a pas. */
  srcSet: (key: SiteImageKey) => string | undefined;
  sizes: (key: SiteImageKey) => string | undefined;
  alt: (key: SiteImageKey, fallback: string) => string;
  /** Replaces one entry in memory after a successful admin update. */
  apply: (key: SiteImageKey, image: { url: string; alt: string }) => void;
}

const SiteImagesContext = createContext<SiteImages>({
  url: (key) => DEFAULTS[key],
  srcSet: (key) => SRCSETS[key],
  sizes: (key) => SIZES[key],
  alt: (_key, fallback) => fallback,
  apply: () => undefined,
});

export function SiteImagesProvider({ children }: { children: ReactNode }) {
  const [overrides, setOverrides] = useState<Partial<Record<SiteImageKey, { url: string; alt: string }>>>({});

  useEffect(() => {
    const controller = new AbortController();
    // A failed request must not block the page: the bundled defaults are always usable.
    api<{ images: Record<SiteImageKey, { url: string; alt: string }> }>("/site-images", { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setOverrides(data.images); })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  const url = useCallback((key: SiteImageKey) => mediaUrl(overrides[key]?.url || DEFAULTS[key]), [overrides]);
  const alt = useCallback((key: SiteImageKey, fallback: string) => overrides[key]?.alt || fallback, [overrides]);
  const apply = useCallback((key: SiteImageKey, image: { url: string; alt: string }) => {
    setOverrides((current) => ({ ...current, [key]: image }));
  }, []);

  // Une image remplacée depuis l'administration n'a qu'une seule taille : pas de `srcset`.
  const srcSet = useCallback(
    (key: SiteImageKey) => (overrides[key] ? undefined : SRCSETS[key]),
    [overrides],
  );
  const sizes = useCallback(
    (key: SiteImageKey) => (overrides[key] ? undefined : SIZES[key]),
    [overrides],
  );

  return (
    <SiteImagesContext.Provider value={{ url, alt, apply, srcSet, sizes }}>
      {children}
    </SiteImagesContext.Provider>
  );
}

export function useSiteImages() {
  return useContext(SiteImagesContext);
}
