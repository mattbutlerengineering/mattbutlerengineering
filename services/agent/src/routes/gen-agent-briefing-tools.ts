import { tool } from "ai";
import type { ToolSet } from "ai";
import { z } from "zod";
import type { FastifyBaseLogger } from "fastify";
import {
  addDays,
  currentServiceDateV2,
  expandSectionBlocks,
  localDateTimeOf,
  resolveDaySummaryV2,
} from "@mbe/availability";
import {
  NO_VENUE,
  failureLog,
  localTimeIn,
  readFailure,
  type ApiClient,
} from "./gen-tool-support.js";
import { activeTonightRules, describeTonightRule } from "./gen-agent-availability-tools.js";
import { runWrite } from "./gen-write-outcome.js";
import { mcpResult } from "../lib/mcp-result.js";
import { currentServiceDayOf, listDayReservations } from "../lib/tonight.js";

/**
 * Chat tool for the Briefing page (#7973): the day's pending and confirmed
 * seatings with what staff need to know about each guest. Read only; contact
 * details are left out of the result.
 */

type BriefingEntry = Awaited<ReturnType<ApiClient["briefing"]["list"]>>[number];

const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;
/** How many weekday-and-hour slots the chat gets: enough to answer, few enough to read. */
const BUSIEST_LIMIT = 10;
const OVERVIEW_LIST_LIMIT = 100;
const OVERVIEW_HIGHLIGHT_LIMIT = 12;
const OVERVIEW_WAITLIST_LIMIT = 8;
const ACTIVE_WAITLIST_STATUSES: ReadonlySet<string> = new Set(["waiting", "notified"]);
const INACTIVE_BOOKING_STATUSES: ReadonlySet<string> = new Set(["CANCELLED", "NO_SHOW"]);

type ReservationRow = Awaited<ReturnType<ApiClient["reservations"]["list"]>>["data"][number];
type TableRow = Awaited<ReturnType<ApiClient["tables"]["list"]>>["data"][number];
type WaitlistRow = Awaited<ReturnType<ApiClient["waitlist"]["list"]>>[number];
type AvailabilityState = Awaited<ReturnType<ApiClient["availability"]["getConfigV2"]>>;

function summarizeBookings(rows: readonly ReservationRow[]) {
  const byStatus: Record<string, number> = {};
  let activeCount = 0;
  let activeCovers = 0;
  for (const row of rows) {
    byStatus[row.status] = (byStatus[row.status] ?? 0) + 1;
    if (!INACTIVE_BOOKING_STATUSES.has(row.status)) {
      activeCount += 1;
      activeCovers += row.partySize;
    }
  }
  return { total: rows.length, activeCount, activeCovers, byStatus };
}

function summarizeTables(rows: readonly TableRow[]) {
  const byStatus: Record<string, number> = {};
  let totalCapacity = 0;
  for (const row of rows) {
    byStatus[row.status] = (byStatus[row.status] ?? 0) + 1;
    totalCapacity += row.capacity;
  }
  return { total: rows.length, totalCapacity, byStatus };
}

function summarizeWaitlist(rows: readonly WaitlistRow[], timeZone: string | undefined) {
  const active = rows
    .filter((entry) => ACTIVE_WAITLIST_STATUSES.has(entry.status))
    .sort((a, b) => a.position - b.position);
  const longestWaitMinutes = active.reduce(
    (max, entry) => Math.max(max, entry.estimatedWaitMinutes ?? 0),
    0
  );
  return {
    waitingCount: active.length,
    waitingCovers: active.reduce((sum, entry) => sum + entry.partySize, 0),
    ...(active.length > 0 ? { longestWaitMinutes } : {}),
    parties: active.slice(0, OVERVIEW_WAITLIST_LIMIT).map((entry) => ({
      id: entry.id,
      guestName: entry.guestName,
      partySize: entry.partySize,
      status: entry.status,
      quotedWaitMinutes: entry.estimatedWaitMinutes,
      ...(localTimeIn(entry.createdAt, timeZone)
        ? { joinedAt: localTimeIn(entry.createdAt, timeZone) }
        : {}),
    })),
  };
}

function summarizeBriefing(rows: readonly BriefingEntry[], timeZone: string | undefined) {
  const sorted = [...rows].sort((a, b) => a.startTime.localeCompare(b.startTime));
  return {
    count: sorted.length,
    covers: sorted.reduce((sum, row) => sum + row.partySize, 0),
    seatings: sorted.slice(0, OVERVIEW_HIGHLIGHT_LIMIT).map((row) => ({
      id: row.id,
      ...(row.guest?.id ? { guestId: row.guest.id } : {}),
      ...seatingOf(row, timeZone),
    })),
    ...(sorted.length > OVERVIEW_HIGHLIGHT_LIMIT
      ? { truncatedCount: sorted.length - OVERVIEW_HIGHLIGHT_LIMIT }
      : {}),
  };
}

function summarizeTonightChanges(
  state: AvailabilityState,
  tables: readonly TableRow[],
  day: string
) {
  const rules = activeTonightRules(state.config, day, new Date());
  const serviceName = (id: string) => state.config.venueServices.find((s) => s.id === id)?.name;
  const tableName = (id: string) => {
    const table = tables.find((t) => t.id === id);
    return table?.name ?? table?.tableNumber ?? id;
  };
  return rules.map((rule) => describeTonightRule(rule, serviceName, tableName));
}

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

const UNREADABLE_DATE = "The date can't be read. Use a real date as YYYY-MM-DD.";

/** Minutes since midnight for a 24-hour HH:MM time, or null when it isn't one. */
function minuteOfDay(time: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** True for a real calendar date written YYYY-MM-DD (2026-02-30 is not one). */
function isRealDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

function seatingOf(entry: BriefingEntry, timeZone: string | undefined) {
  const { guest } = entry;
  return {
    localTime: localTimeIn(entry.startTime, timeZone) ?? entry.startTime,
    partySize: entry.partySize,
    status: entry.status,
    guestName: entry.guestName ?? guest?.name ?? null,
    table: entry.table?.name ?? entry.table?.tableNumber ?? null,
    occasion: entry.occasion,
    seatingPreference: entry.seatingPreference,
    notes: entry.notes,
    ...(guest
      ? {
          visitCount: guest.visitCount,
          lastVisit: guest.lastVisit,
          dietaryRestrictions: guest.dietaryRestrictions ?? [],
          tags: guest.tags ?? [],
          guestNotes: guest.notes,
          staffNotes: guest.staffNotes.map((n) => n.text),
        }
      : {}),
  };
}

const LAST_SERVICE_LOOKBACK_DAYS = 7;

/**
 * The service day "tonight" or "last night" means: the one that last opened, from the venue's own
 * ADR-041 V2 hours. After midnight that is still yesterday's. Throws when the hours or the time zone
 * are unavailable: the caller must report that, never fall back to the calendar day.
 */
async function lastNightOf(
  api: ApiClient,
  venueId: string,
  timeZone: string | undefined
): Promise<string> {
  if (!timeZone) throw new Error("The venue's time zone is unknown");
  const { config } = await api.availability.getConfigV2(venueId);
  const snapshot = {
    timezone: timeZone,
    config: {
      ...config,
      availabilityBlocks: expandSectionBlocks(config.availabilityBlocks, new Map()),
    },
    sectionMembership: new Map(),
  };
  const now = new Date();
  const local = localDateTimeOf(now, timeZone);
  const opensAts = resolveDaySummaryV2(snapshot, local.date).services.map((s) => s.opensAt);
  if (opensAts.length > 0 && local.minute >= Math.min(...opensAts)) {
    return currentServiceDateV2(snapshot, now);
  }
  for (let back = 1; back <= LAST_SERVICE_LOOKBACK_DAYS; back += 1) {
    const date = addDays(local.date, -back);
    if (resolveDaySummaryV2(snapshot, date).services.length > 0) return date;
  }
  return addDays(local.date, -1);
}

export function createBriefingTools(
  log: FastifyBaseLogger,
  api: ApiClient,
  { venueId, timeZone }: { readonly venueId?: string | undefined; readonly timeZone?: string }
): ToolSet {
  return {
    get_night_summary: tool({
      description:
        'Read how the night went: covers served, table turns and no-shows for a service date (counts only). Use it for "how did tonight go" and "how was last night". Defaults to today.',
      inputSchema: z.object({
        date: z
          .string()
          .optional()
          .describe(
            "Service date in YYYY-MM-DD format. Omit for the service night that last opened (still last night's after midnight)"
          ),
      }),
      execute: async ({ date }) => {
        if (!venueId) return NO_VENUE;
        if (date !== undefined && !isRealDate(date)) {
          return { rejected: true, error: UNREADABLE_DATE };
        }
        log.info({ venueId, date }, "get_night_summary tool called");
        let day = date ?? "";
        try {
          day = date ?? (await lastNightOf(api, venueId, timeZone));
          const summary = await api.reservations.getEndOfServiceSummary({ venueId, date: day });
          return {
            date: summary.date,
            covers: summary.covers,
            tableTurns: summary.tableTurns,
            noShows: summary.noShows,
            // Null until the Lost Demand Ledger lands; omitted so the model never reports a zero.
            ...(summary.turnedAway === null ? {} : { turnedAway: summary.turnedAway }),
          };
        } catch (err) {
          log.error({ err, venueId, date: day }, "get_night_summary failed");
          return readFailure(err, "the night's numbers", { notEmpty: "the night had no guests" });
        }
      },
    }),
    get_autopilot_suggestions: tool({
      description:
        'Read the moves Autopilot suggests for tonight: reseating a booked party or offering a table to a waiting party, each with a plain reason (at most three). Read only: it suggests, never moves anyone. Use it for "anything I should move tonight?".',
      inputSchema: z.object({}),
      execute: async () => {
        if (!venueId) return NO_VENUE;
        log.info({ venueId }, "get_autopilot_suggestions tool called");
        try {
          const proposals = await api.reservations.getAutopilotProposals({ venueId });
          return {
            date: proposals.date,
            count: proposals.moves.length,
            moves: proposals.moves.map((m) => ({
              moveId: m.id,
              party: m.partyLabel ?? `party of ${m.partySize}`,
              partySize: m.partySize,
              from: m.fromTableName,
              to: m.toTableName,
              reason: m.reason,
            })),
          };
        } catch (err) {
          log.error({ venueId, ...failureLog(err) }, "get_autopilot_suggestions failed");
          return readFailure(err, "the Autopilot suggestions");
        }
      },
    }),
    approve_autopilot_move: tool({
      description:
        "Apply one move Autopilot suggested: reseat a booked party at the proposed table, or seat a waiting party there. Takes the moveId from get_autopilot_suggestions; the move is checked again against the live night first and refused if it no longer holds. Requires confirmation.",
      inputSchema: z.object({
        moveId: z.string().min(1).describe("The moveId of a move from get_autopilot_suggestions"),
        party: z
          .string()
          .min(1)
          .describe("That move's party, exactly as get_autopilot_suggestions gave it"),
        to: z.string().min(1).describe("That move's destination table, exactly as given"),
      }),
      execute: async ({ moveId, party: shownParty, to: shownTo }) =>
        runWrite(
          {
            action: "apply the move",
            onError: (err) =>
              log.error({ ...failureLog(err), venueId, moveId }, "approve_autopilot_move failed"),
          },
          async (steps) => {
            if (!venueId) return NO_VENUE;
            log.info({ venueId, moveId }, "approve_autopilot_move tool called");
            // The engine's own answer for tonight is the re-check: a table that is no longer free
            // or a party that is no longer waiting drops the move from it.
            const { moves } = await api.reservations.getAutopilotProposals({ venueId });
            const move = moves.find((m) => m.id === moveId);
            if (!move) {
              return {
                error:
                  "That move is no longer suggested, so nothing was changed. Read the suggestions again with get_autopilot_suggestions.",
              };
            }
            const party = move.partyLabel ?? `party of ${move.partySize}`;
            // The confirm bar shows `party` and `to`, so they must be this move's, not the model's
            // guess.
            if (!sameText(shownParty, party) || !sameText(shownTo, move.toTableName)) {
              return {
                error:
                  "The party or table doesn't match that moveId, so nothing was changed. Read the suggestions again with get_autopilot_suggestions.",
              };
            }
            if (move.kind === "reseat" && move.reservationId) {
              steps.sending("list_today_reservations");
              await api.reservations.update(move.reservationId, { tableId: move.toTableId });
              return { moved: true, party, from: move.fromTableName, to: move.toTableName };
            }
            if (!move.waitlistEntryId) {
              return { error: "That move can't be applied. Nothing was changed." };
            }
            steps.sending("list_today_reservations");
            await api.reservations.walkIn({
              venueId,
              partySize: move.partySize,
              tableId: move.toTableId,
              ...(move.partyLabel ? { guestName: move.partyLabel } : {}),
            });
            try {
              await api.waitlist.seat(move.waitlistEntryId);
            } catch (err) {
              // The walk-in exists, so the party is seated; only the waitlist row is stale.
              log.error({ ...failureLog(err), venueId, moveId }, "approve_autopilot_move failed");
              return {
                seated: true,
                waitlistStale: true,
                to: move.toTableName,
                note: `The party is seated at ${move.toTableName}, but they are still shown on the waitlist. Tell the user to remove them from the Waitlist page.`,
              };
            }
            return { seated: true, party, to: move.toTableName };
          }
        ),
    }),
    get_turned_away_demand: tool({
      description:
        'Read when guests are turned away: public availability searches that found no slot, counted by weekday and hour (counts only, no guests). Use it for "when are we turning people away". Defaults to the last 28 days.',
      inputSchema: z.object({
        from: z.string().optional().describe("First date, YYYY-MM-DD. Omit for the last 28 days"),
        to: z.string().optional().describe("Last date, YYYY-MM-DD. Omit for today"),
      }),
      execute: async ({ from, to }) => {
        if (!venueId) return NO_VENUE;
        if ((from !== undefined && !isRealDate(from)) || (to !== undefined && !isRealDate(to))) {
          return { rejected: true, error: UNREADABLE_DATE };
        }
        log.info({ venueId, from, to }, "get_turned_away_demand tool called");
        try {
          const demand = await api.reservations.getLostDemand({
            venueId,
            ...(from === undefined ? {} : { from }),
            ...(to === undefined ? {} : { to }),
          });
          return {
            from: demand.from,
            to: demand.to,
            total: demand.total,
            busiest: [...demand.cells]
              .sort((a, b) => b.searches - a.searches || a.weekday - b.weekday || a.hour - b.hour)
              .slice(0, BUSIEST_LIMIT)
              .map((c) => ({
                weekday: WEEKDAYS[c.weekday] ?? "",
                hour: `${String(c.hour).padStart(2, "0")}:00`,
                searches: c.searches,
              })),
            // Searches that named no time: the whole day had no slot. Never placed in an hour.
            noTimeNamed: demand.anyTime.map((a) => ({
              weekday: WEEKDAYS[a.weekday] ?? "",
              searches: a.searches,
            })),
          };
        } catch (err) {
          log.error({ venueId, ...failureLog(err) }, "get_turned_away_demand failed");
          return readFailure(err, "the turned-away numbers", {
            notEmpty: "nobody was turned away",
          });
        }
      },
    }),
    estimate_added_seating: tool({
      description:
        'Estimate how many turned-away searches a new seating would have satisfied: the recorded searches in the last 28 days near that weekday and time, only for party sizes the new seating could seat (counts only). It also says when the venue is closed that day, the time is already offered, or the seating cannot be added. Use it for "what if I added a 9:30 seating on Fridays". It is an estimate, not a forecast. Read only; it adds nothing to the schedule.',
      inputSchema: z.object({
        weekday: z.enum(WEEKDAYS).describe("The weekday of the candidate seating, in English"),
        time: z.string().describe("Start time of the candidate seating, 24-hour HH:MM"),
      }),
      execute: async ({ weekday, time }) => {
        if (!venueId) return NO_VENUE;
        const minute = minuteOfDay(time);
        const weekdayIndex = WEEKDAYS.indexOf(weekday);
        if (minute === null || weekdayIndex < 0) {
          return {
            rejected: true,
            error: "The weekday or time can't be read. Use a weekday name and 24-hour HH:MM.",
          };
        }
        log.info({ venueId, weekday, time }, "estimate_added_seating tool called");
        try {
          const result = await api.reservations.getLostDemandWhatIf({
            venueId,
            weekday: weekdayIndex,
            time,
          });
          // Same server answer as the Home card: closed, already offered and blocked carry no number.
          const counted = result.outcome === "estimated";
          return {
            estimate: true,
            outcome: result.outcome,
            weekday,
            time,
            from: result.from,
            to: result.to,
            ...(counted
              ? {
                  searches: result.searches,
                  nights: result.nights,
                  perNight: result.perNight,
                  noTimeNamed: result.anyTimeSearches,
                }
              : {}),
          };
        } catch (err) {
          log.error({ venueId, ...failureLog(err) }, "estimate_added_seating failed");
          return readFailure(err, "the turned-away numbers", {
            notEmpty: "nobody was turned away",
          });
        }
      },
    }),
    get_tonight_overview: tool({
      description:
        'Get a complete snapshot of tonight in one call: briefing highlights, active booking and cover counts, table status counts, waitlist summary, and active Tonight changes. Use first for "how is tonight going?".',
      inputSchema: z.object({
        date: z.string().optional().describe("Service date YYYY-MM-DD; defaults to today"),
      }),
      execute: async ({ date }) => {
        if (!venueId) return NO_VENUE;
        const day = date ?? (await currentServiceDayOf(api, venueId, timeZone));
        if (!isRealDate(day)) return { rejected: true, error: UNREADABLE_DATE };
        log.info({ venueId, date: day }, "get_tonight_overview tool called");
        const [briefingRes, bookingsRes, tablesRes, waitlistRes, configRes] =
          await Promise.allSettled([
            api.briefing.list({ venueId, date: day }),
            listDayReservations(api, { venueId, date: day }),
            api.tables.list({ venueId, limit: OVERVIEW_LIST_LIMIT, activeOnly: true }),
            api.waitlist.list(venueId),
            api.availability.getConfigV2(venueId),
          ]);
        const settled = [
          ["briefing", briefingRes],
          ["bookings", bookingsRes],
          ["tables", tablesRes],
          ["waitlist", waitlistRes],
          ["tonightChanges", configRes],
        ] as const;
        const unavailable: string[] = [];
        let firstError: unknown;
        for (const [section, res] of settled) {
          if (res.status === "rejected") {
            unavailable.push(section);
            firstError ??= res.reason;
            log.error(
              { ...failureLog(res.reason), venueId, date: day, section },
              "get_tonight_overview partial failure"
            );
          }
        }
        if (unavailable.length === settled.length) {
          return readFailure(firstError, "tonight's overview");
        }
        const tablesData = tablesRes.status === "fulfilled" ? tablesRes.value.data : [];
        return {
          date: day,
          ...(briefingRes.status === "fulfilled"
            ? { briefing: summarizeBriefing(briefingRes.value, timeZone) }
            : {}),
          ...(bookingsRes.status === "fulfilled"
            ? { bookings: summarizeBookings(bookingsRes.value) }
            : {}),
          ...(tablesRes.status === "fulfilled" ? { tables: summarizeTables(tablesData) } : {}),
          ...(waitlistRes.status === "fulfilled"
            ? { waitlist: summarizeWaitlist(waitlistRes.value, timeZone) }
            : {}),
          ...(configRes.status === "fulfilled"
            ? { tonightChanges: summarizeTonightChanges(configRes.value, tablesData, day) }
            : {}),
          ...(unavailable.length > 0 ? { unavailable } : {}),
        };
      },
    }),
    get_group_tonight_overview: tool({
      description:
        'Counts-only tonight snapshot across all venues in the operator\'s group, for "how are all my venues doing?". No group: use get_tonight_overview.',
      inputSchema: z.object({}),
      execute: async () => {
        if (!venueId) return NO_VENUE;
        log.info({ venueId }, "get_group_tonight_overview tool called");
        try {
          const venue = await api.venues.get(venueId);
          if (!venue.venueGroupId) {
            return {
              grouped: false,
              note: "This venue is not part of a venue group. Use get_tonight_overview for this venue's night.",
            };
          }
          const snapshot = await api.venueGroups.getVenueGroupTonight(venue.venueGroupId);
          return { grouped: true, snapshot: mcpResult(snapshot).content[0]!.text };
        } catch (error) {
          log.error({ ...failureLog(error), venueId }, "get_group_tonight_overview failed");
          return readFailure(error, "the group's overview");
        }
      },
    }),
    get_briefing: tool({
      description:
        "Read the Briefing page: the day's pending and confirmed seatings in arrival order, with each guest's visits, dietary restrictions, tags and notes. Defaults to today.",
      inputSchema: z.object({
        date: z.string().optional().describe("Date in YYYY-MM-DD format, defaults to today"),
      }),
      execute: async ({ date }) => {
        if (!venueId) return NO_VENUE;
        const day = date ?? (await currentServiceDayOf(api, venueId, timeZone));
        if (!isRealDate(day)) return { rejected: true, error: UNREADABLE_DATE };
        log.info({ venueId, date: day }, "get_briefing tool called");
        try {
          const rows = await api.briefing.list({ venueId, date: day });
          const entries = [...rows]
            .sort((a, b) => a.startTime.localeCompare(b.startTime))
            .map((entry) => seatingOf(entry, timeZone));
          return {
            date: day,
            count: entries.length,
            covers: rows.reduce((sum, r) => sum + r.partySize, 0),
            entries,
          };
        } catch (err) {
          log.error({ err, venueId, date: day }, "get_briefing failed");
          return readFailure(err, "the briefing", { notEmpty: "there are no bookings" });
        }
      },
    }),
  };
}
