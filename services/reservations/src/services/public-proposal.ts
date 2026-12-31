import { createHash, timingSafeEqual } from "node:crypto";
import { depositIn, toPublicVenueTheme, type VenueTheme } from "@mbe/types";
import { prisma } from "./database.js";
import { assumeAppRole } from "./assume-app-role.js";
import { answerClosed, resolveEventTimePair } from "./event-window.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { nightOfVenueFields, type VenueAddress } from "./night-of-venue.js";

/** A link token is 32 random bytes, base64url-encoded: 43 characters. */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export type PublicProposalStatus =
  "SENT" | "ACCEPTED" | "CHANGES_REQUESTED" | "DECLINED" | "EXPIRED";

export interface PublicProposalCancellationPolicy {
  freeCancellationHours: number;
  lateCancellationFeePercent: number | null;
  noShowFeePercent: number | null;
}

export interface PublicProposalView {
  venue: {
    name: string;
    slug: string;
    currencyCode: string;
    address?: VenueAddress;
    phone?: string;
    theme?: VenueTheme;
    cancellationPolicy?: PublicProposalCancellationPolicy;
  };
  /** The requested event date, YYYY-MM-DD. */
  date: string;
  /** Venue-local start time, HH:MM, when set on the proposal or request. */
  startTime: string | null;
  /** Venue-local end time, HH:MM, when set on the proposal or request. */
  endTime: string | null;
  status: PublicProposalStatus;
  seatCount: number;
  pricePerHeadCents: number | null;
  minimumSpendCents: number | null;
  depositCents: number;
  arrangement: { tableIds: string[] };
  floorPlan: { id: string; name: string; layoutJson: unknown } | null;
  tables: Array<{
    id: string;
    name: string;
    capacity: number;
    floorPlanId: string | null;
    shapeMetadata: unknown;
  }>;
}

export type PublicProposalLookup = { kind: "ok"; view: PublicProposalView } | { kind: "missing" };

/** Mirrors `eventProposal.ts`: only this digest of the link token is ever stored. */
export const hashProposalToken = (token: string): string =>
  createHash("sha256").update(token).digest("hex");

function sameHash(stored: string | null, presented: string): boolean {
  if (!stored || stored.length !== presented.length) return false;
  return timingSafeEqual(Buffer.from(stored), Buffer.from(presented));
}

/** Which venue owns this token hash; `null` when none does. Runs before any venue context exists. */
export async function resolveProposalVenueId(tokenHash: string): Promise<string | null> {
  const rows = await prisma.$transaction(async (tx) => {
    await assumeAppRole(tx);
    return tx.$queryRaw<Array<{ app_resolve_proposal_venue_id: string | null }>>`
      SELECT app_resolve_proposal_venue_id(${tokenHash}) AS app_resolve_proposal_venue_id
    `;
  });
  return rows[0]?.app_resolve_proposal_venue_id ?? null;
}

function tableIdsOf(arrangement: unknown): string[] {
  const ids = (arrangement as { tableIds?: unknown } | null)?.tableIds;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
}

/**
 * The Big Table (#11813): the guest-facing, login-free view of a sent proposal. The view is
 * rebuilt field by field so a schema change can never leak the request's guest identity,
 * notes or ids. Unknown, malformed and mis-scoped tokens are all `missing`.
 */
export async function getProposalPublicView(
  token: string,
  now: Date = new Date()
): Promise<PublicProposalLookup> {
  if (!TOKEN_PATTERN.test(token)) return { kind: "missing" };
  const tokenHash = hashProposalToken(token);
  const venueId = await resolveProposalVenueId(tokenHash);
  if (!venueId) return { kind: "missing" };

  return inVenueTransaction(prisma, venueId, async (tx): Promise<PublicProposalLookup> => {
    const row = await tx.eventProposal.findFirst({
      where: { tokenHash, venueId },
      include: {
        request: { select: { requestedDate: true, startTime: true, endTime: true } },
        venue: {
          select: {
            name: true,
            slug: true,
            currencyCode: true,
            ianaTimezone: true,
            settings: true,
            freeCancellationHours: true,
            lateCancellationFeePercent: true,
            noShowFeePercent: true,
          },
        },
      },
    });
    if (!row || !sameHash(row.tokenHash, tokenHash)) return { kind: "missing" };

    const lapsed = row.status === "SENT" && (await answerClosed(tx, venueId, row, now));
    const status: PublicProposalStatus =
      lapsed || row.status === "EXPIRED"
        ? "EXPIRED"
        : row.status === "ACCEPTED" ||
            row.status === "DECLINED" ||
            row.status === "CHANGES_REQUESTED"
          ? row.status
          : "SENT";
    const tableIds = tableIdsOf(row.arrangement);
    const showPlan = status === "SENT" || status === "ACCEPTED";

    const tables = showPlan
      ? await tx.table.findMany({
          where: { id: { in: tableIds }, venueId },
          select: { id: true, name: true, capacity: true, floorPlanId: true, shapeMetadata: true },
        })
      : [];
    const planId = tables.find((t) => t.floorPlanId)?.floorPlanId ?? null;
    const plan = planId
      ? await tx.floorPlan.findFirst({
          where: { id: planId, venueId },
          select: { id: true, name: true, layoutJson: true },
        })
      : null;

    const timePair = resolveEventTimePair(row, row.request);
    const theme = toPublicVenueTheme((row.venue.settings as { theme?: unknown } | null)?.theme);
    const { address, phone } = nightOfVenueFields(row.venue.settings);
    const cancellationPolicy =
      row.venue.freeCancellationHours != null
        ? {
            freeCancellationHours: row.venue.freeCancellationHours,
            lateCancellationFeePercent: row.venue.lateCancellationFeePercent ?? null,
            noShowFeePercent: row.venue.noShowFeePercent ?? null,
          }
        : undefined;

    return {
      kind: "ok",
      view: {
        venue: {
          name: row.venue.name,
          slug: row.venue.slug,
          currencyCode: row.venue.currencyCode,
          ...(address ? { address } : {}),
          ...(phone ? { phone } : {}),
          ...(theme ? { theme } : {}),
          ...(cancellationPolicy ? { cancellationPolicy } : {}),
        },
        date: row.request.requestedDate.toISOString().slice(0, 10),
        startTime: timePair.startTime,
        endTime: timePair.endTime,
        status,
        seatCount: row.seatCount,
        pricePerHeadCents: row.pricePerHeadCents,
        minimumSpendCents: row.minimumSpendCents,
        // An accepted proposal states what was agreed, paid or not.
        depositCents:
          row.status === "ACCEPTED"
            ? row.depositCents
            : depositIn(row.venue.currencyCode, row.depositCents),
        arrangement: { tableIds },
        floorPlan: plan ? { id: plan.id, name: plan.name, layoutJson: plan.layoutJson } : null,
        tables: tables.map((t) => ({
          id: t.id,
          name: t.name,
          capacity: t.capacity,
          floorPlanId: t.floorPlanId,
          shapeMetadata: t.shapeMetadata,
        })),
      },
    };
  });
}
