import { siteLocale, type SiteLocale } from "@mbe/site-nav";

interface NotFoundCopy {
  readonly title: string;
  readonly message: string;
  readonly home: string;
}

const EN: NotFoundCopy = {
  title: "Page not found",
  message: "That address isn't a Gen page.",
  home: "Back to Gen",
};

const COPY: Readonly<Record<SiteLocale, NotFoundCopy>> = {
  "en-US": EN,
  "en-GB": EN,
  "es-MX": {
    title: "Página no encontrada",
    message: "Esa dirección no es una página de Gen.",
    home: "Volver a Gen",
  },
  "fr-CA": {
    title: "Page introuvable",
    message: "Cette adresse n'est pas une page de Gen.",
    home: "Retour à Gen",
  },
};

export function notFoundCopy(): NotFoundCopy & { readonly locale: SiteLocale } {
  const locale = siteLocale(navigator.languages);
  return { ...COPY[locale], locale };
}
