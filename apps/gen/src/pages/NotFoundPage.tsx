import { useEffect, useRef } from "react";
import { Link } from "react-router";
import { Button, EmptyState } from "@mattbutlerengineering/rialto";
import { SiteChrome } from "../components/SiteChrome.js";
import { mainContentProps } from "../main-content.js";
import { notFoundCopy } from "./not-found-copy.js";
import styles from "./NotFoundPage.module.css";

/**
 * Unknown `/gen` addresses. Rendered for signed-out and signed-in visitors;
 * the link returns to the playground (or the signed-out landing) at `/gen`.
 */
export function NotFoundPage() {
  const copy = notFoundCopy();
  const headingRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    headingRef.current?.querySelector("h1")?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const previous = document.title;
    document.title = `${copy.title} | Gen`;
    return () => {
      document.title = previous;
    };
  }, [copy.title]);

  return (
    <SiteChrome>
      <main {...mainContentProps} className={styles.main}>
        <EmptyState
          ref={headingRef}
          lang={copy.locale}
          illustration="not-found"
          kind="error"
          heading={copy.title}
          headingLevel={1}
          description={copy.message}
          action={
            <Link to="/">
              <Button variant="primary">{copy.home}</Button>
            </Link>
          }
        />
      </main>
    </SiteChrome>
  );
}
