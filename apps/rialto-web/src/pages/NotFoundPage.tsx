import { useEffect, useRef } from "react";
import { Link } from "react-router";
import { EmptyState } from "@mattbutlerengineering/rialto";
import { notFoundCopy } from "./not-found-copy";

/** Keeps the page out of search results while mounted; restores the shell's tag after. */
function useNoindex(): void {
  useEffect(() => {
    const existing = document.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
    const previous = existing?.getAttribute("content") ?? null;
    const tag = existing ?? document.createElement("meta");
    if (!existing) {
      tag.setAttribute("name", "robots");
      document.head.appendChild(tag);
    }
    tag.setAttribute("content", "noindex, nofollow");
    return () => {
      if (previous === null) tag.remove();
      else tag.setAttribute("content", previous);
    };
  }, []);
}

/** Makes the page's heading the focus target; EmptyState owns the `<h1>` element. */
function useHeadingFocus() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const heading = ref.current?.querySelector("h1");
    if (!heading) return;
    heading.tabIndex = -1;
    heading.setAttribute("data-page-focus", "");
    heading.focus({ preventScroll: true });
  }, []);
  return ref;
}

/**
 * The `*` route: an unknown docs URL says so instead of showing the home page.
 * Rendered inside ShowcaseLayout, which supplies <main>, the sidebar (the
 * component index) and the skip link, so this renders no landmark of its own.
 */
export function NotFoundPage() {
  useNoindex();
  const ref = useHeadingFocus();
  const copy = notFoundCopy();
  return (
    <EmptyState
      illustration="not-found"
      ref={ref}
      lang={copy.locale}
      heading={copy.title}
      headingLevel={1}
      description={copy.description}
      action={
        <Link to="/" style={{ color: "var(--rialto-text-primary)" }}>
          {copy.home}
        </Link>
      }
    />
  );
}

NotFoundPage.displayName = "NotFoundPage";
