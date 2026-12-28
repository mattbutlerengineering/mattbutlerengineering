import type {
  VenueGroupTonight,
  VenueGroupTonightTotals,
  VenueGroupTonightVenue,
} from "@mbe/types";
import { currentServiceDay, serviceDayStart } from "./current-service-day.js";
import { prisma } from "./database.js";
import { sittingsOf } from "./departed-parties.js";
import { getMemberVenueIds } from "./member-venues.js";
import { runWithVenueContext } from "./venue-context-store.js";

/** How early a party at an occupied table counts as seated without asking the table history. */
const SEATED_EARLY_WINDOW_MS = 15 * 60_000;

/**
 * Counts-only Group Tonight portfolio aggregator (#13699).
 *
 * Authorization & RLS (ADR-020, ADR-026):
 * - Reads the caller's active `VenueMembership` venue IDs (`venue_memberships`
 *   has no RLS policy).
 * - Fans out one venue at a time inside its own `runWithVenueContext(venueId, ...)`
 *   call — zero cross-venue bypass (`app_cross_venue_venues` is never used).
 * - Filters strictly to venues whose `venueGroupId === groupId`. If that
 *   intersection is empty, returns `{ kind: "forbidden" }` so the route
 *   answers 403 without leaking whether the group or any other venue exists.
 *
 * Privacy:
 * - Aggregates counts, sums, and max wait estimates only. Zero guest PII,
 *   zero reservation IDs, zero guest names/emails/phones.
 */

export type VenueGroupTonightResult =
  { kind: "ok"; data: VenueGroupTonight } | { kind: "forbidden" };

const VENUE_NAME_COLLATOR = new Intl.Collator("en-US");

interface AuthorizedGroupVenue {
  id: string;
  name: string;
  slug: string;
  ianaTimezone: string;
  currencyCode: string;
  hostEmergencyClose: boolean;
}

/** Covers of the parties sat earlier than that, which the table history names (#14427). */
async function coversSeatedEarly(venueId: string, serviceDate: Date, now: Date): Promise<number> {
  const rows = await prisma.reservation.findMany({
    where: {
      venueId,
      date: serviceDate,
      status: "CONFIRMED",
      table: { status: "OCCUPIED" },
      startTime: { gt: new Date(now.getTime() + SEATED_EARLY_WINDOW_MS) },
    },
    select: {
      id: true,
      tableId: true,
      startTime: true,
      endTime: true,
      partySize: true,
      combination: { select: { members: { select: { tableId: true } } } },
    },
  });
  const bookings = rows.map(({ combination, ...row }) => ({
    ...row,
    occupiedTableIds: combination?.members.map((m) => m.tableId) ?? [],
  }));
  const sittings = await sittingsOf(prisma, venueId, now, bookings);
  return [...sittings]
    .filter(([, { seated }]) => seated.length > 0)
    .reduce((covers, [{ partySize }]) => covers + partySize, 0);
}

async function aggregateVenueTonight(
  venue: AuthorizedGroupVenue,
  now: Date
): Promise<VenueGroupTonightVenue> {
  // The venue's own service day (ADR-029), which after midnight is still the one that opened.
  const serviceDate = await currentServiceDay(venue.id, now);
  const listBegan = await serviceDayStart(venue.id, now);
  const serviceDateUtc = new Date(`${serviceDate}T00:00:00.000Z`);

  const [reservationGroups, seatedAgg, waitlistAgg, openDepositAgg, lostDemandAgg] =
    await Promise.all([
      prisma.reservation.groupBy({
        by: ["status"],
        where: {
          venueId: venue.id,
          date: serviceDateUtc,
          status: { in: ["PENDING", "CONFIRMED", "COMPLETED"] },
        },
        _sum: { partySize: true },
      }),
      prisma.reservation.aggregate({
        where: {
          venueId: venue.id,
          date: serviceDateUtc,
          // Seated as the Timeline and Host Stand mean it (apps/hospitality utils/seated.ts).
          status: "CONFIRMED",
          table: { status: "OCCUPIED" },
          startTime: { lte: new Date(now.getTime() + SEATED_EARLY_WINDOW_MS) },
          endTime: { gte: now },
        },
        _sum: { partySize: true },
      }),
      prisma.waitlistEntry.aggregate({
        where: {
          venueId: venue.id,
          status: { in: ["waiting", "notified"] },
          createdAt: { gte: listBegan },
        },
        _count: true,
        _max: { estimatedWaitMinutes: true },
      }),
      prisma.deposit.aggregate({
        where: {
          // A deposit never paid stays `pending` after its booking is gone (#14378).
          OR: [
            { status: "held" },
            { status: "pending", reservation: { status: { in: ["PENDING", "CONFIRMED"] } } },
          ],
          reservation: {
            venueId: venue.id,
            date: serviceDateUtc,
          },
        },
        _count: true,
        _sum: { amountCents: true },
      }),
      prisma.noSlotSearch.aggregate({
        where: {
          venueId: venue.id,
          date: serviceDateUtc,
        },
        _sum: { searches: true },
      }),
    ]);

  const earlyCovers = await coversSeatedEarly(venue.id, serviceDateUtc, now);

  let bookedCovers = 0;
  let completedCovers = 0;
  for (const group of reservationGroups) {
    const covers = group._sum?.partySize ?? 0;
    bookedCovers += covers;
    if (group.status === "COMPLETED") {
      completedCovers += covers;
    }
  }

  return {
    venueId: venue.id,
    name: venue.name,
    slug: venue.slug,
    ianaTimezone: venue.ianaTimezone,
    currencyCode: venue.currencyCode,
    serviceDate,
    bookedCovers,
    seatedCovers: (seatedAgg._sum?.partySize ?? 0) + earlyCovers,
    completedCovers,
    activeWaitlistCount: waitlistAgg._count ?? 0,
    maxEstimatedWaitMinutes: waitlistAgg._max?.estimatedWaitMinutes ?? null,
    openDepositExposureCents: openDepositAgg._sum?.amountCents ?? 0,
    openDepositCount: openDepositAgg._count ?? 0,
    lostDemandMissesToday: lostDemandAgg._sum?.searches ?? 0,
    hostEmergencyClose: venue.hostEmergencyClose,
  };
}

function summarizeTotals(venues: readonly VenueGroupTonightVenue[]): VenueGroupTonightTotals {
  let maxEstimatedWaitMinutes: number | null = null;
  let bookedCovers = 0;
  let seatedCovers = 0;
  let completedCovers = 0;
  let activeWaitlistCount = 0;
  let openDepositExposureCents = 0;
  let openDepositCount = 0;
  let lostDemandMissesToday = 0;
  let emergencyClosedCount = 0;

  for (const venue of venues) {
    bookedCovers += venue.bookedCovers;
    seatedCovers += venue.seatedCovers;
    completedCovers += venue.completedCovers;
    activeWaitlistCount += venue.activeWaitlistCount;
    openDepositExposureCents += venue.openDepositExposureCents;
    openDepositCount += venue.openDepositCount;
    lostDemandMissesToday += venue.lostDemandMissesToday;
    if (venue.hostEmergencyClose) {
      emergencyClosedCount += 1;
    }
    if (venue.maxEstimatedWaitMinutes !== null) {
      maxEstimatedWaitMinutes =
        maxEstimatedWaitMinutes === null
          ? venue.maxEstimatedWaitMinutes
          : Math.max(maxEstimatedWaitMinutes, venue.maxEstimatedWaitMinutes);
    }
  }

  return {
    venueCount: venues.length,
    bookedCovers,
    seatedCovers,
    completedCovers,
    activeWaitlistCount,
    maxEstimatedWaitMinutes,
    openDepositExposureCents,
    openDepositCount,
    lostDemandMissesToday,
    emergencyClosedCount,
  };
}

async function getGroupTonight(params: {
  groupId: string;
  userSub: string;
  now?: Date;
}): Promise<VenueGroupTonightResult> {
  const { groupId, userSub, now = new Date() } = params;
  const memberVenueIds = await getMemberVenueIds(userSub);
  if (memberVenueIds.length === 0) {
    return { kind: "forbidden" };
  }

  const candidateRows = await Promise.all(
    memberVenueIds.map((venueId) =>
      runWithVenueContext(venueId, () =>
        prisma.venue.findUnique({
          where: { id: venueId },
          select: {
            id: true,
            venueGroupId: true,
            name: true,
            slug: true,
            ianaTimezone: true,
            currencyCode: true,
            hostEmergencyClose: true,
          },
        })
      )
    )
  );

  const authorizedVenues = candidateRows
    .filter(
      (venue): venue is NonNullable<typeof venue> =>
        venue !== null && venue.venueGroupId === groupId
    )
    .sort((a, b) => VENUE_NAME_COLLATOR.compare(a.name, b.name));

  if (authorizedVenues.length === 0) {
    return { kind: "forbidden" };
  }

  const venues = await Promise.all(
    authorizedVenues.map((venue) =>
      runWithVenueContext(venue.id, () => aggregateVenueTonight(venue, now))
    )
  );

  return {
    kind: "ok",
    data: {
      groupId,
      asOf: now.toISOString(),
      totals: summarizeTotals(venues),
      venues,
    },
  };
}

export const venueGroupTonightService = { getGroupTonight };
