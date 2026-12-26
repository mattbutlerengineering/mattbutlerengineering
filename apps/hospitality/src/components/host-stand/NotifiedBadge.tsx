import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text } from "@mattbutlerengineering/rialto";
import type { WaitlistEntry } from "@mbe/types";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { formatCount } from "../../utils/format.js";
import styles from "./NotifiedBadge.module.css";

const SECOND_MS = 1000;
const MINUTE_MS = 60_000;

/** Milliseconds left in the claim window; never negative, `null` without a usable deadline. */
export function claimRemainingMs(expiresAt: string | null, nowMs: number): number | null {
  if (expiresAt === null) return null;
  const deadline = Date.parse(expiresAt);
  if (Number.isNaN(deadline)) return null;
  return Math.max(0, deadline - nowMs);
}

export interface NotifiedBadgeProps {
  entry: WaitlistEntry;
}

/** "Texted" / "Emailed" plus the time left to claim the table: text only, one tick a second, no animation. */
export function NotifiedBadge({ entry }: NotifiedBadgeProps) {
  const { t } = useTranslation();
  const fmt = useVenueFormat();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const isEmail = entry.notifiedChannel === "email";
  const hasDeadline = claimRemainingMs(entry.expiresAt, nowMs) !== null;

  useEffect(() => {
    if (!hasDeadline) return;
    const timer = setInterval(() => setNowMs(Date.now()), SECOND_MS);
    return () => clearInterval(timer);
  }, [hasDeadline]);

  const remaining = claimRemainingMs(entry.expiresAt, nowMs);
  if (remaining === null) {
    const atKey = isEmail ? "hostStand.text.emailedAt" : "hostStand.text.textedAt";
    const labelKey = isEmail ? "hostStand.text.emailed" : "hostStand.text.texted";
    return (
      <Text color="secondary">
        {entry.notifiedAt ? t(atKey, { time: fmt.formatTime(entry.notifiedAt) }) : t(labelKey)}
      </Text>
    );
  }

  const totalSeconds = Math.ceil(remaining / SECOND_MS);
  const secondsLeft = totalSeconds % 60;
  const minutes = formatCount(Math.floor(totalSeconds / 60), fmt.locale);
  // Two digits in the locale's own numerals: tens, then units.
  const seconds =
    formatCount(Math.floor(secondsLeft / 10), fmt.locale) +
    formatCount(secondsLeft % 10, fmt.locale);

  return (
    <Text as="span" className={styles.badge}>
      <Text as="span" color="primary">
        {isEmail ? t("hostStand.text.emailed") : t("hostStand.text.texted")}
      </Text>
      {isEmail && (
        <Text as="span" color="secondary">
          {t("hostStand.text.emailDelayHint")}
        </Text>
      )}
      <Text
        as="span"
        color="secondary"
        className={styles.countdown}
        aria-hidden="true"
        data-testid="claim-countdown"
      >
        {t("hostStand.text.countdown", { time: `${minutes}:${seconds}` })}
      </Text>
      <Text as="span" className={styles.visuallyHidden}>
        {t("hostStand.text.minutesLeft", { count: Math.ceil(remaining / MINUTE_MS) })}
      </Text>
    </Text>
  );
}
