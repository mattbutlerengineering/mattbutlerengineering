import { experiencesSchema, type Experience, type Opening, type VenueSettings } from "@mbe/types";
import { localDateTimeOf } from "@mbe/availability";
import type { Prisma } from "../generated/prisma/index.js";

const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
export function eligible(e: Experience, start: number, size: number) {
  return (
    size >= e.minPartySize &&
    size <= e.maxPartySize &&
    start >= minutes(e.from) &&
    start + e.durationMinutes <= minutes(e.until)
  );
}
export function configured(settings: VenueSettings | null) {
  const parsed = experiencesSchema.safeParse(settings?.goldenHourExperiences);
  if (!parsed.success || new Set(parsed.data.map((e) => e.id)).size !== parsed.data.length)
    return [];
  return parsed.data;
}
// Earliest finish first maximizes non-overlapping stays on each table.
export function consolidate(options: Opening[]) {
  const free = new Map<string, number>();
  const finish = (o: Opening) => Date.parse(o.end) + o.buffer * 60000;
  return [...options]
    .sort((a, b) => finish(a) - finish(b) || b.experience.spend - a.experience.spend)
    .filter((o) => {
      if ((free.get(o.tableId) ?? 0) > Date.parse(o.time)) return false;
      free.set(o.tableId, finish(o));
      return true;
    });
}

// bookSlot holds the venue share lock while checking the accepted terms.
export async function checkExperience(
  tx: Prisma.TransactionClient,
  venueId: string,
  stored: unknown,
  start: Date,
  end: Date,
  size: number
) {
  const venue = await tx.venue.findUniqueOrThrow({
    where: { id: venueId },
    select: { settings: true, ianaTimezone: true },
  });
  const parsed = experiencesSchema.safeParse([stored]);
  const accepted = parsed.data?.[0];
  const current = configured(venue.settings as VenueSettings | null).find(
    (e) => e.id === accepted?.id
  );
  if (
    !current ||
    current.name !== accepted?.name ||
    +end - +start !== current.durationMinutes * 60000 ||
    !eligible(current, localDateTimeOf(start, venue.ianaTimezone).minute, size)
  )
    return { code: "CONFLICT" as const, message: "This experience has changed" };
  return undefined;
}
