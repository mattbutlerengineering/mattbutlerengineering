import {
  ReservationSourceSchema,
  type ChannelAttributionEntry,
  type ChannelAttributionSummary,
  type EndOfServiceSummary,
  type ReservationSource,
} from "@mbe/types";
import { prisma } from "./database.js";

/**
 * Counts-only end-of-service summary (#9482, #12879). Like booking-metrics, it never
 * returns a reservation id, guest name, email or phone.
 *
 * - covers: sum of party sizes of COMPLETED reservations (the only status that
 *   means the party was seated and served; CONFIRMED is still expected).
 * - tableTurns: COMPLETED reservations, one completed seating each.
 * - noShows: NO_SHOW reservations.
 * - averageRating: every guest rating left on that date's reservations. Read from
 *   the feedback rows, because only a low rating opens a recovery case.
 * - attribution: per-channel covers and charged deposit revenue, less refunds, for COMPLETED
 *   reservations, plus direct-channel totals (every guest-facing channel except staff).
 *
 * A booking's `date` is the service day it opened on (ADR-029), stored as a
 * venue-local civil date at UTC midnight, so filtering on it keeps a 23:30
 * local seating (already tomorrow in UTC) on the right service day.
 */

export interface GetEndOfServiceSummaryParams {
  venueId: string;
  /** Venue-local service date, YYYY-MM-DD. */
  date: string;
}

interface DepositMoney {
  amountCents: number;
  status: string;
  feeAmountCents: number | null;
  postCaptureRefundCents: number | null;
}

/**
 * What the venue has of a deposit. A `held` one is only an authorisation or a saved card, so
 * nothing was charged; money given back after the charge does not count (#14406). A
 * `partial_refunded` one kept only its fee, such as a table upgrade (#14805).
 */
function collectedCents(deposit: DepositMoney | null): number {
  if (deposit?.status !== "applied" && deposit?.status !== "partial_refunded") return 0;
  const chargedCents =
    deposit.status === "applied" ? deposit.amountCents : (deposit.feeAmountCents ?? 0);
  return Math.max(0, chargedCents - (deposit.postCaptureRefundCents ?? 0));
}

function isDirectSource(source: ReservationSource): boolean {
  return source !== "staff";
}

function summarizeAttribution(
  rows: ReadonlyArray<{
    source: string | null;
    partySize: number;
    deposit: DepositMoney | null;
  }>
): ChannelAttributionSummary {
  const buckets = new Map<ReservationSource, ChannelAttributionEntry>();
  let directCovers = 0;
  let directDepositCents = 0;
  let totalDepositCents = 0;

  for (const row of rows) {
    const depositCents = collectedCents(row.deposit);
    totalDepositCents += depositCents;

    const parsed = ReservationSourceSchema.safeParse(row.source);
    if (!parsed.success) continue;
    const source = parsed.data;

    const entry = buckets.get(source) ?? {
      source,
      covers: 0,
      reservations: 0,
      depositCents: 0,
    };
    entry.covers += row.partySize;
    entry.reservations += 1;
    entry.depositCents += depositCents;
    buckets.set(source, entry);

    if (isDirectSource(source)) {
      directCovers += row.partySize;
      directDepositCents += depositCents;
    }
  }

  const bySource = [...buckets.values()].sort(
    (a, b) => b.covers - a.covers || a.source.localeCompare(b.source)
  );

  return {
    directCovers,
    directDepositCents,
    totalDepositCents,
    bySource,
  };
}

async function getSummary(params: GetEndOfServiceSummaryParams): Promise<EndOfServiceSummary> {
  const { venueId, date } = params;
  const serviceDate = new Date(`${date}T00:00:00.000Z`);
  const [groups, completedRows, ratings] = await Promise.all([
    prisma.reservation.groupBy({
      by: ["status"],
      where: { venueId, date: serviceDate },
      _count: true,
      _sum: { partySize: true },
    }),
    prisma.reservation.findMany({
      where: { venueId, date: serviceDate, status: "COMPLETED" },
      select: {
        source: true,
        partySize: true,
        deposit: {
          select: {
            amountCents: true,
            status: true,
            feeAmountCents: true,
            postCaptureRefundCents: true,
          },
        },
      },
    }),
    prisma.guestFeedback.aggregate({
      where: { venueId, reservation: { date: serviceDate } },
      _avg: { rating: true },
    }),
  ]);

  const completed = groups.find((g) => g.status === "COMPLETED");
  const noShow = groups.find((g) => g.status === "NO_SHOW");

  return {
    date,
    venueId,
    covers: completed?._sum?.partySize ?? 0,
    tableTurns: completed?._count ?? 0,
    noShows: noShow?._count ?? 0,
    // Filled by the Lost Demand Ledger (#9484).
    turnedAway: null,
    averageRating: ratings._avg.rating,
    attribution: summarizeAttribution(completedRows),
  };
}

export const endOfServiceSummaryService = { getSummary };
