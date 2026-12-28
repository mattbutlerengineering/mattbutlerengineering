import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@mattbutlerengineering/rialto";
import { ErrorPage } from "./ErrorPage.js";
import { isBusyError } from "./is-busy-error.js";

/** For a guest page whose load failed for now (`mayLoadLater`): says so, and loads it again. */
export function TryAgainPage({
  error,
  onRetry,
}: {
  readonly error: unknown;
  readonly onRetry: () => void;
}): JSX.Element {
  const { t } = useTranslation();
  return (
    <ErrorPage
      kind={isBusyError(error) ? "busy" : "broken"}
      action={<Button onClick={onRetry}>{t("errorPage.busy.action")}</Button>}
    />
  );
}
