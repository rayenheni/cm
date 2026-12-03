import {
  createContext,
  useContext,
  useEffect,
  useState,
  type AnchorHTMLAttributes,
  type MouseEvent,
} from "react";

export interface Route {
  path: string;
  segments: string[];
  query: URLSearchParams;
}

/**
 * Anciennes clés d'URL (`/#/accueil`, `/#/methode`) et chemins historiques.
 * Conservées pour que les liens déjà partagés continuent de fonctionner.
 */
const LEGACY: Record<string, string> = {
  accueil: "/",
  cabinet: "/cabinet",
  methode: "/cabinet",
  expertises: "/expertises",
  articles: "/articles",
  faq: "/faq",
  contact: "/contact",
};

/**
 * Les URL réelles (`/articles/mon-article`) sont indexables par Google, contrairement
 * aux fragments (`/#/articles/mon-article`) qui lui désignent toujours la page d'accueil.
 * Le routeur lit donc `pathname` et non `hash`.
 */
function normaliserChemin(pathname: string): string {
  let p = pathname.replace(/\/index\.html$/, "").replace(/\/+$/, "");
  if (!p) return "/";
  if (!p.startsWith("/")) p = `/${p}`;
  const segment = p.slice(1);
  if (!segment.includes("/") && LEGACY[segment]) return LEGACY[segment];
  return p;
}

/** Lecture de l’URL courante (exportée pour les tests). */
export function lireRouteInterne(): Route {
  const path = normaliserChemin(window.location.pathname);
  const segments = path.split("/").filter(Boolean);
  return { path, segments, query: new URLSearchParams(window.location.search) };
}

import type { Lang } from "@/lib/seo-data";

/** Variante d'URL par langue : `?lang=ar`, `?lang=en` (le français reste l'URL nue). */
export function urlLangue(pathname: string, langue: Lang): string {
  if (langue === "fr") return pathname;
  const separateur = pathname.includes("?") ? "&" : "?";
  return `${pathname}${separateur}lang=${langue}`;
}

/** URL complète d'une route, conservée pour les imports de liens (`?ref=`). */
export function urlDe(route: Route): string {
  const qs = route.query.toString();
  return qs ? `${route.path}?${qs}` : route.path;
}

/**
 * Convertit une ancienne URL `/#/articles/x` en `/articles/x` sans rechargement.
 * Appelée une seule fois avant le rendu (voir `main.tsx`).
 */
export function migrerAncienneUrl(): boolean {
  const hash = window.location.hash;
  if (!hash.startsWith("#/")) return false;
  const [chemin, requete = ""] = hash.slice(1).split("?");
  const path = normaliserChemin(chemin || "/");
  // `?lang=` déjà présent dans la barre d'adresse reste prioritaire.
  const params = new URLSearchParams(requete);
  const actuels = new URLSearchParams(window.location.search);
  for (const [cle, valeur] of actuels) if (!params.has(cle)) params.set(cle, valeur);
  const qs = params.toString();
  history.replaceState(null, "", path + (qs ? `?${qs}` : ""));
  return true;
}

/** Met à jour `?lang=` dans la barre d'adresse (utile pour le partage et le hreflang). */
export function mettreAJourLangueDansUrl(langue: string) {
  const params = new URLSearchParams(window.location.search);
  if (langue === "fr") params.delete("lang");
  else params.set("lang", langue);
  const qs = params.toString();
  const url = window.location.pathname + (qs ? `?${qs}` : "");
  if (url === window.location.pathname + window.location.search) return;
  history.replaceState(history.state, "", url);
}

let navigationGuard: (() => boolean) | null = null;
let derniereUrl = "";

/** Registers a guard for in-app navigation (for example an unsaved editor). */
export function setNavigationGuard(guard: (() => boolean) | null) {
  navigationGuard = guard;
}

export function confirmNavigation(): boolean {
  return navigationGuard ? navigationGuard() : true;
}

/** Abonnés notifiés après chaque `pushState` interne (le `popstate` natif ne suffit pas). */
const abonnes = new Set<() => void>();

function notifier() {
  for (const abonne of abonnes) abonne();
}

export function useBrowserRoute(): Route {
  const [route, setRoute] = useState<Route>(lireRouteInterne);

  useEffect(() => {
    derniereUrl = urlDe(lireRouteInterne());
    const appliquer = () => {
      derniereUrl = urlDe(lireRouteInterne());
      setRoute(lireRouteInterne());
    };
    const surPopState = () => {
      // Un formulaire modifié (éditeur d'article) annule le retour arrière.
      if (navigationGuard && !navigationGuard()) {
        history.pushState(history.state, "", derniereUrl);
        return;
      }
      appliquer();
    };
    window.addEventListener("popstate", surPopState);
    abonnes.add(appliquer);
    return () => {
      window.removeEventListener("popstate", surPopState);
      abonnes.delete(appliquer);
    };
  }, []);

  return route;
}

export const RouteContext = createContext<Route>({ path: "/", segments: [], query: new URLSearchParams() });

export function useRoute() {
  return useContext(RouteContext);
}

/**
 * Ancien point d'entrée de gestion du titre, conservé pour les pages qui l'appelaient.
 *
 * Il ne touche plus à `document.title` : `useSeo` (src/lib/seo.ts) est désormais la
 * seule source de vérité, sinon les deux se réécrivent mutuellement et le titre
 * affiché dans Google devient imprévisible.
 */
export function useDocumentTitle(_title?: string) {
  /* no-op volontaire — voir useSeo */
}

export function navigate(to: string) {
  const cible = new URL(to, window.location.origin);
  const destination = cible.pathname + cible.search;
  const actuelle = window.location.pathname + window.location.search;
  if (destination === actuelle) return;
  if (!confirmNavigation()) return;
  history.pushState(null, "", destination);
  notifier();
}

export function isActivePath(current: string, to: string) {
  if (to === "/") return current === "/";
  return current === to || current.startsWith(to + "/");
}

type LinkProps = { to: string } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href">;

/**
 * Lien interne : un vrai `href` (indexable, partageable, ouvert dans un nouvel onglet)
 * et une navigation sans rechargement au clic simple.
 */
export function Link({ to, onClick, ...rest }: LinkProps) {
  const gerer = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented) return;
    // Laisse le navigateur traiter Ctrl+clic, clic milieu, téléchargement, nouvelle fenêtre.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (rest.target && rest.target !== "_self") return;
    if (rest.download !== undefined) return;
    event.preventDefault();
    navigate(to);
  };
  return <a href={to} onClick={gerer} {...rest} />;
}
