import { useEffect } from "react";
import { Link } from "react-router";
import { Heading, Stack, Text } from "@mattbutlerengineering/rialto";
import { SiteChrome } from "../components/SiteChrome.js";
import { mainContentProps } from "../main-content.js";
import styles from "./NotFoundPage.module.css";

const NOT_FOUND_TITLE = "Page not found | Gen";

/**
 * Unknown `/gen` addresses. Rendered for signed-out and signed-in visitors;
 * the link returns to the playground (or the signed-out landing) at `/gen`.
 */
export function NotFoundPage() {
  useEffect(() => {
    const previous = document.title;
    document.title = NOT_FOUND_TITLE;
    return () => {
      document.title = previous;
    };
  }, []);

  return (
    <SiteChrome>
      <main {...mainContentProps} className={styles.main}>
        <Stack gap="md" align="center">
          <Heading level={1}>Page not found</Heading>
          <Text variant="body" color="secondary">
            That address isn&apos;t a Gen page.
          </Text>
          <Link to="/" className={styles.homeLink}>
            Back to Gen
          </Link>
        </Stack>
      </main>
    </SiteChrome>
  );
}
