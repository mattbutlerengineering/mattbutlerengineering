import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@mattbutlerengineering/rialto";
import { ErrorPage } from "./ErrorPage.js";
import { currentHostConfig } from "../../lib/host-brand.js";
import styles from "./ErrorPage.module.css";

/** The 5xx page. A reload refetches the HTML, so it also recovers a chunk a deploy removed. */
export function BrokenPage(): JSX.Element {
  const { t } = useTranslation();
  return (
    <div role="alert">
      <ErrorPage
        kind="broken"
        action={
          <div className={styles.actions}>
            <Button variant="primary" onClick={() => window.location.reload()}>
              {t("errorPage.broken.action")}
            </Button>
            {/* The marketing site's page, outside this app's router; a standalone host has none. */}
            {!currentHostConfig().standalone && (
              <a href="/status" className={styles.statusLink}>
                {t("errorPage.broken.status")}
              </a>
            )}
          </div>
        }
      />
    </div>
  );
}
