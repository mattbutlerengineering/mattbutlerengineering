import { useEffect, useRef } from "react";
import { Link } from "react-router";
import { Stack, Text, Heading } from "@mattbutlerengineering/rialto";
import { notFoundCopy } from "./not-found-copy.js";
import { useRouteMetaOverride } from "../utils/route-meta.js";
import styles from "./NotFoundPage.module.css";

export function NotFoundPage() {
  const copy = notFoundCopy();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const suggestedLinks = [
    { to: "/rialto/", label: copy.designSystem },
    { to: "/hospitality/", label: copy.hospitality },
  ];

  // The catch-all route's own metadata is English; this keeps the localized title when the app
  // shell's effect runs after this page's.
  useRouteMetaOverride({
    title: copy.documentTitle,
    description: copy.message,
    indexable: false,
  });

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    document.title = copy.documentTitle;
    return () => {
      document.title = "Matt Butler Engineering";
    };
  }, [copy.documentTitle]);

  return (
    <div className={styles.container} lang={copy.locale}>
      <Heading
        ref={headingRef}
        level={1}
        tabIndex={-1}
        data-page-focus=""
        className={styles.heading}
      >
        404
      </Heading>
      <Text variant="body" color="secondary" className={styles.message}>
        {copy.message}
      </Text>

      <Stack gap="lg" align="center">
        <Link to="/" className={styles.primaryLink}>
          {copy.home}
        </Link>

        <Text variant="body" color="secondary">
          {copy.suggestions}
        </Text>

        <Stack direction="row" gap="md" wrap>
          {suggestedLinks.map((link) => (
            <Link key={link.to} to={link.to} className={styles.suggestedLink}>
              {link.label}
            </Link>
          ))}
        </Stack>
      </Stack>
    </div>
  );
}
