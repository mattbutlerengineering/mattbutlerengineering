import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text, VisuallyHidden } from "@mattbutlerengineering/rialto";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { formatCount } from "../../utils/format.js";
import styles from "./NotifiedBadge.module.css";

const SECOND_MS = 1000;
const MINUTE_MS = 60_000;

export interface NotifiedBadgeProps {
  notifiedAt: string;
  /** End of the claim window; null shows no countdown. */
  expiresAt: string | null;
}

/** Remaining claim time in ms, never below zero; null when there is no usable expiry. */
function remainingMs(expiresAt: string | null, nowMs: number): number | null {
  if (!expiresAt) return null;
  const end = Date.parse(expiresAt);
  if (Number.isNaN(end)) return null;
  return Math.max(0, end - nowMs);
}

/** Wall clock that re-renders once a second while a window is open (text only, no animation). */
function useSecondClock(expiresAt: string | null): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const end = expiresAt ? Date.parse(expiresAt) : Number.NaN;
    if (Number.isNaN(end)) return;
    const timer = setInterval(() => {
      const next = Date.now();
      setNowMs(next);
      if (next >= end) clearInterval(timer);
    }, SECOND_MS);
    return () => clearInterval(timer);
  }, [expiresAt]);
  return nowMs;
}

/** "Texted 6:02 PM" plus the claim countdown while the window is open. */
export function NotifiedBadge({ notifiedAt, expiresAt }: NotifiedBadgeProps) {
  const { t } = useTranslation();
  const fmt = useVenueFormat();
  const nowMs = useSecondClock(expiresAt);
  const remaining = remainingMs(expiresAt, nowMs);
  const open = remaining !== null && remaining > 0;

  let countdown = "";
  if (open) {
    const totalSeconds = Math.ceil(remaining / SECOND_MS);
    const secondsPart = totalSeconds % 60;
    const seconds = `${secondsPart < 10 ? formatCount(0, fmt.locale) : ""}${formatCount(secondsPart, fmt.locale)}`;
    countdown = `${formatCount(Math.floor(totalSeconds / 60), fmt.locale)}:${seconds}`;
  }

  return (
    <Text as="span" className={styles.badge} data-testid="notified-badge">
      <Text as="span" variant="caption" color="secondary">
        {t("hostStand.notified.texted", { time: fmt.formatTime(notifiedAt) })}
      </Text>
      {open && (
        <>
          <Text
            as="span"
            variant="caption"
            color="primary"
            aria-hidden="true"
            data-testid="notified-countdown"
          >
            {countdown}
          </Text>
          <VisuallyHidden>
            {t("hostStand.notified.srLeft", { count: Math.ceil(remaining / MINUTE_MS) })}
          </VisuallyHidden>
        </>
      )}
    </Text>
  );
}
