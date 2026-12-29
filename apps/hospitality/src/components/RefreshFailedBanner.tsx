import { useTranslation } from "react-i18next";
import { blocksPage } from "../lib/blocks-page.js";
import { ErrorRetryBanner } from "./ErrorRetryBanner.js";

export interface RefreshFailedBannerProps {
  readonly error: unknown;
  /** What the query last loaded; without it the load error takes the place of the content. */
  readonly data: unknown;
  readonly onRetry: () => void;
}

/**
 * Goes above content that stays on screen after its refresh failed. That content may predate what
 * staff just saved, so it must not pass for current (#14862).
 */
export function RefreshFailedBanner({ error, data, onRetry }: RefreshFailedBannerProps) {
  const { t } = useTranslation();
  if (!error || blocksPage(error, data)) return null;
  return (
    <ErrorRetryBanner
      title={t("errorBanner.refreshFailedTitle")}
      error={t("errorBanner.refreshFailed")}
      onRetry={onRetry}
    />
  );
}
