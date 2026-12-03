import { useEffect } from "react";
import { useLang } from "@/i18n";
import { useRoute } from "@/router";
import {
  SITE,
  urlLangue,
  jsonLdCabinet,
  jsonLdFilAriane,
  entreePour,
  estNonIndexable,
  CABINET,
} from "@/lib/seo-data";

/**
 * Pose les balises SEO de la vue courante : `title`, description, `canonical`,
 * `hreflang`, Open Graph et données structurées JSON-LD.
 *
 * Les données (titres, descriptions, JSON-LD) vivent dans `src/lib/seo-data.ts`, partagé
 * avec `scripts/prerendre.mjs` : le HTML prérendu et la page affichée ne peuvent pas
 * diverger.
 */

export { SITE, urlLangue, jsonLdArticle, jsonLdFaq, jsonLdCabinet, jsonLdFilAriane, ROUTES_SEO, entreePour, estNonIndexable } from "@/lib/seo-data";

function baliseMeta(nom: string, attribut: "name" | "property", valeur: string) {
  const selecteur = `meta[${attribut}="${nom}"]`;
  let element = document.head.querySelector<HTMLMetaElement>(selecteur);
  if (!element) {
    element = document.createElement("meta");
    element.setAttribute(attribut, nom);
    document.head.appendChild(element);
  }
  element.setAttribute("content", valeur);
}

function lien(rel: string, href: string, hreflang?: string, cle?: string) {
  const selecteur = cle ? `link[data-seo="${cle}"]` : `link[rel="${rel}"]`;
  let element = document.head.querySelector<HTMLLinkElement>(selecteur);
  if (!element) {
    element = document.createElement("link");
    element.rel = rel;
    if (cle) element.dataset.seo = cle;
    document.head.appendChild(element);
  }
  element.href = href;
  if (hreflang) element.hreflang = hreflang;
}

function ecrireJsonLd(blocs: object[]) {
  document.getElementById("seo-jsonld")?.remove();
  const script = document.createElement("script");
  script.id = "seo-jsonld";
  script.type = "application/ld+json";
  script.textContent = JSON.stringify({ "@context": "https://schema.org", "@graph": blocs });
  document.head.appendChild(script);
}

export interface OptionsSeo {
  /** Remplace le titre calculé depuis la route (fiche article, page d'erreur). */
  titre?: string;
  description?: string;
  /** Type Open Graph : `article` pour un billet, `website` sinon. */
  type?: "website" | "article";
  /** Blocs JSON-LD supplémentaires (Article, FAQPage). */
  donnees?: object[];
  /** Libellé du dernier niveau du fil d'Ariane. */
  filAriane?: string;
  /** Force l'exclusion des moteurs (page introuvable, suivi, administration). */
  noindex?: boolean;
}

/**
 * Le site est une SPA : ces balises sont posées après chargement. Google les voit
 * (il exécute le JavaScript) ; les autres robots se contentent du `sitemap.xml`
 * et du HTML prérendu écrit par `scripts/prerendre.mjs`.
 */
export function useSeo(options: OptionsSeo = {}) {
  const route = useRoute();
  const { lang } = useLang();
  const { titre, description, type, donnees, filAriane, noindex } = options;

  useEffect(() => {
    const chemin = route.path;
    const bloque = noindex === true || estNonIndexable(chemin);
    const entree = entreePour(chemin);

    if (!entree && !titre) {
      // Page inconnue : ne jamais laisser Google indexer une coquille vide.
      baliseMeta("robots", "name", "noindex, follow");
      return;
    }

    const titrePage = titre ?? entree!.title[lang];
    const descriptionPage = description ?? entree!.description[lang];
    const canonique = `${SITE}${urlLangue(chemin, lang)}`;

    baliseMeta("robots", "name", bloque ? "noindex, nofollow" : "index, follow, max-image-preview:large");
    document.title = titrePage;
    document.documentElement.lang = lang;
    baliseMeta("description", "name", descriptionPage);
    baliseMeta("og:title", "property", titrePage);
    baliseMeta("og:description", "property", descriptionPage);
    baliseMeta("og:url", "property", canonique);
    baliseMeta("og:type", "property", type ?? "website");
    baliseMeta("og:locale", "property", lang === "ar" ? "ar_TN" : lang === "en" ? "en_US" : "fr_FR");
    baliseMeta("twitter:title", "name", titrePage);
    baliseMeta("twitter:description", "name", descriptionPage);
    baliseMeta("twitter:card", "name", "summary_large_image");

    if (!bloque) {
      lien("canonical", canonique);
      // Chaque langue a sa propre URL : Google sert alors la bonne à chaque visiteur.
      for (const [code, valeur] of [
        ["fr", chemin],
        ["ar", urlLangue(chemin, "ar")],
        ["en", urlLangue(chemin, "en")],
        ["x-default", chemin],
      ] as [string, string][]) {
        lien("alternate", `${SITE}${valeur}`, code, `hreflang-${code}`);
      }
    }

    const blocs: object[] = [jsonLdCabinet(CABINET)];
    if (chemin !== "/") blocs.push(jsonLdFilAriane(chemin, filAriane ?? titrePage.split(" — ")[0]));
    if (donnees?.length) blocs.push(...donnees);
    ecrireJsonLd(blocs);
  }, [route.path, route.query, lang, titre, description, type, filAriane, noindex, donnees]);
}

export default useSeo;
