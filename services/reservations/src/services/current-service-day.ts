import { currentServiceDateV2, expandSectionBlocks } from "@mbe/availability";
import { loadConfigStateV2 } from "./availability-config-v2.js";
import { prisma } from "./database.js";
import { venueLocalDateString } from "./slot-rules.js";

/**
 * The service day "tonight" means: after midnight it is still the day that opened, which the
 * calendar date is not. A venue whose hours cannot be read falls back to its calendar date.
 */
export async function currentServiceDay(venueId: string, now: Date): Promise<string> {
  const stateV2 = await loadConfigStateV2(prisma, venueId, now);
  if (stateV2) {
    return currentServiceDateV2(
      {
        timezone: stateV2.timezone,
        config: {
          ...stateV2.effective,
          availabilityBlocks: expandSectionBlocks(
            stateV2.effective.availabilityBlocks,
            stateV2.sectionMembership
          ),
        },
        sectionMembership: stateV2.sectionMembership,
      },
      now
    );
  }
  const venue = await prisma.venue.findUnique({
    where: { id: venueId },
    select: { ianaTimezone: true },
  });
  return venueLocalDateString(now, venue?.ianaTimezone ?? "UTC");
}
