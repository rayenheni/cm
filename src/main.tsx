import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";
import { LanguageProvider } from "./i18n";
import { migrerAncienneUrl } from "./router";

// Les anciens liens `/#/articles/...` deviennent `/articles/...` avant le premier rendu :
// même contenu, mais désormais une URL que Google peut indexer comme une page distincte.
migrerAncienneUrl();

const racine = document.getElementById("root")!;

// Les pages sont prérendues (`scripts/prerendre.mjs`) : un `<main data-seo>` de secours
// occupe `#root` pour que les robots lisent un vrai contenu. React ne doit pas hériter de
// ce markup — on repart d'un conteneur vide, ce qui remplace le secours par l'application.
racine.replaceChildren();
createRoot(racine).render(
  <StrictMode>
    <LanguageProvider>
      <App />
    </LanguageProvider>
  </StrictMode>
);
