import { siteLocale, type SiteLocale } from "@mbe/site-nav";

interface NotFoundCopy {
  readonly documentTitle: string;
  readonly message: string;
  readonly home: string;
  readonly suggestions: string;
  readonly designSystem: string;
  readonly hospitality: string;
}

const EN: NotFoundCopy = {
  documentTitle: "Page not found — Matt Butler Engineering",
  message: "Wrong door. That page never made the list.",
  home: "Back to home",
  suggestions: "Or try one of these:",
  designSystem: "Design System",
  hospitality: "Hospitality",
};

const COPY: Readonly<Record<SiteLocale, NotFoundCopy>> = {
  "en-US": EN,
  "en-GB": EN,
  "es-MX": {
    documentTitle: "Página no encontrada — Matt Butler Engineering",
    message: "Puerta equivocada. Esa página nunca entró en la lista.",
    home: "Volver al inicio",
    suggestions: "O prueba una de estas:",
    designSystem: "Sistema de diseño",
    hospitality: "Hospitality",
  },
  "fr-CA": {
    documentTitle: "Page introuvable — Matt Butler Engineering",
    message: "Mauvaise porte. Cette page n'a jamais été sur la liste.",
    home: "Retour à l'accueil",
    suggestions: "Ou essayez l'une de celles-ci :",
    designSystem: "Système de design",
    hospitality: "Hospitality",
  },
};

export function notFoundCopy(): NotFoundCopy & { readonly locale: SiteLocale } {
  const locale = siteLocale(navigator.languages);
  return { ...COPY[locale], locale };
}
