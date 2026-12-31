import {
  ACTIVITY_CATEGORIES,
  ACTIVITY_DEFAULT_LIMIT,
  ACTIVITY_MAX_LIMIT,
  type ActivityActorType,
  type ActivityCategory,
  type ActivityDetail,
  type ActivityItem,
  type ActivityPage,
  type ActivityQueryActorType,
} from "@mbe/types";
import { addDays, serviceDayInstant } from "@mbe/availability";
import type { Prisma } from "../generated/prisma/index.js";
import { prisma } from "./database.js";
import { getMemberVenueIds } from "./member-venues.js";
import { actedViaFrom } from "./reservation-events.js";
import { runWithVenueContext } from "./venue-context-store.js";
import { venueService } from "./venue.js";

/**
 * Venue group activity timeline aggregator (#13898).
 *
 * Authorization & RLS (ADR-020, ADR-026):
 * - Non-admins are strictly limited to venues in `getMemberVenueIds(userSub)`.
 * - Admins resolve venues in a group via `venueService.list` (which uses
 *   `app_cross_venue_venues`) or a single venue via `runWithVenueContext`.
 * - Every event table read (`ReservationEvent`, `TableEvent`,
 *   `AvailabilityChange`) runs per venue inside `runWithVenueContext(venueId, ...)`.
 * - Zero guest PII is selected or returned in summaries or details.
 */

const VENUE_NAME_COLLATOR = new Intl.Collator("en-US");
const VALID_CATEGORIES: ReadonlySet<string> = new Set(ACTIVITY_CATEGORIES);
const CURSOR_ID_RE = /^(reservation|table|availability):.+$/;
const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_SEARCH_SCAN = 200;
/** How many scans one search request makes before handing back a cursor to carry on from. */
const MAX_SEARCH_PASSES = 10;

export class InvalidActivityCursorError extends Error {
  constructor() {
    super("Invalid cursor");
    this.name = "InvalidActivityCursorError";
  }
}

export class InvalidActivityFilterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidActivityFilterError";
  }
}

export interface ActivityCursor {
  occurredAt: Date;
  id: string;
}

export function encodeActivityCursor(item: { occurredAt: string; id: string }): string {
  return Buffer.from(JSON.stringify({ t: item.occurredAt, id: item.id })).toString("base64url");
}

export function decodeActivityCursor(cursor: string): ActivityCursor {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (typeof parsed !== "object" || parsed === null) {
      throw new InvalidActivityCursorError();
    }
    const { t, id } = parsed as { t?: unknown; id?: unknown };
    if (typeof t !== "string" || typeof id !== "string" || !CURSOR_ID_RE.test(id)) {
      throw new InvalidActivityCursorError();
    }
    const occurredAt = new Date(t);
    if (Number.isNaN(occurredAt.getTime())) {
      throw new InvalidActivityCursorError();
    }
    return { occurredAt, id };
  } catch (err) {
    if (err instanceof InvalidActivityCursorError) throw err;
    throw new InvalidActivityCursorError();
  }
}

function parseCategories(raw: string | undefined): ActivityCategory[] {
  if (!raw || raw.trim() === "") {
    return [...ACTIVITY_CATEGORIES];
  }
  const parts = raw
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    return [...ACTIVITY_CATEGORIES];
  }
  const unique = new Set<ActivityCategory>();
  for (const part of parts) {
    if (!VALID_CATEGORIES.has(part)) {
      throw new InvalidActivityFilterError(
        `Invalid category "${part}". Expected a comma-separated subset of: ${ACTIVITY_CATEGORIES.join(", ")}`
      );
    }
    unique.add(part as ActivityCategory);
  }
  return [...unique];
}

function parseBoundDate(raw: string, bound: "from" | "to"): Date {
  const trimmed = raw.trim();
  const dateOnly = DATE_ONLY_RE.exec(trimmed);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const candidate = new Date(
      Date.UTC(
        year,
        month - 1,
        day,
        bound === "to" ? 23 : 0,
        bound === "to" ? 59 : 0,
        bound === "to" ? 59 : 0,
        bound === "to" ? 999 : 0
      )
    );
    if (
      candidate.getUTCFullYear() !== year ||
      candidate.getUTCMonth() !== month - 1 ||
      candidate.getUTCDate() !== day
    ) {
      throw new InvalidActivityFilterError(`Invalid calendar date for "${bound}": ${raw}`);
    }
    return candidate;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new InvalidActivityFilterError(
      `Invalid ISO-8601 date or timestamp for "${bound}": ${raw}`
    );
  }
  return parsed;
}

function normalizeActorType(value: string): ActivityActorType {
  if (value === "staff" || value === "guest" || value === "system") {
    return value;
  }
  return "system";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringField(obj: Record<string, unknown> | null, key: string): string | undefined {
  const value = obj?.[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function positiveIntField(obj: Record<string, unknown> | null, key: string): number | undefined {
  const value = obj?.[key];
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined;
}

/** `partial_refunded` would tell staff money went back, when an upgrade fee was charged (#14805). */
function eventStatus(state: Record<string, unknown> | null): string | undefined {
  return positiveIntField(state, "upgradeFeeChargedCents")
    ? "upgrade_fee_charged"
    : (stringField(state, "status") ?? stringField(state, "depositStatus"));
}

function toDateOnlyString(date: Date | null | undefined): string | undefined {
  if (!date) return undefined;
  return date.toISOString().slice(0, 10);
}

function summarizeReservationEvent(input: {
  kind: string;
  partySize?: number;
  tableLabel?: string;
  fromStatus?: string;
  toStatus?: string;
  signal?: string;
  signalMinutes?: number;
  keptTable?: boolean;
}): string {
  const { kind, partySize, tableLabel, fromStatus, toStatus, signal, signalMinutes } = input;
  const party = partySize ? `party of ${partySize}` : "reservation";
  const tableSuffix = tableLabel ? ` · ${tableLabel}` : "";
  switch (kind) {
    case "created":
      return `Reservation created for ${party}${tableSuffix}`;
    case "cancelled":
      return `Reservation cancelled (${party})${tableSuffix}`;
    case "no_show":
      return `Marked no-show (${party})${tableSuffix}`;
    case "moved":
      // A date or time change is also "moved"; only name a destination when the table changed.
      return tableLabel && !input.keptTable
        ? `Reservation moved to ${tableLabel}`
        : `Reservation moved (${party})${tableSuffix}`;
    case "status_changed":
      if (fromStatus && toStatus) {
        return `Reservation status ${fromStatus} → ${toStatus}${tableSuffix}`;
      }
      return `Reservation status changed${tableSuffix}`;
    case "deposit_transition":
      if (fromStatus && toStatus) {
        return `Deposit ${fromStatus} → ${toStatus}${tableSuffix}`;
      }
      return `Deposit status updated${tableSuffix}`;
    case "guest_signal":
      if (signal === "running-late") {
        return signalMinutes
          ? `Guest signaled running ${signalMinutes} min late${tableSuffix}`
          : `Guest signaled running late${tableSuffix}`;
      }
      if (signal === "arrived") {
        return `Guest signaled arrived${tableSuffix}`;
      }
      return `Guest update received${tableSuffix}`;
    case "transition_rejected":
      return `Reservation transition rejected${tableSuffix}`;
    case "updated":
      return `Reservation updated (${party})${tableSuffix}`;
    default:
      return `Reservation ${kind.replaceAll("_", " ")}${tableSuffix}`;
  }
}

function eventActorWhere(actorType: ActivityQueryActorType | undefined): {
  actorType?: string;
  actedVia?: string;
} {
  if (!actorType) return {};
  if (actorType === "agent") return { actedVia: "agent" };
  return { actorType };
}

function buildDateRangeFilter(
  fromDate: Date | undefined,
  toDate: Date | undefined
): Prisma.DateTimeFilter | undefined {
  if (!fromDate && !toDate) return undefined;
  return {
    ...(fromDate ? { gte: fromDate } : {}),
    ...(toDate ? { lte: toDate } : {}),
  };
}

/** First instant of a calendar day in the venue's zone. 01:00 covers a DST change that skips midnight. */
function dayStart(day: string, timezone: string): Date {
  return (
    serviceDayInstant(day, 0, timezone) ??
    serviceDayInstant(day, 60, timezone) ??
    new Date(`${day}T00:00:00.000Z`)
  );
}

/** A date-only bound names a day at the venue, not a UTC day; full timestamps stay as given. */
function venueBound(
  raw: string | undefined,
  parsed: Date | undefined,
  bound: "from" | "to",
  timezone: string
): Date | undefined {
  const day = raw?.trim();
  if (!day || !DATE_ONLY_RE.test(day)) return parsed;
  if (bound === "from") return dayStart(day, timezone);
  const nextDay = addDays(day, 1);
  // Nothing follows 9999-12-31 in this format: keep the parsed end of that day.
  return nextDay.length === day.length
    ? new Date(dayStart(nextDay, timezone).getTime() - 1)
    : parsed;
}

type KeysetWhere<Column extends string> = {
  OR?: Array<Partial<Record<Column, Prisma.DateTimeFilter | Date>> & { id?: { lt: string } }>;
};

/**
 * Rows of one category that sort after the cursor in the merged (occurredAt, id) order. The
 * database must skip what earlier pages showed: dropping those rows after `take` leaves a full
 * page looking like the last one (#14226). Merged ids are `category:id`, so at the cursor's own
 * instant a category sorting below the cursor's is wholly unseen and one sorting above it is done.
 */
function afterCursor<Column extends string>(
  column: Column,
  category: ActivityCategory,
  cursor: ActivityCursor | undefined
): KeysetWhere<Column> {
  if (!cursor) return {};
  const prefix = `${category}:`;
  const at = (range: Prisma.DateTimeFilter | Date) =>
    ({ [column]: range }) as Partial<Record<Column, Prisma.DateTimeFilter | Date>>;
  const { occurredAt, id } = cursor;
  if (id.startsWith(prefix)) {
    return {
      OR: [at({ lt: occurredAt }), { ...at(occurredAt), id: { lt: id.slice(prefix.length) } }],
    };
  }
  return { OR: [at(prefix < id ? { lte: occurredAt } : { lt: occurredAt })] };
}

interface AuthorizedVenue {
  id: string;
  name: string;
  venueGroupId: string | null;
  venueGroup: { id: string; name: string } | null;
  ianaTimezone: string;
}

export type ActivityResult =
  { kind: "ok"; data: ActivityPage } | { kind: "forbidden" } | { kind: "not_found" };

export interface ListActivityParams {
  venueGroupId?: string;
  venueId?: string;
  categories?: string;
  actorType?: ActivityQueryActorType;
  from?: string;
  to?: string;
  q?: string;
  /** See `ActivityQuerySchema.shown`. */
  shown?: string;
  cursor?: string;
  limit?: number;
  userSub: string;
  isAdmin: boolean;
}

async function loadVenueMeta(venueId: string): Promise<AuthorizedVenue | null> {
  return runWithVenueContext(venueId, () =>
    prisma.venue.findUnique({
      where: { id: venueId },
      select: {
        id: true,
        name: true,
        venueGroupId: true,
        ianaTimezone: true,
        venueGroup: { select: { id: true, name: true } },
      },
    })
  );
}

async function resolveAuthorizedVenues(params: {
  venueGroupId?: string;
  venueId?: string;
  userSub: string;
  isAdmin: boolean;
}): Promise<
  | { kind: "ok"; venues: AuthorizedVenue[]; venueGroup: { id: string; name: string } | null }
  | { kind: "forbidden" }
  | { kind: "not_found" }
> {
  const { venueGroupId, venueId, userSub, isAdmin } = params;

  if (isAdmin) {
    if (venueGroupId) {
      const groupVenuesPage = await venueService.list(1, 100, venueGroupId);
      const allGroupVenues: AuthorizedVenue[] = groupVenuesPage.data.map((v) => ({
        id: v.id,
        name: v.name,
        venueGroupId: v.venueGroupId,
        ianaTimezone: v.ianaTimezone,
        venueGroup: v.venueGroup ? { id: v.venueGroup.id, name: v.venueGroup.name } : null,
      }));
      if (allGroupVenues.length === 0) {
        return { kind: "not_found" };
      }
      if (venueId) {
        const match = allGroupVenues.find((v) => v.id === venueId);
        if (!match) {
          return { kind: "not_found" };
        }
        return {
          kind: "ok",
          venues: [match],
          venueGroup: match.venueGroup,
        };
      }
      allGroupVenues.sort((a, b) => VENUE_NAME_COLLATOR.compare(a.name, b.name));
      return {
        kind: "ok",
        venues: allGroupVenues,
        venueGroup: allGroupVenues[0]?.venueGroup ?? null,
      };
    }

    if (venueId) {
      const venue = await loadVenueMeta(venueId);
      if (!venue) {
        return { kind: "not_found" };
      }
      return {
        kind: "ok",
        venues: [venue],
        venueGroup: venue.venueGroup,
      };
    }

    return { kind: "not_found" };
  }

  // Non-admin path: strictly intersect with caller's active VenueMembership venue IDs.
  const memberVenueIds = await getMemberVenueIds(userSub);
  if (memberVenueIds.length === 0) {
    return { kind: "forbidden" };
  }

  if (venueId && !memberVenueIds.includes(venueId)) {
    return { kind: "forbidden" };
  }

  const candidateIds = venueId ? [venueId] : memberVenueIds;
  const loaded = await Promise.all(candidateIds.map((id) => loadVenueMeta(id)));
  let authorized = loaded.filter((v): v is AuthorizedVenue => v !== null);

  if (venueGroupId) {
    authorized = authorized.filter((v) => v.venueGroupId === venueGroupId);
  }

  if (authorized.length === 0) {
    return { kind: "forbidden" };
  }

  authorized.sort((a, b) => VENUE_NAME_COLLATOR.compare(a.name, b.name));
  const venueGroup = venueGroupId
    ? (authorized[0]?.venueGroup ?? null)
    : authorized.every((v) => v.venueGroupId && v.venueGroupId === authorized[0]?.venueGroupId)
      ? (authorized[0]?.venueGroup ?? null)
      : null;

  return { kind: "ok", venues: authorized, venueGroup };
}

async function fetchVenueEvents(
  venue: AuthorizedVenue,
  options: {
    categories: ReadonlySet<ActivityCategory>;
    actorType: ActivityQueryActorType | undefined;
    dateFilter: Prisma.DateTimeFilter | undefined;
    cursor: ActivityCursor | undefined;
    take: number;
  }
): Promise<ActivityItem[]> {
  const { categories, actorType, dateFilter, cursor, take } = options;
  const actorWhere = eventActorWhere(actorType);

  return runWithVenueContext(venue.id, async () => {
    const [reservationRows, tableRows, availabilityRows] = await Promise.all([
      categories.has("reservation")
        ? prisma.reservationEvent.findMany({
            where: {
              venueId: venue.id,
              ...(dateFilter ? { createdAt: dateFilter } : {}),
              ...afterCursor("createdAt", "reservation", cursor),
              ...actorWhere,
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take,
            select: {
              id: true,
              reservationId: true,
              kind: true,
              actorType: true,
              actorId: true,
              actedVia: true,
              fromState: true,
              toState: true,
              createdAt: true,
              reservation: {
                select: {
                  date: true,
                  startTime: true,
                  partySize: true,
                  tableId: true,
                  table: {
                    select: {
                      name: true,
                      tableNumber: true,
                      floorPlanId: true,
                    },
                  },
                },
              },
            },
          })
        : Promise.resolve([]),
      categories.has("table")
        ? prisma.tableEvent.findMany({
            where: {
              venueId: venue.id,
              ...(dateFilter ? { createdAt: dateFilter } : {}),
              ...afterCursor("createdAt", "table", cursor),
              ...actorWhere,
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take,
            select: {
              id: true,
              tableId: true,
              fromStatus: true,
              toStatus: true,
              actorType: true,
              actorId: true,
              reservationId: true,
              actedVia: true,
              createdAt: true,
              table: {
                select: {
                  name: true,
                  tableNumber: true,
                  floorPlanId: true,
                },
              },
            },
          })
        : Promise.resolve([]),
      categories.has("availability") && actorType !== "guest" && actorType !== "system"
        ? prisma.availabilityChange.findMany({
            where: {
              venueId: venue.id,
              ...(dateFilter ? { at: dateFilter } : {}),
              ...afterCursor("at", "availability", cursor),
              ...(actorType === "agent" ? { actedVia: "agent" } : {}),
            },
            orderBy: [{ at: "desc" }, { id: "desc" }],
            take,
            select: {
              id: true,
              actorId: true,
              actorName: true,
              actedVia: true,
              at: true,
              kind: true,
              summary: true,
              affectedFrom: true,
              notifiedGuests: true,
              revertedById: true,
            },
          })
        : Promise.resolve([]),
    ]);

    const items: ActivityItem[] = [];

    // Each event stores the table it happened on; the joined reservation holds today's.
    const eventTableId = (row: (typeof reservationRows)[number]): string | undefined =>
      stringField(isRecord(row.toState) ? row.toState : null, "tableId") ??
      stringField(isRecord(row.fromState) ? row.fromState : null, "tableId");
    const leftTableIds = new Set(
      reservationRows.flatMap((row) => {
        const id = eventTableId(row);
        return id && id !== row.reservation?.tableId ? [id] : [];
      })
    );
    const leftTables = new Map(
      (leftTableIds.size > 0
        ? await prisma.table.findMany({
            where: { venueId: venue.id, id: { in: [...leftTableIds] } },
            select: { id: true, name: true, tableNumber: true, floorPlanId: true },
          })
        : []
      ).map((table) => [table.id, table])
    );

    for (const row of reservationRows) {
      const fromObj = isRecord(row.fromState) ? row.fromState : null;
      const toObj = isRecord(row.toState) ? row.toState : null;
      const fromStatus = eventStatus(fromObj);
      const toStatus = eventStatus(toObj);
      const partySize =
        positiveIntField(toObj, "partySize") ??
        positiveIntField(fromObj, "partySize") ??
        (row.reservation?.partySize && row.reservation.partySize > 0
          ? row.reservation.partySize
          : undefined);
      const tableId = eventTableId(row) ?? row.reservation?.tableId;
      const table =
        tableId === row.reservation?.tableId
          ? row.reservation?.table
          : leftTables.get(tableId ?? "");
      const tableNumber = table?.tableNumber ?? table?.name ?? undefined;
      const fromTableId = stringField(fromObj, "tableId");
      const keptTable = fromTableId !== undefined && fromTableId === stringField(toObj, "tableId");
      const serviceDate =
        stringField(toObj, "date")?.slice(0, 10) ??
        stringField(fromObj, "date")?.slice(0, 10) ??
        toDateOnlyString(row.reservation?.date);
      const startTime =
        stringField(toObj, "startTime") ??
        stringField(fromObj, "startTime") ??
        row.reservation?.startTime?.toISOString();
      const signal = stringField(toObj, "signal");
      const signalMinutes = positiveIntField(toObj, "minutes");

      const detail: ActivityDetail = {
        reservationId: row.reservationId,
        ...(tableId ? { tableId } : {}),
        ...(tableNumber ? { tableNumber } : {}),
        ...(table?.floorPlanId ? { floorPlanId: table.floorPlanId } : {}),
        ...(serviceDate ? { serviceDate } : {}),
        ...(startTime ? { startTime } : {}),
        ...(partySize ? { partySize } : {}),
        ...(fromStatus ? { fromStatus } : {}),
        ...(toStatus ? { toStatus } : {}),
        ...(signal ? { signal } : {}),
        ...(signalMinutes ? { signalMinutes } : {}),
        ...(row.kind === "moved" ? { movedTable: !keptTable } : {}),
      };

      items.push({
        id: `reservation:${row.id}`,
        category: "reservation",
        kind: row.kind,
        occurredAt: row.createdAt.toISOString(),
        venueId: venue.id,
        venueName: venue.name,
        actorType: normalizeActorType(row.actorType),
        actorId: row.actorId ?? null,
        actorName: null,
        actedVia: actedViaFrom(row.actedVia),
        summary: summarizeReservationEvent({
          kind: row.kind,
          partySize,
          tableLabel: tableNumber,
          fromStatus,
          toStatus,
          signal,
          signalMinutes,
          keptTable,
        }),
        detail,
      });
    }

    for (const row of tableRows) {
      const tableNumber = row.table?.tableNumber ?? row.table?.name ?? undefined;
      const tableLabel = tableNumber ?? "Table";
      const detail: ActivityDetail = {
        tableId: row.tableId,
        ...(tableNumber ? { tableNumber } : {}),
        ...(row.table?.floorPlanId ? { floorPlanId: row.table.floorPlanId } : {}),
        ...(row.reservationId ? { reservationId: row.reservationId } : {}),
        fromStatus: row.fromStatus,
        toStatus: row.toStatus,
      };

      items.push({
        id: `table:${row.id}`,
        category: "table",
        kind: "status_changed",
        occurredAt: row.createdAt.toISOString(),
        venueId: venue.id,
        venueName: venue.name,
        actorType: normalizeActorType(row.actorType),
        actorId: row.actorId ?? null,
        actorName: null,
        actedVia: actedViaFrom(row.actedVia),
        summary: `${tableLabel} status ${row.fromStatus} → ${row.toStatus}`,
        detail,
      });
    }

    for (const row of availabilityRows) {
      const serviceDate = toDateOnlyString(row.affectedFrom);
      const detail: ActivityDetail = {
        availabilityChangeId: row.id,
        ...(serviceDate ? { serviceDate } : {}),
        notifiedGuests: row.notifiedGuests,
        reverted: row.revertedById !== null,
      };

      items.push({
        id: `availability:${row.id}`,
        category: "availability",
        kind: row.kind,
        occurredAt: row.at.toISOString(),
        venueId: venue.id,
        venueName: venue.name,
        actorType: "staff",
        actorId: row.actorId,
        actorName: row.actorName ?? null,
        actedVia: actedViaFrom(row.actedVia),
        summary: row.summary,
        detail,
      });
    }

    return items;
  });
}

/** The codes a caller can name an entry by (`ActivityQuerySchema.shown`). */
function searchCodes({ category, kind, detail, actorType, actorName }: ActivityItem): string[] {
  const codes = [`${category}:${kind}`];
  // A screen names a nameless entry by its actor type ("By Staff").
  if (!actorName) codes.push(`actor:${actorType}`);
  if (detail?.signal) codes.push(`signal:${detail.signal}`);
  const statusOf = kind === "deposit_transition" ? "deposit" : category;
  if (kind === "status_changed" || kind === "deposit_transition") {
    codes.push(`${statusOf}:${detail?.fromStatus}`, `${statusOf}:${detail?.toStatus}`);
  }
  return codes;
}

function matchesSearch(item: ActivityItem, query: string, shown: ReadonlySet<string>): boolean {
  if (searchCodes(item).some((code) => shown.has(code))) return true;
  const haystack = [
    item.summary,
    item.kind,
    item.actorName ?? "",
    item.venueName,
    item.detail?.tableNumber ?? "",
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(query);
}

export async function listActivity(params: ListActivityParams): Promise<ActivityResult> {
  if (!params.venueGroupId && !params.venueId) {
    throw new InvalidActivityFilterError("Either venueGroupId or venueId is required");
  }

  const limit = Math.min(Math.max(params.limit ?? ACTIVITY_DEFAULT_LIMIT, 1), ACTIVITY_MAX_LIMIT);
  const categories = new Set(parseCategories(params.categories));
  const fromDate = params.from ? parseBoundDate(params.from, "from") : undefined;
  const toDate = params.to ? parseBoundDate(params.to, "to") : undefined;
  const cursor = params.cursor ? decodeActivityCursor(params.cursor) : undefined;
  const search = params.q?.trim().toLowerCase() ?? "";
  const shown = new Set(params.shown?.split(","));

  const auth = await resolveAuthorizedVenues({
    venueGroupId: params.venueGroupId,
    venueId: params.venueId,
    userSub: params.userSub,
    isAdmin: params.isAdmin,
  });

  if (auth.kind !== "ok") {
    return auth;
  }

  const venuesList = auth.venues.map((v) => ({ id: v.id, name: v.name }));
  /** The next `take` events across every venue and category, newest first. */
  const scan = async (after: ActivityCursor | undefined, take: number) => {
    const perVenue = await Promise.all(
      auth.venues.map((venue) =>
        fetchVenueEvents(venue, {
          categories,
          actorType: params.actorType,
          dateFilter: buildDateRangeFilter(
            venueBound(params.from, fromDate, "from", venue.ianaTimezone),
            venueBound(params.to, toDate, "to", venue.ianaTimezone)
          ),
          cursor: after,
          take,
        })
      )
    );
    const cursorMs = after?.occurredAt.getTime() ?? 0;
    return perVenue
      .flat()
      .filter((item) => {
        if (!after) return true;
        const itemMs = Date.parse(item.occurredAt);
        return itemMs < cursorMs || (itemMs === cursorMs && item.id < after.id);
      })
      .sort((a, b) => {
        const diff = Date.parse(b.occurredAt) - Date.parse(a.occurredAt);
        if (diff !== 0) return diff;
        return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
      })
      .slice(0, take);
  };

  let found: ActivityItem[] = [];
  let resumeAt: ActivityItem | undefined;
  if (search) {
    // Matches can be older than one scan reaches, so keep scanning back until the page is full.
    let after = cursor;
    let take = Math.min((limit + 1) * 4, MAX_SEARCH_SCAN);
    for (let pass = 0; pass < MAX_SEARCH_PASSES && found.length <= limit; pass++) {
      const scanned = await scan(after, take);
      found.push(...scanned.filter((item) => matchesSearch(item, search, shown)));
      resumeAt = scanned.length === take ? scanned[take - 1] : undefined;
      if (!resumeAt) break;
      after = { occurredAt: new Date(resumeAt.occurredAt), id: resumeAt.id };
      take = MAX_SEARCH_SCAN;
    }
  } else {
    found = await scan(cursor, limit + 1);
  }

  const items = found.slice(0, limit);
  const last = found.length > limit ? items[items.length - 1] : resumeAt;
  const nextCursor = last ? encodeActivityCursor(last) : null;

  return {
    kind: "ok",
    data: {
      items,
      nextCursor,
      venues: venuesList,
      venueGroup: auth.venueGroup,
    },
  };
}

export const activityService = {
  list: listActivity,
};
