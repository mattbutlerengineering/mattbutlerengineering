import type { WaitlistNotifier } from "./waitlist-notifier.js";
import { getCurrentVenueId } from "./venue-context-store.js";
import { isDemoVenueId } from "./demo-venue.js";

function demoVenue(venueId: string | null | undefined): boolean {
  return typeof venueId === "string" && isDemoVenueId(venueId);
}

/**
 * Demo clones keep waitlist state changes, but never send SMS or email.
 * Table-ready still marks the row notified so the staff UI can proceed.
 */
export function suppressDemoWaitlistNotifier(inner: WaitlistNotifier): WaitlistNotifier {
  return {
    async notifyAdded(input) {
      if (demoVenue(getCurrentVenueId())) return;
      await inner.notifyAdded(input);
    },
    async notifyPositionUpdate(input) {
      if (demoVenue(getCurrentVenueId())) return;
      await inner.notifyPositionUpdate(input);
    },
    async notifyTableReady(input) {
      if (!demoVenue(input.venueId)) return inner.notifyTableReady(input);
      return true;
    },
    async notifyTimeWaitlistOffer(input) {
      if (demoVenue(input.venueId)) return;
      await inner.notifyTimeWaitlistOffer?.(input);
    },
    async handleExpiry(input) {
      await inner.handleExpiry(input);
    },
  };
}
