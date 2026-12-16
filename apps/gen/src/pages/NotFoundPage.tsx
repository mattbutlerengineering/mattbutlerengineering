import { useEffect, useRef } from "react";
import { Link } from "react-router";
import { Heading, Stack, Text } from "@mattbutlerengineering/rialto";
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
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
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
        <Stack gap="md" align="center" lang={copy.locale}>
          <Heading ref={headingRef} level={1} tabIndex={-1} data-page-focus="">
            {copy.title}
          </Heading>
          <Text variant="body" color="secondary">
            {copy.message}
          </Text>
          <Link to="/" className={styles.homeLink}>
            {copy.home}
          </Link>
        </Stack>
      </main>
    </SiteChrome>
  );
}
