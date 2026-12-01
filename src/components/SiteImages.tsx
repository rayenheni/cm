import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, mediaUrl } from "@/lib/api";
import type { SiteImageKey } from "@/lib/api-types";
import homePortrait from "@/assets/portrait-accueil-v2.webp";
import cabinetPortrait from "@/assets/portrait-cabinet.webp";
import monogramAsset from "@/assets/cmcb-monogram.png";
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

export interface SiteImages {
  url: (key: SiteImageKey) => string;
  alt: (key: SiteImageKey, fallback: string) => string;
  /** Replaces one entry in memory after a successful admin update. */
  apply: (key: SiteImageKey, image: { url: string; alt: string }) => void;
}

const SiteImagesContext = createContext<SiteImages>({
  url: (key) => DEFAULTS[key],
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

  return <SiteImagesContext.Provider value={{ url, alt, apply }}>{children}</SiteImagesContext.Provider>;
}

export function useSiteImages() {
  return useContext(SiteImagesContext);
}
