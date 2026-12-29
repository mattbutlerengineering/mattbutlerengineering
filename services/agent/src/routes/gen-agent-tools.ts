import { tool } from "ai";
import type { ToolSet } from "ai";
import { z } from "zod";
import type { FastifyBaseLogger } from "fastify";
import { estimateDuration } from "@mbe/availability";
import { createConversationTools } from "./gen-agent-conversation-tools.js";
import { createMemoryTools } from "./gen-agent-memory-tools.js";
import { createKnowledgeTools } from "./gen-agent-knowledge-tools.js";
import type { AgentMemoryRepository } from "../services/agent-memory-repository.js";
import type { VenueKnowledgeRepository } from "../services/venue-knowledge.js";
import { GEN_READ_TOOL_NAMES, GEN_WRITE_TOOL_NAMES } from "./gen-runner.js";
import { isWriteToolAllowed, type AutonomySettingsMap } from "../services/agent-autonomy-policy.js";

const GEN_WRITE_TOOLS: ReadonlySet<string> = new Set(GEN_WRITE_TOOL_NAMES);
const GEN_READ_TOOLS: ReadonlySet<string> = new Set(GEN_READ_TOOL_NAMES);
import { fieldErrorsOf } from "./gen-field-descriptors.js";
import {
  BOOKING_TOOLS,
  createProposalContext,
  withProposalContext,
  type DescribeProposal,
} from "./gen-proposal-context.js";
import { movesTime, reservationChanges } from "./gen-reservation-changes.js";
import { createAvailabilityTools } from "./gen-agent-availability-tools.js";
import { createExplainAvailabilityTools } from "./gen-agent-explain-availability-tool.js";
import { createBriefingTools } from "./gen-agent-briefing-tools.js";
import { mcpResult } from "./mcp-result.js";
import {
  WORKING_MEMORY_HANDLE_THRESHOLD_BYTES,
  defaultWorkingMemoryStore,
  inspectWorkingMemoryEntry,
  maybeStashToolResult,
  type WorkingMemoryStore,
} from "../services/working-memory-store.js";
import { createClosureTools } from "./gen-agent-closure-tools.js";
import { createPauseTools } from "./gen-agent-pause-tools.js";
import { createSettingsTools } from "./gen-agent-settings-tools.js";
import { createScheduleTools } from "./gen-agent-schedule-tools.js";
import { createGuestTools } from "./gen-agent-guest-tools.js";
import { createFloorPlanTools } from "./gen-agent-floor-plan-tools.js";
import { createMenuTools } from "./gen-agent-menu-tools.js";
import { createMenuStructureTools } from "./gen-agent-menu-structure-tools.js";
import { createWaitlistTools } from "./gen-agent-waitlist-tools.js";
import { createTimelineTools, venueReservation } from "./gen-agent-timeline-tools.js";
import { createDepositTools } from "./gen-agent-deposit-tools.js";
import { createRecoveryTools } from "./gen-agent-recovery-tools.js";
import {
  NOT_EXECUTED,
  NO_VENUE,
  failureLog,
  localDateTimeIn,
  localTimeIn,
  readFailure,
  refusalOf,
  resolveTable,
  saveUnsure,
  todayIn,
  unsureFailure,
  type ApiClient,
  type Refusal,
} from "./gen-tool-support.js";
import { runWrite } from "./gen-write-outcome.js";
import { withUndoReport, withUndoSnapshot, type UndoSource } from "./gen-undo-window.js";
import type { UndoTokenStore } from "../lib/gen-undo-store.js";
import { currentServiceDayOf, listDayReservations, serviceDaysOf } from "../lib/tonight.js";
import type { TableStatus } from "@mbe/types";
import type { RunOnce } from "./gen-confirmed-runs.js";

export { todayIn } from "./gen-tool-support.js";

/** The action the user explicitly confirmed in the client's confirm dialog. */
export interface ConfirmedAction {
  /** Echo of the action_request's actionId — traceability only (a resend produces new tool-call ids). */
  readonly actionId: string;
  readonly toolName: string;
  readonly toolInput: Record<string, unknown>;
}

export interface CreateAgentToolsOptions {
  readonly confirmedAction?: ConfirmedAction | undefined;
  /** Remembers the confirmed write across requests; without it, once per request only. */
  readonly runOnce?: RunOnce | undefined;
  /** The venue the user has selected in the app; every venue-scoped tool is pinned to it. */
  readonly venueId?: string | undefined;
  /** Whether the caller has verified access to `venueId` (gates direct DB memory/knowledge tools). */
  readonly hasVenueAccess?: boolean | undefined;
  /** The signed-in staff user; an undo offer is made only for a change they made. */
  readonly userId?: string | undefined;
  /** The venue's IANA time zone, so "today" means the venue's today rather than UTC's. */
  readonly timeZone?: string | undefined;
  /** The dashboard's BCP 47 locale, for the date and time the model quotes; en-US when absent. */
  readonly locale?: string | undefined;
  /** The floor plan open in the editor, which floor plan proposals are made against. */
  readonly floorPlanId?: string | undefined;
  /** When true, memory-saving tools refuse writes (#12055). */
  readonly incognito?: boolean | undefined;
  /** Test seam for memory tool persistence. */
  readonly memoryRepository?: AgentMemoryRepository | undefined;
  /** Test seam for venue knowledge search persistence (#12946). */
  readonly knowledgeRepository?: VenueKnowledgeRepository | undefined;
  /** Per-task autonomy policy enforced fail-closed in gateWriteTools (#12056). */
  readonly autonomy?: AutonomySettingsMap | undefined;
  /** Test seam for snapshot-backed undo token storage (#12940). */
  readonly undoStore?: UndoTokenStore | undefined;
  /** Test seam for key-based working memory handle storage (#13719). */
  readonly workingMemoryStore?: WorkingMemoryStore | undefined;
  /** Byte threshold above which large read results are stashed under a `ref_` handle (#13719). */
  readonly workingMemoryThresholdBytes?: number | undefined;
}

const VALID_TABLE_STATUSES: ReadonlySet<string> = new Set([
  "AVAILABLE",
  "OCCUPIED",
  "DIRTY",
  "READY",
]);

function asTableStatus(value: unknown): TableStatus | undefined {
  return typeof value === "string" && VALID_TABLE_STATUSES.has(value)
    ? (value as TableStatus)
    : undefined;
}

/** The reservations API's page-size ceiling. */
const LOOKUP_LIMIT = 100;
/** The reservations API's page-size ceiling; a venue's tables fit in one page. */
const TABLES_LIMIT = 100;
/** Guest profiles a name lookup follows; more than this means the name is too vague. */
const MAX_GUEST_MATCHES = 5;

/** A copy of `item` with `localTime` from its `field` added, or `item` unchanged when unreadable. */
function withLocalTime<T extends object>(
  item: T,
  field: string,
  timeZone: string | undefined
): T | (T & { localTime: string }) {
  const localTime = localTimeIn((item as Record<string, unknown>)[field], timeZone);
  return localTime ? { ...item, localTime } : item;
}

/** The venue-local YYYY-MM-DD of an ISO time, or undefined when it or the zone can't be read. */
function localDateIn(iso: unknown, timeZone: string | undefined): string | undefined {
  if (typeof iso !== "string") return undefined;
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return undefined;
  try {
    return todayIn(timeZone, instant);
  } catch {
    return undefined; // unknown time zone (RangeError)
  }
}

/** The epoch ms of an item's `startTime`, or Infinity when unreadable so it sorts last. */
function startMs(item: object): number {
  const ms = new Date(String((item as Record<string, unknown>)["startTime"])).getTime();
  return Number.isNaN(ms) ? Infinity : ms;
}

/** A copy of `item` with `localDateTime` from its `startTime` added, or `item` unchanged when unreadable. */
function withLocalDateTime<T extends object>(
  item: T,
  timeZone: string | undefined,
  locale: string | undefined
): T | (T & { localDateTime: string }) {
  const localDateTime = localDateTimeIn(
    (item as Record<string, unknown>)["startTime"],
    timeZone,
    locale
  );
  return localDateTime ? { ...item, localDateTime } : item;
}

/**
 * Reservations with `localTime` (for the element) and `localDateTime` (for prose) added. When
 * they fall on more than one venue-local date, each `localTime` reads `YYYY-MM-DD HH:mm` so a
 * row copied as is keeps its date, and the rows are listed oldest first so the element reads in
 * arrival order; a one-date list keeps the plain `HH:mm` and the API's order.
 */
function withLocalTimes<T extends object>(
  items: readonly T[],
  timeZone: string | undefined,
  locale: string | undefined
): (T | (T & { localTime: string }))[] {
  const timed = items.map((item) =>
    withLocalTime(withLocalDateTime(item, timeZone, locale), "startTime", timeZone)
  );
  const dates = items.map((item) =>
    localDateIn((item as Record<string, unknown>)["startTime"], timeZone)
  );
  if (new Set(dates.filter(Boolean)).size < 2) return timed;
  const dated = timed.map((item, i) => {
    const date = dates[i];
    return date && "localTime" in item ? { ...item, localTime: `${date} ${item.localTime}` } : item;
  });
  return [...dated].sort((a, b) =>
    Math.sign(Math.min(startMs(a), 1e18) - Math.min(startMs(b), 1e18))
  );
}

type PublicAvailability = Awaited<ReturnType<ApiClient["availability"]["getVenueAvailability"]>>;

/**
 * Availability is unknown, which is not the same as closed: the model must
 * say it couldn't check, never that the venue is closed or fully booked.
 */
const AVAILABILITY_UNKNOWN = {
  unknown: true,
  error:
    "Couldn't check availability right now. Tell the user you couldn't check and to try again shortly; do not say the venue is closed or fully booked.",
} as const;

/** A read the server refused (for example an invalid party size): not "couldn't check". */
function rejectedResult(refusal: Refusal) {
  return { rejected: true, error: refusal.detail } as const;
}

/**
 * The UTC instant (ISO) of venue-local `date` + `HH:mm` in `timeZone` (UTC when
 * absent); undefined when either is unreadable. The offset is solved twice so a
 * time near a DST change still lands on the right side.
 */
export function localToInstant(
  date: string,
  time: string,
  timeZone: string | undefined
): string | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const clock = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!match || !clock) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(clock[1]);
  const minute = Number(clock[2]);
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  // Date.UTC rolls 2026-02-30 to March 2: reject anything that doesn't read back as given.
  const readBack = new Date(wall);
  if (
    readBack.getUTCFullYear() !== year ||
    readBack.getUTCMonth() !== month - 1 ||
    readBack.getUTCDate() !== day ||
    hour > 23 ||
    minute > 59
  ) {
    return undefined;
  }
  try {
    const offsetAt = (instant: number): number => {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: timeZone ?? "UTC",
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      }).formatToParts(new Date(instant));
      const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
      const shown = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
      return shown - Math.floor(instant / 60000) * 60000;
    };
    const first = wall - offsetAt(wall);
    const resolved = wall - offsetAt(first);
    // Reject nonexistent DST spring-forward gap times (e.g. 02:30 jumping to 03:00):
    // round-tripping the resolved instant back to local wall time must match input.
    if (wall - offsetAt(resolved) !== resolved) {
      return undefined;
    }
    return new Date(resolved).toISOString();
  } catch {
    return undefined; // unknown time zone (RangeError)
  }
}

export const UNREADABLE_TIME =
  "The date or time can't be read. Use a real date as YYYY-MM-DD and a 24-hour time as HH:MM.";

/** The day after a YYYY-MM-DD date, or undefined when it isn't one. */
function nextDay(date: string): string | undefined {
  const instant = localToInstant(date, "12:00", undefined);
  return instant
    ? new Date(Date.parse(instant) + 86_400_000).toISOString().slice(0, 10)
    : undefined;
}

/**
 * ISO start and end for a booking given venue-local `HH:mm` times; an end at or
 * before the start is the next day. Undefined when any part is unreadable.
 */
export function reservationWindow(
  date: string,
  startTime: string,
  endTime: string,
  timeZone: string | undefined
): { start: string; end: string } | undefined {
  const start = localToInstant(date, startTime, timeZone);
  const sameDayEnd = localToInstant(date, endTime, timeZone);
  if (!start || !sameDayEnd) return undefined;
  if (sameDayEnd > start) return { start, end: sameDayEnd };
  const following = nextDay(date);
  const end = following ? localToInstant(following, endTime, timeZone) : undefined;
  return end ? { start, end } : undefined;
}

const MS_PER_MINUTE = 60_000;

/**
 * The booking's end when the user gave none: start plus the venue's own stay length for the
 * party (its duration rules, else the engine's defaults). The availability check and the
 * booking both use it, so they judge the same stay.
 */
async function estimatedEnd(
  api: ApiClient,
  venueId: string,
  start: string,
  partySize: number
): Promise<string> {
  const venue = await api.venues.get(venueId);
  const minutes = estimateDuration(partySize, venue.settings);
  return new Date(Date.parse(start) + minutes * MS_PER_MINUTE).toISOString();
}

/** Only a 422 gate refusal or 409 conflict is a final venue answer; anything else is an error to report. */
const FINAL_REFUSAL_STATUSES: ReadonlySet<number> = new Set([409, 422]);

function createFailureResult(err: unknown) {
  const refusal = refusalOf(err);
  if (!refusal) return unsureFailure({ error: saveUnsure("lookup_reservation") });
  if (!FINAL_REFUSAL_STATUSES.has(refusal.status)) {
    // e.g. a 400 from our own malformed request: not the venue's decision.
    return { error: `Failed to create reservation: ${refusal.detail}` };
  }
  return {
    refused: true,
    error: refusal.detail,
    ...(refusal.code ? { code: refusal.code } : {}),
    ...(refusal.reason ? { reason: refusal.reason } : {}),
    note: "The venue refused this booking and nothing was created. Tell the user the reason; do not retry the same booking.",
  };
}

type BookingVerdict = Awaited<ReturnType<ApiClient["availability"]["checkBooking"]>>;

type SoftLimit = Extract<BookingVerdict, { kind: "soft" }>["limits"][number];

/** What each soft limit means, in the words the model should relay. */
const SOFT_LIMIT_MEANINGS: Record<SoftLimit, string> = {
  party_size: "the party is smaller or larger than this service or the venue takes",
  pacing: "too many covers already start in this time window",
  after_last_seating: "the time is after the service's last seating",
};

/** The phone-channel verdict as a tool result the model can state truthfully, echoing what was judged. */
function bookingVerdictResult(
  verdict: BookingVerdict,
  judged: { readonly date: string; readonly startTime: string; readonly endTime: string }
) {
  if (verdict.kind === "ok") return { bookable: true, judged } as const;
  if (verdict.kind === "soft") {
    const meanings = verdict.limits.map((limit) => `${limit}: ${SOFT_LIMIT_MEANINGS[limit]}`);
    return {
      bookable: false,
      softLimit: true,
      limits: verdict.limits,
      message: verdict.message,
      judged,
      note: `This time needs a staff override of a venue limit${meanings.length > 0 ? ` (${meanings.join("; ")})` : ""}. You cannot override it: tell the user the limit and that staff can book it from the reservation form.`,
    } as const;
  }
  return { bookable: false, reason: verdict.reason, message: verdict.message, judged } as const;
}

/** The tool result for one date: the slots, plus the closure or pause the endpoint reported. */
function availabilityResult(
  response: PublicAvailability,
  date: string,
  timeZone: string | undefined
) {
  // The signed-in route lists full slots too; the model is shown open times only.
  const slots = response.data
    .filter((slot) => slot.available !== false)
    .map((slot) => withLocalTime(slot, "time", timeZone));
  const { closure, bookingPaused } = response;
  return {
    slots,
    ...(slots.length === 0 && !closure && !bookingPaused
      ? {
          note: "This online list is empty, but that is not the staff verdict. It can be empty because the day has a phone-only service, the party is larger than the online limit, no table seats the party (tables are never combined), the time is outside the booking window, or every time is full or at the pacing limit. Do not say the day is full. Call explain_availability to see which reason applies, and check the time the user wants with check_booking_time.",
        }
      : {}),
    ...(closure
      ? {
          closed: true,
          closureMessage: closure.message,
          note: `The venue is closed on ${date} (${closure.message}), so nothing can be booked. Say so rather than calling the day fully booked.`,
        }
      : {}),
    ...(bookingPaused
      ? {
          bookingPaused,
          note: `Online booking is paused: ${bookingPaused.message}${bookingPaused.phone ? ` Guests can call ${bookingPaused.phone}.` : ""} Say so rather than calling the day fully booked.`,
        }
      : {}),
  };
}

export const CONFIRMATION_PENDING = {
  pendingConfirmation: true,
  message:
    "This action requires the user's confirmation before it runs. Tell the user what you prepared and ask them to confirm or cancel.",
} as const;

/**
 * What a second call is told once the confirmed action is spent. The first attempt
 * may have refused (and said "nothing was changed") or may have committed, so this
 * never claims either: the first attempt's own result is the answer.
 */
const ALREADY_ATTEMPTED =
  "This confirmed action was already attempted in this request and may or may not have run. Go by that attempt's result; ask the user to confirm again.";

/**
 * A tool's result with its not-executed marker removed. The single use is handed
 * back only when the tool stated that nothing was written; a thrown error (which
 * skips this entirely), a timeout and anything unmarked stay spent, because the
 * write may have committed. The model never sees the marker.
 *
 * Handing it back lets the same confirmed input run again in this request: the
 * gate still executes that exact input and no other tool, and no new
 * action_request is emitted (gen-agent drops the confirmed tool's own).
 */
function releaseIfNotExecuted(result: unknown, release: () => void): unknown {
  if (typeof result !== "object" || result === null || !(NOT_EXECUTED in result)) return result;
  const { [NOT_EXECUTED]: marker, ...visible } = result as Record<string, unknown>;
  if (marker === true) release();
  return visible;
}

/**
 * Wraps every write tool so its real API call runs only for the action the
 * user explicitly confirmed — with exactly the confirmed input, at most once
 * per request. The unconfirmed path still surfaces as an action_request event
 * (gen-runner), so the client's confirm UI is unchanged; this gate is what
 * makes it real. The model's re-derived input on the confirmed resend is
 * ignored: what the user saw in the dialog is what executes.
 */
export function gateWriteTools(
  tools: ToolSet,
  log: FastifyBaseLogger,
  describeProposal: DescribeProposal,
  confirmedAction?: ConfirmedAction,
  runOnce: RunOnce = (_input, execute) => execute(),
  undoSource?: UndoSource,
  autonomy?: AutonomySettingsMap
): ToolSet {
  let consumed = false;
  const gated: ToolSet = { ...tools };
  // Gate everything not declared read, so an undeclared tool fails closed (#11330).
  for (const name of Object.keys(tools).filter((key) => !GEN_READ_TOOLS.has(key))) {
    const original = gated[name];
    const originalExecute = original?.execute;
    if (!original || !originalExecute) continue;
    gated[name] = {
      ...original,
      execute: async (input: never, ctx: never) => {
        if (autonomy && !isWriteToolAllowed(name, autonomy)) {
          log.info({ toolName: name }, "write tool blocked by per-task autonomy policy");
          return {
            proposalRejected: true,
            error:
              "Your autonomy setting for this task does not allow executing changes from chat.",
          };
        }
        if (confirmedAction?.toolName !== name) {
          // A rejected proposal has no card (gen-runner), so the model is told why instead.
          const rejected = BOOKING_TOOLS.has(name)
            ? (await describeProposal(name, input))?.rejected
            : undefined;
          if (rejected) {
            log.info({ toolName: name }, "write tool proposal rejected");
            return { proposalRejected: true, error: rejected };
          }
          log.info({ toolName: name }, "write tool call held for user confirmation");
          return CONFIRMATION_PENDING;
        }
        if (consumed) {
          return { error: ALREADY_ATTEMPTED };
        }
        const schema = original.inputSchema as z.ZodType;
        const parsed = schema.safeParse(confirmedAction.toolInput);
        if (!parsed.success) {
          log.error(
            { toolName: name, actionId: confirmedAction.actionId },
            "confirmed action input invalid, refusing to execute"
          );
          return {
            error: "The confirmed action's parameters are invalid. Nothing was changed.",
            fieldErrors: fieldErrorsOf(parsed.error),
            // The user's edits, echoed so the re-ask shows them rather than the model's re-derived call.
            toolInput: confirmedAction.toolInput,
          };
        }
        consumed = true;
        const result = await runOnce(parsed.data, async () => {
          log.info(
            { toolName: name, actionId: confirmedAction.actionId },
            "executing user-confirmed action"
          );
          const startedAt = Date.now();
          const outcome = await originalExecute(parsed.data as never, ctx);
          return undoSource
            ? withUndoReport(name, outcome, undoSource, Date.now(), startedAt)
            : outcome;
        });
        return releaseIfNotExecuted(result, () => {
          consumed = false;
        });
      },
    } as ToolSet[string];
  }
  return gated;
}

export function createAgentTools(
  log: FastifyBaseLogger,
  api: ApiClient,
  options: CreateAgentToolsOptions = {}
): ToolSet {
  const { venueId, timeZone, locale } = options;
  const workingMemoryStore = options.workingMemoryStore ?? defaultWorkingMemoryStore;
  const workingMemoryThresholdBytes =
    options.workingMemoryThresholdBytes ?? WORKING_MEMORY_HANDLE_THRESHOLD_BYTES;
  const workingMemoryScope =
    options.userId && venueId ? { userId: options.userId, venueId } : undefined;
  const maybeStash = (toolName: string, result: unknown) =>
    maybeStashToolResult(
      workingMemoryStore,
      workingMemoryScope,
      toolName,
      result,
      workingMemoryThresholdBytes
    );
  const toLocal = <T extends object>(reservations: readonly T[]) =>
    withLocalTimes(reservations, timeZone, locale);
  const tools: ToolSet = {
    // ── Read tools (instant, no confirmation) ──────────────
    // venueId never comes from the model: it is the app's selected venue.
    check_availability: tool({
      description:
        "List the time slots open to ONLINE guests on a date. This is the online booking widget's view only: a service that takes phone bookings only shows no slots here. Never invent slots that this tool did not return. Before telling staff a time can or cannot be booked, confirm it with check_booking_time, the same check create_reservation is judged by. To say why the list is short or empty, call explain_availability.",
      inputSchema: z.object({
        date: z.string().describe("One single date in YYYY-MM-DD format (never a list)"),
        partySize: z.number().describe("Number of guests"),
      }),
      execute: async ({ date, partySize }) => {
        if (!venueId) return NO_VENUE;
        log.info({ venueId, date, partySize }, "check_availability tool called");
        try {
          // The signed-in route carries closures and pauses, and unlike the public
          // one it never writes lost demand or shares the guest rate limit.
          const response = await api.availability.getVenueAvailability(venueId, {
            date,
            partySize,
          });
          return availabilityResult(response, date, timeZone);
        } catch (err) {
          log.error({ err, venueId, date, partySize }, "check_availability failed");
          const refusal = refusalOf(err);
          if (refusal) return rejectedResult(refusal);
          // Timeout, 5xx or network failure: unknown, never "closed".
          return AVAILABILITY_UNKNOWN;
        }
      },
    }),

    check_booking_time: tool({
      description:
        "Check whether staff can book a specific start time or if tables are free then, judged on the phone channel exactly as create_reservation will judge it (closures, service hours, party-size and pacing limits, table conflicts). Use this for questions about a specific time tonight or later (get_table_status is live right-now status only).",
      inputSchema: z.object({
        date: z.string().describe("Date in YYYY-MM-DD format"),
        startTime: z.string().describe("Start time in HH:MM format, venue-local"),
        partySize: z.number().describe("Number of guests"),
        endTime: z
          .string()
          .optional()
          .describe(
            "End time in HH:MM format; omit it and the venue's stay length for this party size applies"
          ),
        tableId: z.string().optional().describe("Table ID to check; omit to ask if any is free"),
      }),
      execute: async ({ date, startTime, endTime, partySize, tableId }) => {
        if (!venueId) return NO_VENUE;
        log.info({ venueId, date, startTime, partySize }, "check_booking_time tool called");
        const start = localToInstant(date, startTime, timeZone);
        const given = endTime ? reservationWindow(date, startTime, endTime, timeZone) : undefined;
        if (!start || (endTime && !given)) {
          return { rejected: true, error: UNREADABLE_TIME };
        }
        try {
          const end = given?.end ?? (await estimatedEnd(api, venueId, start, partySize));
          const verdict = await api.availability.checkBooking(venueId, {
            start,
            end,
            partySize,
            channel: "phone",
            ...(tableId ? { tableId } : {}),
          });
          return bookingVerdictResult(verdict, {
            date,
            startTime,
            endTime: localTimeIn(end, timeZone) ?? endTime ?? "",
          });
        } catch (err) {
          log.error({ err, venueId, date, startTime, partySize }, "check_booking_time failed");
          const refusal = refusalOf(err);
          return refusal ? rejectedResult(refusal) : AVAILABILITY_UNKNOWN;
        }
      },
    }),

    lookup_reservation: tool({
      description: "Find reservations by guest name, date or both (at least one)",
      inputSchema: z.object({
        guestName: z.string().optional().describe("Guest name (or part of it) to search"),
        date: z.string().optional().describe("Date in YYYY-MM-DD format"),
      }),
      execute: async ({ guestName, date }) => {
        if (!venueId) return NO_VENUE;
        log.info({ date, venueId }, "lookup_reservation tool called");
        const dateFilter = date ? { date } : {};
        const name = guestName?.trim();
        // With neither, the list starts at the venue's first booking ever.
        if (!name && !date) {
          return {
            error:
              "Look up a booking by a guest name or a date. For today's bookings use list_today_reservations.",
          };
        }
        try {
          const venueList = await api.reservations.list({
            venueId,
            ...dateFilter,
            ...(name ? { guestName: name } : {}),
            limit: LOOKUP_LIMIT,
          });
          if (!name)
            return maybeStash("lookup_reservation", { reservations: toLocal(venueList.data) });
          // The list is paginated, so a name filter over it alone misses most
          // of a busy venue: resolve the guest first, then list their bookings.
          const guests = await api.guests.search({ venueId, query: guestName! });
          const byGuest = await Promise.all(
            guests.data.slice(0, MAX_GUEST_MATCHES).map((guest) =>
              api.reservations.list({
                venueId,
                guestId: guest.id,
                ...dateFilter,
                limit: LOOKUP_LIMIT,
              })
            )
          );
          // Walk-ins can carry a name with no guest profile; the venue list matched those by name.
          const merged = [...byGuest.flatMap((page) => page.data), ...venueList.data];
          const reservations = merged.filter(
            (r, i) => merged.findIndex((other) => other.id === r.id) === i
          );
          return maybeStash("lookup_reservation", { reservations: toLocal(reservations) });
        } catch (err) {
          log.error({ ...failureLog(err), date, venueId }, "lookup_reservation failed");
          return readFailure(err, "the reservations");
        }
      },
    }),

    search_guests: tool({
      description: "Search guest directory by name, email, or phone",
      inputSchema: z.object({
        query: z.string().describe("Search term (name, email, or phone)"),
      }),
      execute: async ({ query }) => {
        if (!venueId) return NO_VENUE;
        log.info({ venueId }, "search_guests tool called");
        try {
          const result = await api.guests.search({ venueId, query });
          return maybeStash("search_guests", { guests: result.data });
        } catch (err) {
          log.error({ ...failureLog(err), venueId }, "search_guests failed");
          return readFailure(err, "the guests");
        }
      },
    }),

    get_table_status: tool({
      description: "Check the status of a specific table or all tables",
      inputSchema: z.object({
        tableNumber: z.number().optional().describe("Specific table number to check"),
      }),
      execute: async () => {
        if (!venueId) return NO_VENUE;
        log.info({ venueId }, "get_table_status tool called");
        try {
          // activeOnly: archived plans keep their tables (renamed "(archived)", inactive) so
          // bookings keep a table; staff and the model must not see them as live.
          const result = await api.tables.list({ venueId, limit: TABLES_LIMIT, activeOnly: true });
          return maybeStash("get_table_status", { tables: result.data });
        } catch (err) {
          log.error({ err, venueId }, "get_table_status failed");
          return readFailure(err, "the table status");
        }
      },
    }),

    list_today_reservations: tool({
      description: "List all reservations for today or a specified date",
      inputSchema: z.object({
        date: z.string().optional().describe("Date in YYYY-MM-DD format, defaults to today"),
        status: z
          .enum(["PENDING", "CONFIRMED", "CANCELLED", "COMPLETED", "NO_SHOW"])
          .optional()
          .describe("Filter by reservation status"),
      }),
      execute: async ({ date, status }) => {
        if (!venueId) return NO_VENUE;
        log.info({ venueId, date, status }, "list_today_reservations tool called");
        try {
          const rows = await listDayReservations(api, {
            venueId,
            date: date ?? (await currentServiceDayOf(api, venueId, timeZone)),
            ...(status ? { status } : {}),
          });
          return maybeStash("list_today_reservations", { reservations: toLocal(rows) });
        } catch (err) {
          log.error({ err, venueId, date }, "list_today_reservations failed");
          return readFailure(err, "the reservations");
        }
      },
    }),

    inspect_ref: tool({
      description: "Read a field-projected slice of a stored ref_ handle from a large tool output.",
      inputSchema: z.object({
        ref: z.string(),
        collection: z.string().optional(),
        fields: z.array(z.string()).max(20).optional(),
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(50).optional(),
      }),
      execute: async ({ ref, collection, fields, offset, limit }) => {
        if (!workingMemoryScope) {
          const error = "Reference not found.";
          return { error, ...mcpResult({ error }, true) };
        }
        const lookup = workingMemoryStore.get(ref, workingMemoryScope);
        if (!lookup.ok) {
          return { error: lookup.error, ...mcpResult({ error: lookup.error }, true) };
        }
        const inspected = inspectWorkingMemoryEntry(lookup.entry, {
          collection,
          fields,
          offset,
          limit,
        });
        if (typeof inspected.error === "string") {
          return { error: inspected.error, ...mcpResult(inspected, true) };
        }
        return mcpResult(inspected);
      },
    }),

    // ── Render tool (special handling — emits elements) ────
    render_component: tool({
      description:
        "Render interactive UI components in the chat. Use when visual presentation is better than text — availability cards, reservation summaries, confirmation forms. Elements use the rialto component catalog.",
      inputSchema: z.object({
        elements: z.array(
          z.object({
            id: z.string(),
            type: z.string(),
            props: z.record(z.string(), z.unknown()).optional(),
            children: z.array(z.string()).optional(),
          })
        ),
      }),
      execute: async () => ({ rendered: true }),
    }),

    ...createConversationTools({ api, venueId, timeZone, log }),
    ...createMemoryTools({
      userId: options.userId,
      venueId: options.hasVenueAccess === true ? venueId : undefined,
      incognito: options.incognito,
      repository: options.memoryRepository,
    }),
    ...createKnowledgeTools({
      venueId: options.hasVenueAccess === true ? venueId : undefined,
      repository: options.knowledgeRepository,
    }),

    // ── Write tools (require confirmation) ─────────────────
    create_reservation: tool({
      description: "Create a new reservation. Requires confirmation before executing.",
      inputSchema: z.object({
        guestName: z.string().describe("Guest name"),
        date: z.string().describe("Date in YYYY-MM-DD format"),
        startTime: z.string().describe("Start time in HH:MM format"),
        endTime: z
          .string()
          .optional()
          .describe(
            "End time in HH:MM format; omit it and the venue's stay length for this party size applies"
          ),
        partySize: z.number().describe("Number of guests"),
        tableId: z.string().describe("Table ID to reserve"),
        notes: z.string().optional().describe("Reservation notes"),
      }),
      execute: async ({ guestName, date, startTime, endTime, partySize, tableId, notes }) =>
        runWrite(
          {
            action: "create the reservation",
            onError: (err) =>
              log.error({ ...failureLog(err), venueId, date }, "create_reservation failed"),
            describeSent: createFailureResult,
          },
          async (steps) => {
            if (!venueId) return NO_VENUE;
            log.info({ venueId, date, startTime, partySize }, "create_reservation tool called");
            let window: { start: string; end: string } | undefined;
            if (endTime) {
              window = reservationWindow(date, startTime, endTime, timeZone);
            } else {
              const start = localToInstant(date, startTime, timeZone);
              if (start) {
                try {
                  window = { start, end: await estimatedEnd(api, venueId, start, partySize) };
                } catch (err) {
                  log.error(
                    { ...failureLog(err), venueId, date },
                    "create_reservation stay length failed"
                  );
                  return {
                    error:
                      "Couldn't read the venue's booking length, so nothing was booked. Try again, or give an end time.",
                  };
                }
              }
            }
            if (!window) return { error: UNREADABLE_TIME };
            const serviceDayOf = await serviceDaysOf(api, venueId, timeZone);
            steps.sending("lookup_reservation");
            const reservation = await api.reservations.create({
              guestName,
              date: serviceDayOf(window.start) ?? date,
              startTime: window.start,
              endTime: window.end,
              partySize,
              tableId,
              venueId,
              ...(notes ? { notes } : {}),
            });
            return { reservation };
          }
        ),
    }),

    modify_reservation: tool({
      description:
        "Modify an existing reservation (time, table, party size, or notes). Requires confirmation.",
      inputSchema: z.object({
        reservationId: z.string().describe("Reservation ID to modify"),
        date: z.string().optional().describe("New date in YYYY-MM-DD format"),
        startTime: z.string().optional().describe("New start time in HH:MM format"),
        endTime: z.string().optional().describe("New end time in HH:MM format"),
        partySize: z.number().optional().describe("New party size"),
        tableId: z.string().optional().describe("New table ID"),
        notes: z.string().optional().describe("Updated notes"),
      }),
      execute: async ({ reservationId, ...updates }) =>
        runWrite(
          {
            action: "modify the reservation",
            onError: (err) =>
              log.error({ ...failureLog(err), reservationId }, "modify_reservation failed"),
          },
          async (steps) => {
            if (!venueId) return NO_VENUE;
            // Field names only: notes are free text, and can say anything about a guest.
            log.info(
              { reservationId, fields: Object.keys(updates) },
              "modify_reservation tool called"
            );
            const found = await venueReservation(api, venueId, reservationId);
            if ("error" in found) return found;
            const changes = reservationChanges(
              found.reservation,
              updates,
              timeZone,
              reservationWindow,
              UNREADABLE_TIME,
              movesTime(updates) ? await serviceDaysOf(api, venueId, timeZone) : undefined
            );
            if ("error" in changes) return changes;
            const prior = found.reservation;
            const previous: Record<string, unknown> = {};
            if ("date" in changes.update) {
              const start = new Date(prior.startTime);
              const prevDate =
                typeof prior.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(prior.date)
                  ? prior.date
                  : !Number.isNaN(start.getTime())
                    ? todayIn(timeZone, start)
                    : undefined;
              if (prevDate) previous["date"] = prevDate;
            }
            if ("startTime" in changes.update) previous["startTime"] = prior.startTime;
            if ("endTime" in changes.update) previous["endTime"] = prior.endTime;
            if ("partySize" in changes.update) previous["partySize"] = prior.partySize;
            if ("tableId" in changes.update) {
              previous["tableId"] = prior.tableId;
              if (prior.combinationId) previous["combinationId"] = prior.combinationId;
            }
            if ("notes" in changes.update) previous["notes"] = prior.notes ?? "";
            steps.sending("lookup_reservation");
            const reservation = await api.reservations.update(reservationId, changes.update);
            const after: Readonly<Record<string, unknown>> = { ...reservation };
            const written = {
              status: after["status"],
              ...Object.fromEntries(Object.keys(previous).map((field) => [field, after[field]])),
              // Putting a table back also drops a join, so a later join must be seen.
              ...("tableId" in previous ? { combinationId: after["combinationId"] ?? null } : {}),
            };
            return Object.keys(previous).length > 0
              ? withUndoSnapshot(
                  { reservation },
                  { kind: "modify_reservation", reservationId, previous, written }
                )
              : { reservation };
          }
        ),
    }),

    seat_walk_in: tool({
      description:
        "Create a walk-in reservation and seat guests immediately. Requires confirmation.",
      inputSchema: z.object({
        partySize: z.number().describe("Number of guests"),
        tableId: z
          .string()
          .optional()
          .describe("Specific table to seat at (auto-assigns if omitted)"),
        guestName: z.string().optional().describe("Guest name if provided"),
      }),
      execute: async ({ partySize, tableId, guestName }) =>
        runWrite(
          {
            action: "seat the walk-in",
            onError: (err) =>
              log.error({ ...failureLog(err), venueId, partySize }, "seat_walk_in failed"),
          },
          async (steps) => {
            if (!venueId) return NO_VENUE;
            log.info({ venueId, partySize, tableId }, "seat_walk_in tool called");
            if (!tableId) {
              return {
                error: "A table must be specified for walk-ins. Check available tables first.",
              };
            }
            steps.sending("get_table_status");
            const reservation = await api.reservations.walkIn({
              venueId,
              partySize,
              tableId,
              ...(guestName ? { guestName } : {}),
            });
            return { reservation };
          }
        ),
    }),

    update_table_status: tool({
      description:
        "Update a table's status (clean, dirty, occupied, available). Requires confirmation.",
      inputSchema: z.object({
        table: z.string().describe("The table's name or number, as staff call it"),
        status: z.enum(["AVAILABLE", "OCCUPIED", "DIRTY", "READY"]).describe("New table status"),
      }),
      execute: async ({ table: tableRef, status: newStatus }) =>
        runWrite(
          {
            action: "update the table status",
            onError: (err) => log.error({ err, venueId, tableRef }, "update_table_status failed"),
          },
          async (steps) => {
            if (!venueId) return NO_VENUE;
            log.info({ venueId, tableRef, newStatus }, "update_table_status tool called");
            const tablesResult = await api.tables.list({
              venueId,
              limit: TABLES_LIMIT,
              activeOnly: true,
            });
            const resolved = resolveTable(tablesResult.data, tableRef);
            if ("error" in resolved) return resolved;
            const { table } = resolved;
            const previousStatus = asTableStatus((table as { status?: unknown }).status);
            steps.sending("get_table_status");
            const updated = await api.tables.updateStatus(table.id, newStatus);
            return previousStatus && previousStatus !== newStatus
              ? withUndoSnapshot(
                  { table: updated },
                  {
                    kind: "table_status",
                    tableId: table.id,
                    previousStatus,
                    newStatus,
                    writtenAt: updated.updatedAt,
                  }
                )
              : { table: updated };
          }
        ),
    }),

    ...createAvailabilityTools(log, api, { venueId, timeZone }),
    ...createExplainAvailabilityTools(log, api, { venueId }),
    ...createClosureTools(log, api, { venueId, timeZone }),
    ...createPauseTools(log, api, { venueId, timeZone }),
    ...createSettingsTools(log, api, { venueId }),
    ...createScheduleTools(log, api, { venueId, timeZone }),
    ...createGuestTools(log, api, { venueId, timeZone, locale }),
    ...createWaitlistTools(log, api, { venueId, timeZone }),
    ...createMenuTools(log, api, { venueId }),
    ...createMenuStructureTools(log, api, { venueId }),
    ...createFloorPlanTools(log, api, { venueId, floorPlanId: options.floorPlanId }),
    ...createTimelineTools(log, api, { venueId }),
    ...createDepositTools(log, api, { venueId }),
    ...createRecoveryTools(log, api, { venueId }),
    ...createBriefingTools(log, api, { venueId, timeZone }),
  };
  const describeProposal = createProposalContext(api, {
    venueId,
    ...(timeZone ? { timeZone } : {}),
    ...(options.confirmedAction ? { confirmedTool: options.confirmedAction.toolName } : {}),
  });
  return withProposalContext(
    gateWriteTools(
      tools,
      log,
      describeProposal,
      options.confirmedAction,
      options.runOnce,
      {
        api,
        venueId,
        userId: options.userId,
        undoStore: options.undoStore,
      },
      options.autonomy
    ),
    describeProposal,
    GEN_WRITE_TOOLS
  );
}
