import { useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import { isValidGuestPhone } from "@mbe/types";
import type { WaitlistEntry, WaitlistNotificationChannel } from "@mbe/types";
import { ApiClientError } from "@mbe/api-client";
import { useNotifyWaitlistEntry } from "../../hooks/useWaitlist.js";
import { describeApiError } from "../../lib/describe-api-error.js";

/** Coded SMS failures surfaced by `PUT /waitlist/:id/notify` (#12989). */
export type SmsFailureReason = "sms-not-configured" | "sms-delivery-failed";

type SmsFailureKey = "hostStand.text.smsNotConfigured" | "hostStand.text.smsDeliveryFailed";

const SMS_FAILURE_MAP: Readonly<Record<string, readonly [number, SmsFailureKey]>> = {
  "sms-not-configured": [503, "hostStand.text.smsNotConfigured"],
  "sms-delivery-failed": [502, "hostStand.text.smsDeliveryFailed"],
};

export function classifySmsFailure(error: unknown): {
  reason: SmsFailureReason;
  key: SmsFailureKey;
} | null {
  if (!(error instanceof ApiClientError)) return null;
  const code = error.problemDetails.code;
  if (typeof code !== "string") return null;
  const entry = SMS_FAILURE_MAP[code];
  if (!entry || entry[0] !== error.statusCode) return null;
  return { reason: code as SmsFailureReason, key: entry[1] };
}

/** What happened when the host asked to notify a waiting party "your table is ready". */
export type NotifyOutcome =
  | { readonly kind: "sent"; readonly channel?: WaitlistNotificationChannel }
  /** Another host texted this party first, or lost the atomic transition some other way (#12443). */
  | { readonly kind: "already-texted" }
  /** Seated, cancelled or expired: no text goes out. */
  | { readonly kind: "gone" }
  | { readonly kind: "failed"; readonly detail: string; readonly reason?: SmsFailureReason }
  /** A text for this party is already on its way; this tap does nothing. */
  | { readonly kind: "in-flight" };

/** The single guest-phone validity check; see `@mbe/types`'s `isValidGuestPhone`. */
export function hasUsablePhone(phone: string): boolean {
  return isValidGuestPhone(phone);
}

/**
 * Texts a waiting party through the existing notify path (`PUT /waitlist/:id/notify`). The
 * entry must be `waiting` as far as this device knows; the server re-checks and answers 409
 * when the atomic transition does not happen (#12443) — another host's send won the race, or
 * the entry stopped waiting meanwhile — so this never has to guess from a timestamp whether
 * its own request was the one that went out. Coded 502/503 SMS failures (#12989) carry an
 * honest localized message instead of the generic 5xx retry copy. One text per party at a time,
 * so a double tap sends once.
 */
export function useTextGuest() {
  const { t } = useTranslation();
  const { mutateAsync } = useNotifyWaitlistEntry();
  const inFlight = useRef(new Set<string>());

  const text = useCallback(
    async (entry: WaitlistEntry): Promise<NotifyOutcome> => {
      if (entry.status === "notified") return { kind: "already-texted" };
      if (entry.status !== "waiting") return { kind: "gone" };
      if (inFlight.current.has(entry.id)) return { kind: "in-flight" };
      inFlight.current.add(entry.id);
      try {
        const updated = await mutateAsync(entry.id);
        return {
          kind: "sent",
          ...(updated?.notifiedChannel ? { channel: updated.notifiedChannel } : {}),
        };
      } catch (error) {
        if (error instanceof ApiClientError && error.statusCode === 409) {
          return error.problemDetails.code === "not-waiting"
            ? { kind: "gone" }
            : { kind: "already-texted" };
        }
        const smsFailure = classifySmsFailure(error);
        if (smsFailure) {
          return { kind: "failed", reason: smsFailure.reason, detail: t(smsFailure.key) };
        }
        return { kind: "failed", detail: describeApiError(error).detail };
      } finally {
        inFlight.current.delete(entry.id);
      }
    },
    [mutateAsync, t]
  );

  return { text };
}
