import { useCallback, useRef } from "react";
import type { WaitlistEntry } from "@mbe/types";
import { useNotifyWaitlistEntry } from "../../hooks/useWaitlist.js";
import { describeApiError } from "../../lib/describe-api-error.js";

/** What happened when the host asked to text a waiting party "your table is ready". */
export type NotifyOutcome =
  | { readonly kind: "sent" }
  /** Another host texted this party first: the server sends nothing a second time. */
  | { readonly kind: "already-texted" }
  /** Seated, cancelled or expired: no text goes out. */
  | { readonly kind: "gone" }
  | { readonly kind: "failed"; readonly detail: string }
  /** A text for this party is already on its way; this tap does nothing. */
  | { readonly kind: "in-flight" };

/** Mirrors the server's phone check (`validatePhone`): at least 7 digits, formatting ignored. */
export function hasUsablePhone(phone: string): boolean {
  return phone.replace(/\D/g, "").length >= 7;
}

/**
 * The server answers 200 with the notified row even when another host's send won the race
 * (and sends nothing a second time). A stamp from before our request began is theirs. The
 * stamp is server time, so a client clock running ahead can misread our own send as theirs;
 * the row is notified either way and only the wording differs.
 */
function notifiedBefore(notifiedAt: string | null | undefined, startedAtMs: number): boolean {
  if (!notifiedAt) return false;
  const stamp = Date.parse(notifiedAt);
  return !Number.isNaN(stamp) && stamp < startedAtMs;
}

/**
 * Texts a waiting party through the existing notify path (`PUT /waitlist/:id/notify`). The
 * entry must be `waiting` as far as this device knows; the server re-checks. One text per
 * party at a time, so a double tap sends once.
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
      const startedAt = Date.now();
      try {
        const updated = await mutateAsync(entry.id);
        if (updated.status === "notified") {
          return notifiedBefore(updated.notifiedAt, startedAt)
            ? { kind: "already-texted" }
            : { kind: "sent" };
        }
        if (updated.status === "waiting") {
          return { kind: "failed", detail: describeApiError(new Error("not notified")).detail };
        }
        return { kind: "gone" };
      } catch (error) {
        return { kind: "failed", detail: describeApiError(error).detail };
      } finally {
        inFlight.current.delete(entry.id);
      }
    },
    [mutateAsync]
  );

  return { text };
}
