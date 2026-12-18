import { useCallback, useRef } from "react";
import { isValidGuestPhone } from "@mbe/types";
import type { WaitlistEntry } from "@mbe/types";
import { ApiClientError } from "@mbe/api-client";
import { useNotifyWaitlistEntry } from "../../hooks/useWaitlist.js";
import { describeApiError } from "../../lib/describe-api-error.js";

/** What happened when the host asked to text a waiting party "your table is ready". */
export type NotifyOutcome =
  | { readonly kind: "sent" }
  /** Another host texted this party first, or lost the atomic transition some other way (#12443). */
  | { readonly kind: "already-texted" }
  /** Seated, cancelled or expired: no text goes out. */
  | { readonly kind: "gone" }
  | { readonly kind: "failed"; readonly detail: string }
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
 * its own request was the one that went out. One text per party at a time, so a double tap
 * sends once.
 */
export function useTextGuest() {
  const { mutateAsync } = useNotifyWaitlistEntry();
  const inFlight = useRef(new Set<string>());

  const text = useCallback(
    async (entry: WaitlistEntry): Promise<NotifyOutcome> => {
      if (entry.status === "notified") return { kind: "already-texted" };
      if (entry.status !== "waiting") return { kind: "gone" };
      if (inFlight.current.has(entry.id)) return { kind: "in-flight" };
      inFlight.current.add(entry.id);
      try {
        await mutateAsync(entry.id);
        return { kind: "sent" };
      } catch (error) {
        if (error instanceof ApiClientError && error.statusCode === 409) {
          return error.problemDetails.code === "not-waiting"
            ? { kind: "gone" }
            : { kind: "already-texted" };
        }
        return { kind: "failed", detail: describeApiError(error).detail };
      } finally {
        inFlight.current.delete(entry.id);
      }
    },
    [mutateAsync]
  );

  return { text };
}
