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
/**
 * Optimal non-overlapping subset per table via weighted interval scheduling DP (O(n log n)).
 * Maximizes total projected revenue (`experience.spend * partySize`), breaking ties by
 * total accepted count. Strictly dominates greedy earliest-finish-first when higher-revenue
 * experiences overlap shorter lower-revenue openings.
 */
export function consolidate(options: Opening[]): Opening[] {
  const byTable = new Map<string, Opening[]>();
  for (const option of options) {
    const list = byTable.get(option.tableId);
    if (list) list.push(option);
    else byTable.set(option.tableId, [option]);
  }

  const finishMs = (o: Opening) => Date.parse(o.end) + o.buffer * 60000;
  const startMs = (o: Opening) => Date.parse(o.time);
  const revenueOf = (o: Opening) => o.experience.spend * o.partySize;

  const selected: Opening[] = [];

  for (const tableOptions of byTable.values()) {
    const sorted = [...tableOptions].sort(
      (a, b) => finishMs(a) - finishMs(b) || startMs(a) - startMs(b) || revenueOf(b) - revenueOf(a)
    );
    const n = sorted.length;
    if (n === 0) continue;
    const finishes = sorted.map(finishMs);

    // Binary search largest index j < i with finishes[j] <= startMs(sorted[i]).
    const pred = new Array<number>(n).fill(-1);
    for (let i = 0; i < n; i += 1) {
      const target = startMs(sorted[i]!);
      let lo = 0;
      let hi = i - 1;
      let found = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (finishes[mid]! <= target) {
          found = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      pred[i] = found;
    }

    const dpRevenue = new Array<number>(n).fill(0);
    const dpCount = new Array<number>(n).fill(0);
    const took = new Array<boolean>(n).fill(false);

    for (let i = 0; i < n; i += 1) {
      const item = sorted[i]!;
      const p = pred[i]!;
      const takeRev = revenueOf(item) + (p >= 0 ? dpRevenue[p]! : 0);
      const takeCnt = 1 + (p >= 0 ? dpCount[p]! : 0);
      const skipRev = i > 0 ? dpRevenue[i - 1]! : 0;
      const skipCnt = i > 0 ? dpCount[i - 1]! : 0;

      if (takeRev > skipRev || (takeRev === skipRev && takeCnt >= skipCnt)) {
        dpRevenue[i] = takeRev;
        dpCount[i] = takeCnt;
        took[i] = true;
      } else {
        dpRevenue[i] = skipRev;
        dpCount[i] = skipCnt;
        took[i] = false;
      }
    }

    const picked: Opening[] = [];
    for (let i = n - 1; i >= 0;) {
      if (took[i]) {
        picked.push(sorted[i]!);
        i = pred[i]!;
      } else {
        i -= 1;
      }
    }
    picked.reverse();
    selected.push(...picked);
  }

  return selected;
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
