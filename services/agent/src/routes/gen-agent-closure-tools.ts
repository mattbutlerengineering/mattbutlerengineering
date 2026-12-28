import { randomUUID } from "node:crypto";
import { tool } from "ai";
import type { ToolSet } from "ai";
import { z } from "zod";
import type { FastifyBaseLogger } from "fastify";
import { weekdayIndexOf } from "@mbe/availability";
import type {
  AvailabilityConfigV2,
  ClosureTargetV2,
  DateExceptionServiceV2,
  ReopenResult,
} from "@mbe/types";
import {
  AVAILABILITY_PAGE,
  ClockSchema,
  minuteToClock,
  resolveService,
} from "./gen-agent-availability-tools.js";
import {
  CHECK_FAILED,
  NO_REGULAR_HOURS,
  SAVE_UNSURE,
  SCOPES,
  UNREADABLE_SPAN_DATE,
  UNTIL_REOPENED,
  WEEKDAYS,
  affectedResult,
  checkHours,
  checkEvenings,
  closedDays,
  closureFailure,
  closureOnDay,
  closureReadFailure,
  closureReadToken,
  dayNumber,
  findReopenable,
  hasSpecialHours,
  isLiveDatedException,
  isLiveManualBlock,
  scopeNeedsService,
  scopeOfClosedBy,
  scopeOfTarget,
  serviceName,
  spanOf,
  spanText,
  type Impact,
} from "./gen-agent-closure-support.js";
import {
  failureLog,
  NO_REPLAY,
  NO_VENUE,
  notExecuted,
  readFailure,
  refusalOf,
  type ApiClient,
  todayIn,
} from "./gen-tool-support.js";
import { serviceDayFrom } from "../lib/tonight.js";
import { runWrite, type WriteSpec } from "./gen-write-outcome.js";

/**
 * Chat tools for closures and special hours on dates after tonight, targeting
 * ADR-041 V2 `DateException` and `AvailabilityBlock` endpoints.
 */

// ── Saving ──────────────────────────────────────────────────

/**
 * Saves `target` only when it touches no booking. The impact is read here, in the
 * confirmed call, so a booking made after the user confirmed still refuses; a
 * failed or unreadable check never falls through to the save.
 */
export async function writeIfNoBookings(
  api: ApiClient,
  venueId: string,
  target: ClosureTargetV2,
  expectedVersion: number,
  sending: () => void
): Promise<{ saved: true } | Record<string, unknown>> {
  let impact: Impact;
  try {
    impact = await api.availability.getClosureImpactV2(venueId, target);
  } catch (err) {
    return notExecuted(closureReadFailure(err, CHECK_FAILED));
  }
  if (typeof impact?.reservations !== "number" || !Array.isArray(impact.groups)) {
    return notExecuted({ error: CHECK_FAILED });
  }
  if (impact.reservations > 0 || impact.groups.length > 0) {
    return notExecuted(affectedResult(impact));
  }
  sending();
  await api.availability.createClosureV2(
    venueId,
    { expectedVersion, target, decisions: [] },
    randomUUID()
  );
  return { saved: true };
}

// ── Special hours ───────────────────────────────────────────

/**
 * The services running on `date`, read directly from `WeeklyScheduleService`
 * weekday rows (ADR-041 — no `servicesOn` or `dayHours` sets), with
 * `serviceId`'s hours replaced and per-service `rules` preserved.
 */
async function specialServices(
  api: ApiClient,
  venueId: string,
  config: AvailabilityConfigV2,
  date: string,
  serviceId: string,
  hours: { opensAt: number; lastSeatingAt: number; closesAt: number }
): Promise<{ services: DateExceptionServiceV2[] } | { error: string }> {
  const days = await api.availability.listDays(venueId, { from: date, to: date });
  const scheduleId = days.find((d) => d.serviceDate === date)?.scheduleId;
  if (!scheduleId) return { error: NO_REGULAR_HOURS };
  const live = new Set(config.venueServices.filter((s) => !s.archivedAt).map((s) => s.id));
  const weekday = weekdayIndexOf(date);
  const rows = config.weeklyScheduleServices.filter(
    (row) =>
      row.weeklyScheduleId === scheduleId && row.weekday === weekday && live.has(row.venueServiceId)
  );
  if (!rows.some((row) => row.venueServiceId === serviceId)) {
    return {
      error: `${serviceName(config, serviceId)} isn't one of the regular services on ${date}, so there is nothing to base its special hours on. ${AVAILABILITY_PAGE}`,
    };
  }
  return {
    services: rows.map((row) => ({
      venueServiceId: row.venueServiceId,
      ...(row.venueServiceId === serviceId
        ? hours
        : { opensAt: row.opensAt, lastSeatingAt: row.lastSeatingAt, closesAt: row.closesAt }),
      seating: row.seating,
      bookingTypes: [...row.bookingTypes],
      ...(row.rules ? { rules: row.rules } : {}),
    })),
  };
}

// ── Listing ─────────────────────────────────────────────────

/** `cancelled` is undefined when the counts could not be read: unknown is never shown as zero. */
function describeTarget(
  target: ClosureTargetV2,
  config: AvailabilityConfigV2,
  cancelled: number | undefined
) {
  const guests = cancelled === undefined ? {} : { cancelledGuests: cancelled };
  if (target.kind === "exception") {
    const { exception } = target;
    if (exception.kind === "different_hours") {
      return {
        type: "special hours",
        ...spanOf(exception),
        ...guests,
        hours: (exception.services?.services ?? []).map((s) => ({
          service: serviceName(config, s.venueServiceId),
          opensAt: minuteToClock(s.opensAt),
          lastSeating: minuteToClock(s.lastSeatingAt),
          closesAt: minuteToClock(s.closesAt),
        })),
      };
    }
    return {
      type: "closed",
      ...spanOf(exception),
      scope: scopeOfTarget(target, config),
      ...guests,
      readAs: closureReadToken(target),
    };
  }
  const { block } = target;
  const repeats =
    block.repeatWeekdays.length > 0
      ? { repeatsOn: block.repeatWeekdays.map((d) => WEEKDAYS[d]) }
      : {};
  return {
    type: "closed",
    ...spanOf(block),
    ...repeats,
    scope: scopeOfTarget(target, config),
    ...(block.window ? { fromTime: minuteToClock(block.window.from) } : {}),
    ...guests,
    readAs: closureReadToken(target),
  };
}

const DateField = z.string().min(1).describe("Venue-local date as YYYY-MM-DD");
const ScopeField = z
  .enum(SCOPES)
  .describe("whole_venue closes everything; service closes only the service named in service");
const ServiceField = z
  .string()
  .min(1)
  .optional()
  .describe("The service's name, only when scope is service");

type ToolContext = {
  readonly log: FastifyBaseLogger;
  readonly api: ApiClient;
  readonly venueId: string | undefined;
  readonly timeZone: string | undefined;
};

/** `runWrite`'s spec for a closure write; `unread` is what a failed read before it says. */
export function closureWrite(
  action: string,
  unread: string,
  onError: WriteSpec["onError"]
): WriteSpec {
  return {
    action,
    onError,
    describeSent: (err) => closureFailure(err, SAVE_UNSURE),
    describeUnsent: (err) => closureReadFailure(err, unread),
  };
}

function closeDates({ log, api, venueId, timeZone }: ToolContext) {
  return tool({
    description:
      "Close the whole venue (scope whole_venue) or one service (scope service, with its name) on a date or a run of dates after tonight. Requires confirmation; only use whole_venue when the user asked to close the whole venue. It saves only when no booking is affected; otherwise it refuses and the user finishes it on the Availability page. For tonight use change_tonight_availability.",
    inputSchema: z
      .object({
        scope: ScopeField,
        service: ServiceField,
        date: DateField.describe("First date to close, as YYYY-MM-DD; after today"),
        endDate: DateField.optional().describe("Last date to close; omit for a single date"),
      })
      .superRefine(scopeNeedsService),
    execute: async ({ scope, service, date, endDate }) =>
      runWrite(
        closureWrite(
          "close the dates",
          "Couldn't close the dates right now. Nothing was changed.",
          (err) => log.error({ ...failureLog(err), venueId }, "close_dates failed")
        ),
        async (steps) => {
          if (!venueId) return NO_VENUE;
          log.info({ venueId, scope }, "close_dates tool called");
          const state = await api.availability.getConfigV2(venueId);
          const now = new Date();
          const span = checkEvenings(
            date,
            endDate,
            serviceDayFrom(state.config, timeZone, now),
            todayIn(timeZone, now)
          );
          if ("error" in span) return span;
          const svc = scope === "service" ? resolveService(state.config, service!) : undefined;
          if (svc && "error" in svc) return svc;
          const closed = closedDays(state.config, svc?.id, span.from, span.to);
          const named = (t: ClosureTargetV2) =>
            `${scopeOfTarget(t, state.config)} ${spanText(t.kind === "exception" ? t.exception : t.block)}`;
          if (closed.length === dayNumber(span.to)! - dayNumber(span.from)! + 1) {
            const closures = [...new Set(closed.map((c) => named(c.target)))].join("; ");
            return {
              error: `This is already closed (${closures}), which covers those dates. Nothing was changed.`,
            };
          }
          const target: ClosureTargetV2 = svc
            ? {
                kind: "block",
                block: {
                  id: randomUUID(),
                  targetKind: "service",
                  venueServiceId: svc.id,
                  startsOn: span.from,
                  endsOn: span.to,
                  repeatWeekdays: [],
                  excludedDates: [],
                  window: null,
                  source: "manual",
                },
              }
            : {
                kind: "exception",
                exception: {
                  id: randomUUID(),
                  kind: "closed",
                  startsOn: span.from,
                  endsOn: span.to,
                  source: "manual",
                },
              };
          const outcome = await writeIfNoBookings(api, venueId, target, state.version, () =>
            steps.sending("list_closures")
          );
          if (!("saved" in outcome)) return outcome;
          return {
            saved: true,
            ...spanOf({ startsOn: span.from, endsOn: span.to }),
            to: span.to,
            scope: scopeOfTarget(target, state.config),
            note: `No booking was affected, so no guest was told.${closed.map((c) => ` ${c.date} was already closed (${named(c.target)}): it stays closed until that closure is reopened too.`).join("")}`,
            ...(closed.length > 0
              ? { alreadyClosed: closed.map((c) => ({ date: c.date, by: named(c.target) })) }
              : {}),
          };
        }
      ),
  });
}

function setSpecialHours({ log, api, venueId, timeZone }: ToolContext) {
  return tool({
    description:
      "Set one service's hours on a single date after tonight; the day's other services keep their regular hours and each service's seating pattern stays as it is. Requires confirmation. It saves only when no booking is affected; otherwise it refuses and the user finishes it on the Availability page. A date that already has special hours, or a closure of that service, is changed on the Availability page. For tonight use change_tonight_availability.",
    inputSchema: z.object({
      date: DateField.describe("The date, as YYYY-MM-DD; after today"),
      service: z.string().min(1).describe("The service whose hours change, by name"),
      opensAt: ClockSchema.describe("Opening time, HH:MM venue-local"),
      lastSeating: ClockSchema.describe("Last seating, HH:MM venue-local"),
      closesAt: ClockSchema.describe("Closing time, HH:MM venue-local; after midnight is fine"),
    }),
    execute: async ({ date, service, ...times }) =>
      runWrite(
        closureWrite(
          "set the hours",
          "Couldn't set the hours right now. Nothing was changed.",
          (err) => log.error({ ...failureLog(err), venueId }, "set_special_hours failed")
        ),
        async (steps) => {
          if (!venueId) return NO_VENUE;
          log.info({ venueId }, "set_special_hours tool called");
          const state = await api.availability.getConfigV2(venueId);
          const now = new Date();
          const span = checkEvenings(
            date,
            undefined,
            serviceDayFrom(state.config, timeZone, now),
            todayIn(timeZone, now)
          );
          if ("error" in span) return span;
          const hours = checkHours(times);
          if ("error" in hours) return hours;
          if (hasSpecialHours(state.config, span.from)) {
            return {
              error: `${span.from} already has special hours. Change or remove them on the Availability page.`,
            };
          }
          const svc = resolveService(state.config, service);
          if ("error" in svc) return svc;
          const closed = closureOnDay(state.config, svc.id, span.from);
          if (closed) {
            return {
              error: `${serviceName(state.config, svc.id)} is closed on ${span.from} by an existing closure (${scopeOfTarget(closed, state.config)}), so special hours would change nothing guests can see. Change or remove that closure on the Availability page first.`,
            };
          }
          const built = await specialServices(api, venueId, state.config, span.from, svc.id, hours);
          if ("error" in built) return built;
          const target: ClosureTargetV2 = {
            kind: "exception",
            exception: {
              id: randomUUID(),
              kind: "different_hours",
              startsOn: span.from,
              endsOn: span.from,
              services: { version: 1, services: built.services },
              source: "manual",
            },
          };
          const outcome = await writeIfNoBookings(api, venueId, target, state.version, () =>
            steps.sending("list_closures")
          );
          if (!("saved" in outcome)) return outcome;
          return {
            saved: true,
            date: span.from,
            service: serviceName(state.config, svc.id),
            ...times,
          };
        }
      ),
  });
}

/**
 * The guest note for a finished reopen. A notice is only requested here: it is
 * sent in the background, so delivery is never claimed.
 */
function reopenNote(cancelled: number, notified: number, datesPassed: boolean): string {
  if (cancelled === 0) return "No guest was cancelled by this closure, so no notice was requested.";
  const guestsOf = (n: number) => (n === 1 ? "1 guest" : `${n} guests`);
  if (notified > 0) {
    const rest =
      notified < cancelled
        ? ` The other ${cancelled - notified} were not asked: their booking date has passed.`
        : "";
    return `Asked to notify the ${guestsOf(notified)} the closure cancelled that it has reopened; delivery isn't confirmed here. They stay cancelled.${rest}`;
  }
  const why = datesPassed ? ": their booking dates have passed" : "";
  return `The ${guestsOf(cancelled)} the closure cancelled ${cancelled === 1 ? "was" : "were"} not asked to be notified that it has reopened${why}. They stay cancelled.`;
}

/** Each closure that keeps some of the reopened dates closed, in words. */
function stillClosedFields(saved: ReopenResult, config: AvailabilityConfigV2) {
  const by = saved.stillClosed?.by ?? [];
  if (by.length === 0) return { stillClosed: undefined, note: "" };
  const stillClosed = by.map((rule) => {
    const from = rule.window ? ` from ${minuteToClock(rule.window.from)}` : "";
    return { dates: rule.dates, by: `${scopeOfClosedBy(rule, config)}${from} ${spanText(rule)}` };
  });
  return {
    stillClosed,
    note: stillClosed
      .map((s) => ` ${s.dates.join(", ")} stays closed by another closure (${s.by}).`)
      .join(""),
  };
}

const CLOSURE_CHANGED = notExecuted({
  refused: true as const,
  changed: true,
  error:
    "This closure changed since it was listed (a teammate may have edited it), so it wasn't reopened. Tell the user it changed and they should look again: call list_closures, show what is there now, and ask whether to reopen it. Don't repeat the same call. Nothing was changed.",
});

function reopenClosure({ log, api, venueId }: ToolContext) {
  return tool({
    description: `Reopen a closure of the whole venue or one service so its slots return, unless another closure also closes those dates: stillClosed then names it, and reopened is false when no date came back, so say so instead of saying it reopened. Pass the closure's full span exactly as list_closures gives it (to is "${UNTIL_REOPENED}" for one with no end) and its scope; a different span is refused with the real one. Guests it already cancelled stay cancelled. Requires confirmation. Special hours, repeating closures and booking or table pauses are changed on the Availability page. Call list_closures first and pass the closure's readAs: the reopen goes ahead only if the closure is still as that list showed it. If it says the closure changed since it was listed, nothing was reopened: call list_closures again, tell the user what is there now, and ask before proposing again; never repeat the same call. If the closure cancelled guests, ask whether to tell them.`,
    inputSchema: z
      .object({
        from: DateField.describe("The closure's first date, as YYYY-MM-DD"),
        to: z
          .string()
          .min(1)
          .describe(
            `The closure's last date as YYYY-MM-DD, or "${UNTIL_REOPENED}" if it has no end`
          ),
        scope: ScopeField,
        service: ServiceField,
        tellCancelledGuests: z
          .boolean()
          .describe("Whether to tell the guests the closure cancelled that it has reopened"),
        readAs: z
          .string()
          .min(1)
          .describe(
            "The closure's readAs exactly as list_closures gave it; never invent or reuse one from an earlier list"
          ),
      })
      .superRefine(scopeNeedsService),
    execute: async ({ from, to, scope, service, tellCancelledGuests, readAs }) =>
      runWrite(
        {
          action: "reopen the closure",
          onError: (err, sent) =>
            log.error(
              { ...failureLog(err), venueId },
              sent ? "reopen_closure failed" : "reopen_closure failed to read"
            ),
          describeSent: (err) =>
            refusalOf(err)?.code === "version-conflict"
              ? CLOSURE_CHANGED
              : closureFailure(err, SAVE_UNSURE),
          describeUnsent: (err) =>
            closureReadFailure(err, "Couldn't read the closures. Nothing was changed."),
        },
        async (steps) => {
          if (!venueId) return NO_VENUE;
          log.info({ venueId, scope }, "reopen_closure tool called");
          const start = dayNumber(from);
          const end = to.trim() === UNTIL_REOPENED ? null : dayNumber(to);
          if (start === undefined || end === undefined) return { error: UNREADABLE_SPAN_DATE };
          if (end !== null && end < start) {
            return { error: `The last date (${to}) is before the first (${from}).` };
          }
          const state = await api.availability.getConfigV2(venueId);
          const svc = scope === "service" ? resolveService(state.config, service!) : undefined;
          if (svc && "error" in svc) return svc;
          const found = findReopenable(state.config, {
            from: from.trim(),
            to: end === null ? null : to.trim(),
            scope,
            serviceId: svc?.id,
          });
          if ("error" in found) return { refused: true, ...found };
          const { target, id } = found;
          if (closureReadToken(target) !== readAs) return CLOSURE_CHANGED;
          const config = state.config;
          const scopeText = scopeOfTarget(target, config);
          const counts = await api.availability.listClosures(venueId).catch((err: unknown) => {
            log.error({ ...failureLog(err), venueId }, "reopen_closure counts failed");
            return undefined;
          });
          if (!counts) {
            return {
              error:
                "Couldn't read how many guests this closure cancelled, so it can't decide whether to tell them. Nothing was changed. Ask the user to try again shortly.",
            };
          }
          const summary = counts.find((c) => c.ruleId === id);
          const cancelled = summary?.cancelled ?? 0;
          const reachable = summary?.upcomingCancelled ?? cancelled;
          const told = tellCancelledGuests && reachable > 0;
          steps.sending("list_closures");
          const saved = await api.availability.reopenClosureV2(
            venueId,
            id,
            told,
            NO_REPLAY,
            target
          );
          const notified = told ? (saved.notified ?? reachable) : 0;
          const stays = stillClosedFields(saved, config);
          const span = target.kind === "exception" ? target.exception : target.block;
          const shared = {
            ...spanOf(span),
            scope: scopeText,
            guestsCancelled: cancelled,
            noticeRequested: notified > 0,
            ...(stays.stillClosed ? { stillClosed: stays.stillClosed } : {}),
          };
          if (saved.stillClosed?.everyDate) {
            return {
              reopened: false,
              closureRemoved: true,
              ...shared,
              note: `This closure was removed, but its dates did not reopen.${stays.note} Guests can't book until that closure is reopened too, so no guest was told to rebook.`,
            };
          }
          return {
            reopened: true,
            ...shared,
            note: `${reopenNote(cancelled, notified, tellCancelledGuests && reachable === 0)}${stays.note}`,
          };
        }
      ),
  });
}

function listClosures({ log, api, venueId, timeZone }: ToolContext) {
  return tool({
    description:
      "List the venue's closures and special hours from today on: their dates, what is closed, the hours, and how many guests each cancelled (cancelledGuests; countsUnavailable means the counts could not be read, so do not assume zero). Call it before reopen_closure.",
    inputSchema: z.object({}),
    execute: async () => {
      if (!venueId) return NO_VENUE;
      log.info({ venueId }, "list_closures tool called");
      try {
        const [state, counts] = await Promise.all([
          api.availability.getConfigV2(venueId),
          api.availability.listClosures(venueId).catch((err: unknown) => {
            log.error({ ...failureLog(err), venueId }, "list_closures counts failed");
            return undefined;
          }),
        ]);
        const today = serviceDayFrom(state.config, timeZone, new Date());
        const targets: Array<{ id: string; startsOn: string; target: ClosureTargetV2 }> = [
          ...state.config.dateExceptions
            .filter(isLiveDatedException)
            .filter((e) => e.kind === "closed" || e.services != null)
            .filter((e) => e.endsOn >= today)
            .map((exception) => ({
              id: exception.id,
              startsOn: exception.startsOn,
              target: { kind: "exception" as const, exception },
            })),
          ...state.config.availabilityBlocks
            .filter(isLiveManualBlock)
            .filter((b) => b.endsOn == null || b.endsOn >= today)
            .map((block) => ({
              id: block.id,
              startsOn: block.startsOn,
              target: { kind: "block" as const, block },
            })),
        ];
        const closures = targets
          .sort((a, b) => a.startsOn.localeCompare(b.startsOn))
          .map(({ id, target }) =>
            describeTarget(
              target,
              state.config,
              counts ? (counts.find((c) => c.ruleId === id)?.cancelled ?? 0) : undefined
            )
          );
        return { closures, ...(counts ? {} : { countsUnavailable: true }) };
      } catch (err) {
        log.error({ ...failureLog(err), venueId }, "list_closures failed");
        return readFailure(err, "the closures");
      }
    },
  });
}

export function createClosureTools(
  log: FastifyBaseLogger,
  api: ApiClient,
  {
    venueId,
    timeZone,
  }: { readonly venueId?: string | undefined; readonly timeZone?: string | undefined }
): ToolSet {
  const context: ToolContext = { log, api, venueId, timeZone };
  return {
    list_closures: listClosures(context),
    close_dates: closeDates(context),
    set_special_hours: setSpecialHours(context),
    reopen_closure: reopenClosure(context),
  };
}
