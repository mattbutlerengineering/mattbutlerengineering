import { useEffect } from "react";
import { useLocation } from "react-router";
import { setMeta } from "./head-meta.js";
import { PAGE_REGISTRY } from "./data/page-registry.js";
import { NOT_FOUND_STEM, TITLE_SUFFIX, resolveHead, type Head } from "./data/route-head-data.js";
import { notFoundCopy } from "./pages/not-found-copy.js";

function setCanonical(href: string): void {
  let link = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!link) {
    link = document.createElement("link");
    link.rel = "canonical";
    document.head.appendChild(link);
  }
  link.setAttribute("href", href);
}

function applyHead(head: Head): void {
  // The tab of the not-found page speaks the visitor's language, like its body.
  document.title =
    head.title === `${NOT_FOUND_STEM}${TITLE_SUFFIX}`
      ? `${notFoundCopy().title}${TITLE_SUFFIX}`
      : head.title;
  setCanonical(head.url);
  setMeta("property", "og:url", head.url);
  setMeta("property", "og:title", head.socialTitle);
  setMeta("name", "twitter:title", head.socialTitle);
}

/**
 * Points canonical, og:url, og:title and twitter:title at the current route.
 * The shell (`index.html`) is the design-system home; without this, every
 * client navigation keeps advertising `/rialto/`.
 */
export function useRouteHead(): void {
  const { pathname } = useLocation();
  useEffect(() => {
    applyHead(resolveHead(pathname, PAGE_REGISTRY));
  }, [pathname]);
}
