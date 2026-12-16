import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@mattbutlerengineering/rialto";
import { ErrorPage } from "./ErrorPage.js";

/** The 5xx page. A reload refetches the HTML, so it also recovers a chunk a deploy removed. */
export function BrokenPage(): JSX.Element {
  const { t } = useTranslation();
  return (
    <div role="alert">
      <ErrorPage
        kind="broken"
        action={
          <Button variant="primary" onClick={() => window.location.reload()}>
            {t("errorPage.broken.action")}
          </Button>
        }
      />
    </div>
  );
}
