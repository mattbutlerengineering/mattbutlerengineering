import { siteLocale, type SiteLocale } from "@mbe/site-nav";
import { NOT_FOUND_STEM } from "../data/route-head-data.js";

interface NotFoundCopy {
  readonly title: string;
  readonly description: string;
  readonly home: string;
}

const EN: NotFoundCopy = {
  title: NOT_FOUND_STEM,
  description:
    "There is no page at this address. The link may be mistyped or the page may have moved. Pick a component from the sidebar, or head back to the Rialto home.",
  home: "Rialto home",
};

const COPY: Readonly<Record<SiteLocale, NotFoundCopy>> = {
  "en-US": EN,
  "en-GB": EN,
  "es-MX": {
    title: "Página no encontrada",
    description:
      "No hay ninguna página en esta dirección. Puede que el enlace esté mal escrito o que la página se haya movido. Elige un componente en la barra lateral o vuelve al inicio de Rialto.",
    home: "Inicio de Rialto",
  },
  "fr-CA": {
    title: "Page introuvable",
    description:
      "Il n'y a aucune page à cette adresse. Le lien est peut-être erroné ou la page a été déplacée. Choisissez un composant dans la barre latérale ou retournez à l'accueil de Rialto.",
    home: "Accueil de Rialto",
  },
};

export function notFoundCopy(): NotFoundCopy & { readonly locale: SiteLocale } {
  const locale = siteLocale(navigator.languages);
  return { ...COPY[locale], locale };
}
