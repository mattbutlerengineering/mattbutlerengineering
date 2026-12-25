import { VenueGroupSettingsSchema, type PublicOverflowAvailabilityResponse } from "@mbe/types";
import { availabilityService } from "./availability.js";
import { runWithVenueContext } from "./venue-context-store.js";
import { venueService } from "./venue.js";
import { prisma } from "./database.js";
import { civilDayOffset, slotLocalDateAndMinute } from "./slot-local-time.js";

/** Sibling venues queried per search; keeps one public request's fan-out bounded. */
export const MAX_OVERFLOW_SIBLINGS = 5;
const MINUTES_PER_DAY = 24 * 60;

type OverflowSibling = PublicOverflowAvailabilityResponse["data"]["siblings"][number];

interface GroupVenue {
  id: string;
  name: string;
  slug: string;
  ianaTimezone: string;
}

export interface GroupOverflowDeps {
  /** Every venue in the group, primary included (the cross-venue read hatch). */
  listGroupVenues(groupId: string): Promise<GroupVenue[]>;
  /** The host "stop all online bookings" switch; read inside the sibling's own context. */
  isEmergencyClosed(venueId: string): Promise<boolean>;
  getDayAvailability: typeof availabilityService.getDayAvailability;
  runWithVenueContext<T>(venueId: string, fn: () => Promise<T>): Promise<T>;
}

export interface GroupOverflowInput {
  primaryVenueId: string;
  venueGroupId: string | null;
  /** Raw `VenueGroup.settings`. */
  groupSettings: unknown;
  date: string;
  partySize: number;
  /** Venue-local HH:mm the guest wanted; narrows slots to ±`overflowWindowMinutes`. */
  preferredTime?: string;
}

function withinWindow(
  slotTime: string,
  sibling: GroupVenue,
  date: string,
  preferredMinute: number,
  windowMinutes: number
): boolean {
  const local = slotLocalDateAndMinute(slotTime, sibling.ianaTimezone);
  if (!local) return false;
  const minute = civilDayOffset(local.date, date) * MINUTES_PER_DAY + local.minute;
  return Math.abs(minute - preferredMinute) <= windowMinutes;
}

/**
 * Open sister-venue slots for a sold-out search (#13701). Each sibling is read
 * inside its own `runWithVenueContext`, so RLS isolates venues exactly as for a
 * direct search; the result is name, slug and slot times only.
 */
export function createGroupOverflowService(deps: GroupOverflowDeps) {
  return {
    async find(input: GroupOverflowInput): Promise<OverflowSibling[]> {
      if (!input.venueGroupId) return [];
      const settings = VenueGroupSettingsSchema.safeParse(input.groupSettings ?? {});
      if (!settings.success || !settings.data.crossVenueOverflowEnabled) return [];
      const windowMinutes = settings.data.overflowWindowMinutes;

      const venues = await deps.listGroupVenues(input.venueGroupId);
      const siblings = venues
        .filter((venue) => venue.id !== input.primaryVenueId)
        .slice(0, MAX_OVERFLOW_SIBLINGS);

      const [hours, minutes] = (input.preferredTime ?? "").split(":").map(Number);
      const preferredMinute =
        input.preferredTime === undefined ? null : (hours ?? 0) * 60 + (minutes ?? 0);

      const found: OverflowSibling[] = [];
      for (const sibling of siblings) {
        const result = await deps
          .runWithVenueContext(sibling.id, async () => {
            if (await deps.isEmergencyClosed(sibling.id)) return null;
            const day = await deps.getDayAvailability(
              sibling.id,
              input.date,
              input.partySize,
              undefined,
              {}
            );
            if (day.closure || day.bookingPaused) return null;
            return day.slots.filter((slot) => slot.available);
          })
          .catch(() => null);
        if (!result) continue;
        const slots = result
          .filter(
            (slot) =>
              preferredMinute === null ||
              withinWindow(slot.time, sibling, input.date, preferredMinute, windowMinutes)
          )
          .map((slot) => ({ time: slot.time }));
        if (slots.length > 0) found.push({ name: sibling.name, slug: sibling.slug, slots });
      }
      return found;
    },
  };
}

export const groupOverflowService = createGroupOverflowService({
  async listGroupVenues(groupId) {
    const { data } = await venueService.list(1, MAX_OVERFLOW_SIBLINGS + 1, groupId);
    return data;
  },
  async isEmergencyClosed(venueId) {
    const row = await prisma.venue.findUnique({
      where: { id: venueId },
      select: { hostEmergencyClose: true },
    });
    return row?.hostEmergencyClose ?? false;
  },
  getDayAvailability: availabilityService.getDayAvailability,
  runWithVenueContext,
});
