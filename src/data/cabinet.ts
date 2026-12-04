/**
 * Coordonnées du cabinet — données brutes, sans aucun import.
 *
 * Ce fichier est lu par trois consommateurs de natures différentes :
 *  - `src/data/content.ts`, qui y ajoute les libellés de navigation ;
 *  - `src/lib/seo-data.ts`, qui en tire les données structurées ;
 *  - `scripts/prerendre.mjs`, qui l'importe directement sous Node pendant le build.
 *
 * Il ne doit donc importer *rien* : un import `@/…` serait résolu par Vite pour le
 * site, mais pas par Node, qui ne connaît pas cet alias.
 *
 * Les valeurs sont reprises telles quelles de `cmcb-php/resources/content.json`
 * (source d'origine du site) : aucune ne doit être saisie de mémoire.
 */
export const CABINET = {
  name: "CMCB",
  fullName: "CMCB avocat et conseils",
  lawyer: "Maître Chaima Bhiri",
  domain: "cmcbavocat.tn",
  role: "Avocat au Barreau de Tunisie",
  specialty: "Spécialisée en Droit Privé & Conseil Juridique",
  tagline: [
    "Le bon conseil pour vous guider.",
    "La bonne stratégie pour vous protéger.",
    "Le bon avocat pour vous défendre.",
  ],
  phone: "+216 92 166 466",
  phoneHref: "tel:+21692166466",
  whatsapp: "21692166466",
  whatsappHref:
    "https://wa.me/21692166466?text=" +
    encodeURIComponent("Bonjour Maître Bhiri, je souhaite prendre rendez-vous au cabinet CMCB."),
  email: "maitrechaimabhiri@gmail.com",
  emailHref: "mailto:maitrechaimabhiri@gmail.com",
  address: "Rue des Fleurs, Msaken 4070",
  city: "Sousse — Tunisie",
  mapsHref: "https://www.google.com/maps/search/?api=1&query=Rue+des+Fleurs+Msaken+4070+Sousse+Tunisie",
  mapsEmbed:
    "https://www.openstreetmap.org/export/embed.html?bbox=10.5450%2C35.7050%2C10.6250%2C35.7550&layer=mapnik&marker=35.7292%2C10.5806",
  hours: "Lun – Ven : 9h00 – 17h30",
  hoursSat: "Samedi : 9h00 – 13h00 (sur rendez-vous)",
  linkedin: "https://www.linkedin.com/in/bhiri-chaima/",
  facebook: "https://www.facebook.com/profile.php?id=61596343180357",
};
