import { CABINET } from "@/data/cabinet";

export { CABINET };
import { EXPERTISES } from "@/data/content";

/**
 * Données SEO pures : aucune dépendance à React ni au DOM.
 *
 * Ce fichier est lu par deux consommateurs :
 *  - le site (`src/lib/seo.ts`), qui pose les balises après chargement ;
 *  - `scripts/prerendre.mjs`, qui écrit un HTML complet par page au build.
 * Une seule source évite que le titre affiché en production diffère de celui du HTML.
 */

export type Lang = "fr" | "ar" | "en";

export const SITE = "https://cmcbavocat.tn";

/** Variante d'URL par langue : `?lang=ar`, `?lang=en` (le français reste l'URL nue). */
export function urlLangue(pathname: string, langue: Lang): string {
  if (langue === "fr") return pathname;
  const separateur = pathname.includes("?") ? "&" : "?";
  return `${pathname}${separateur}lang=${langue}`;
}

const tri = (fr: string, en: string, ar: string) => ({ fr, en, ar });

export interface EntreeSeo {
  path: string;
  title: { fr: string; en: string; ar: string };
  description: { fr: string; en: string; ar: string };
}

/**
 * Titres et descriptions par page, en trois langues.
 *
 * Règles appliquées : le mot-clé recherché (« Avocat à Msaken ») passe avant la marque,
 * le titre reste sous ~60 caractères et la description sous ~155, sinon Google tronque.
 */
export const ROUTES_SEO: EntreeSeo[] = [
  {
    path: "/",
    title: tri(
      "Avocat à Msaken, Sousse — Maître Chaima Bhiri",
      "Lawyer in Msaken, Sousse — Chaima Bhiri",
      "محامية بمساكن، سوسة — الأستاذة شيماء البحيري"
    ),
    description: tri(
      "Avocate au Barreau de Tunisie à Msaken (Sousse) : affaires, famille, travail, pénal et médiation. Premier rendez-vous au cabinet ou à distance.",
      "Tunisian Bar lawyer in Msaken (Sousse): business, family, employment and criminal law, mediation. First appointment at the office or remotely.",
      "محامية لدى الهيئة الوطنية للمحامين بتونس بمساكن (سوسة): الأعمال، الأسرة، الشغل، الجزائي والوساطة. موعد أول بالمكتب أو عن بعد."
    ),
  },
  {
    path: "/cabinet",
    title: tri(
      "Le cabinet — Maître Chaima Bhiri, avocate",
      "The firm — Chaima Bhiri, lawyer",
      "المكتب — الأستاذة شيماء البحيري"
    ),
    description: tri(
      "Cabinet CMCB à Msaken : rigueur, intégrité et efficacité stratégique au service des particuliers et des entreprises, à Sousse et partout en Tunisie.",
      "CMCB in Msaken: rigour, integrity and strategic efficiency for individuals and businesses, in Sousse and across Tunisia.",
      "مكتب CMCB بمساكن: الصرامة والنزاهة والفعالية الاستراتيجية في خدمة الأفراد والمؤسسات، بسوسة وكل تونس."
    ),
  },
  {
    path: "/expertises",
    title: tri(
      "Domaines d'expertise — avocat affaires et famille",
      "Practice areas — business and family law",
      "مجالات الممارسة — قانون الأعمال والأسرة"
    ),
    description: tri(
      "Affaires et sociétés, famille et statut personnel, travail, pénal et cybercriminalité, médiation : les domaines d'intervention du cabinet CMCB.",
      "Business and companies, family and personal status, employment, criminal law and cybercrime, mediation: CMCB's practice areas.",
      "الأعمال والشركات، الأسرة والأحوال الشخصية، الشغل، الجزائي والجرائم السيبرنية، الوساطة: مجالات تدخل مكتب CMCB."
    ),
  },
  {
    path: "/articles",
    title: tri(
      "Articles juridiques — le droit tunisien expliqué",
      "Legal articles — Tunisian law explained",
      "مقالات قانونية — القانون التونسي ببساطة"
    ),
    description: tri(
      "Guides pratiques sur le droit tunisien : création de société, divorce, licenciement, diffamation en ligne. Des réponses claires, sans jargon.",
      "Practical guides to Tunisian law: company formation, divorce, dismissal, online defamation. Clear answers, no jargon.",
      "أدلة عملية في القانون التونسي: تأسيس شركة، الطلاق، الطرد، القذف الإلكتروني. إجابات واضحة دون تعقيد."
    ),
  },
  {
    path: "/faq",
    title: tri(
      "Questions fréquentes — consultation, honoraires",
      "Questions fréquentes — consultation, fees",
      "أسئلة شائعة — الاستشارة، الأتعاب"
    ),
    description: tri(
      "Comment se déroule une consultation, quels honoraires prévoir, quelles pièces réunir : les réponses du cabinet CMCB aux questions les plus posées.",
      "How a consultation works, what fees to expect, which documents to bring: CMCB's answers to the most common questions.",
      "كيف تجري الاستشارة، ما هي الأتعاب، ما الوثائق المطلوبة: أجوبة مكتب CMCB عن أكثر الأسئلة تكراراً."
    ),
  },
  {
    path: "/contact",
    title: tri(
      "Contact et rendez-vous — Msaken, Sousse",
      "Contact and appointment — Msaken, Sousse",
      "اتصل بنا وخذ موعداً — مساكن، سوسة"
    ),
    description: tri(
      "Prendre rendez-vous au cabinet CMCB, Rue des Fleurs à Msaken (Sousse), par téléphone, WhatsApp ou formulaire. Réponse sous 24 h ouvrées.",
      "Book an appointment at CMCB, Rue des Fleurs in Msaken (Sousse), by phone, WhatsApp or form. Reply within one business day.",
      "خذ موعداً في مكتب CMCB، شارع الزهور بمساكن (سوسة)، هاتفياً أو عبر واتساب أو النموذج. الرد خلال 24 ساعة عمل."
    ),
  },
  {
    path: "/mentions-legales",
    title: tri("Mentions légales", "Legal notice", "المعلومات القانونية"),
    description: tri(
      "Éditeur, hébergement, propriété intellectuelle et responsabilité du site du cabinet CMCB.",
      "Publisher, hosting, intellectual property and liability of the CMCB website.",
      "الناشر، الاستضافة، الملكية الفكرية ومسؤولية موقع مكتب CMCB."
    ),
  },
  {
    path: "/confidentialite",
    title: tri("Politique de confidentialité", "Privacy policy", "سياسة الخصوصية"),
    description: tri(
      "Données collectées par le site CMCB, finalités, durée de conservation et droits des personnes, conformément à la loi tunisienne.",
      "Data collected by the CMCB website, purposes, retention period and data subject rights under Tunisian law.",
      "البيانات التي يجمعها موقع CMCB، أغراضها، مدة حفظها وحقوق الأشخاص وفق القانون التونسي."
    ),
  },
];

/** Pages utilitaires : jamais dans l'index Google. */
const NON_INDEXABLES = ["/suivi", "/admin"];

export function estNonIndexable(path: string) {
  return NON_INDEXABLES.some((p) => path === p || path.startsWith(`${p}/`));
}

export function entreePour(path: string): EntreeSeo | undefined {
  const exacte = ROUTES_SEO.find((route) => route.path === path);
  if (exacte) return exacte;
  if (path.startsWith("/expertises/")) {
    const expertise = EXPERTISES.find((e) => e.id === path.split("/")[2]);
    if (expertise) {
      return {
        path,
        title: tri(
          `${expertise.shortTitle} — avocat à Msaken`,
          `${expertise.shortTitle} — lawyer in Msaken`,
          `${expertise.shortTitle} — محاماة بمساكن`
        ),
        description: tri(expertise.short, expertise.short, expertise.short),
      };
    }
  }
  return undefined;
}





/* ————————————————— Données structurées ————————————————— */

const HORAIRES = [
  {
    "@type": "OpeningHoursSpecification",
    dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
    opens: "09:00",
    closes: "17:30",
  },
  { "@type": "OpeningHoursSpecification", dayOfWeek: "Saturday", opens: "09:00", closes: "13:00" },
];

/** Fiche « cabinet d'avocats » : adresse, téléphone, horaires, zone desservie. */
/**
 * `coordonnees` est passé par `scripts/prerendre.mjs`, qui importe le module sans
 * passer par l'alias `@` de Vite ; sur le site, la valeur par défaut suffit.
 */
export function jsonLdCabinet(coordonnees: { phone: string; email: string } = CABINET) {
  return {
    "@type": "LegalService",
    "@id": `${SITE}/#cabinet`,
    name: "CMCB — Cabinet Maître Chaima Bhiri",
    alternateName: "CMCB avocat et conseils",
    description:
      "Cabinet d'avocats à Msaken (Sousse) : droit des affaires et des sociétés, droit de la famille, droit du travail, droit pénal et cybercriminalité, médiation.",
    url: SITE,
    image: `${SITE}/og-image.jpg`,
    logo: `${SITE}/og-image.jpg`,
    telephone: coordonnees.phone,
    email: coordonnees.email,
    priceRange: "€€",
    currenciesAccepted: "TND",
    address: {
      "@type": "PostalAddress",
      streetAddress: "Rue des Fleurs",
      addressLocality: "Msaken",
      postalCode: "4070",
      addressRegion: "Sousse",
      addressCountry: "TN",
    },
    geo: { "@type": "GeoCoordinates", latitude: 35.7292, longitude: 10.5806 },
    areaServed: [
      { "@type": "City", name: "Msaken" },
      { "@type": "City", name: "Sousse" },
      { "@type": "Country", name: "Tunisie" },
    ],
    openingHoursSpecification: HORAIRES,
    sameAs: [CABINET.linkedin, CABINET.facebook],
    knowsLanguage: ["fr", "ar", "en"],
    founder: { "@type": "Person", name: "Chaima Bhiri", jobTitle: "Avocat au Barreau de Tunisie" },
    employee: { "@type": "Person", name: "Chaima Bhiri", jobTitle: "Avocat au Barreau de Tunisie" },
    hasOfferCatalog: {
      "@type": "OfferCatalog",
      name: "Domaines d'expertise",
      itemListElement: EXPERTISES.map((e) => ({
        "@type": "Offer",
        itemOffered: { "@type": "Service", name: e.shortTitle, url: `${SITE}/expertises/${e.id}` },
      })),
    },
  };
}

/** Fil d'Ariane : Google affiche alors le chemin dans les résultats. */
export function jsonLdFilAriane(pathname: string, labelDerniere: string) {
  const morceaux = pathname.split("/").filter(Boolean);
  const elements = [{ "@type": "ListItem", position: 1, name: "Accueil", item: `${SITE}/` }];
  let cumul = "";
  morceaux.forEach((morceau, index) => {
    cumul += `/${morceau}`;
    elements.push({
      "@type": "ListItem",
      position: index + 2,
      name: index === morceaux.length - 1 ? labelDerniere : morceau.replace(/-/g, " "),
      item: `${SITE}${cumul}`,
    });
  });
  return { "@type": "BreadcrumbList", itemListElement: elements };
}

/** Article de blog : permet le résultat enrichi (date, auteur, image). */
export function jsonLdArticle(article: {
  id: string;
  title: string;
  excerpt: string;
  image: string;
  date: string;
}) {
  return {
    "@type": "Article",
    "@id": `${SITE}/articles/${article.id}#article`,
    headline: article.title,
    description: article.excerpt,
    image: [article.image.startsWith("http") ? article.image : `${SITE}${article.image}`],
    datePublished: article.date,
    dateModified: article.date,
    inLanguage: "fr-TN",
    mainEntityOfPage: { "@type": "WebPage", "@id": `${SITE}/articles/${article.id}` },
    author: { "@type": "Person", name: "Chaima Bhiri", url: `${SITE}/cabinet` },
    publisher: { "@id": `${SITE}/#cabinet` },
  };
}

/** FAQ d'une page : éligible au résultat enrichi « Questions et réponses ». */
export function jsonLdFaq(questions: { q: string; a: string }[]) {
  return {
    "@type": "FAQPage",
    mainEntity: questions.map((item) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: { "@type": "Answer", text: item.a },
    })),
  };
}


