import { serviceDayFrom } from "../lib/tonight.js";
import { randomUUID } from "node:crypto";
import { tool } from "ai";
import type { ToolSet } from "ai";
import { z } from "zod";
import type { FastifyBaseLogger } from "fastify";
import {
  addDays,
  currentServiceDateV2,
  expandSectionBlocks,
  weekdayIndexOf,
} from "@mbe/availability";
import type {
  AvailabilityBlock,
  AvailabilityChangesPage,
  AvailabilityConfigV2,
  DateException,
  TonightChange,
} from "@mbe/types";
import {
  NO_REPLAY,
  NO_VENUE,
  failureLog,
  localTimeIn,
  readFailure,
  refusalOf,
  saveUnsure,
  resolveTable,
  unsureFailure,
  type ApiClient,
} from "./gen-tool-support.js";
import { runWrite, type WriteSpec } from "./gen-write-outcome.js";
import {
  WEEK_CHANGES_DAYS,
  describeWeekChanges,
  sectionIdsOf,
  weekChangesV2,
} from "./gen-agent-week-changes.js";

/**
 * Chat tools for Tonight changes (ux.md F7) and undo, targeting ADR-041 V2
 * config (`AvailabilityBlock` + `DateException`). Every input is a flat value,
 * because the chat's confirm bar shows each one as text and what the user
 * confirms is what runs.
 */

const TONIGHT_CHANGE_TYPES = [
  "pause_online",
  "close_early",
  "stop_window",
  "block_tables",
  "pacing",
] as const;
type TonightChangeType = (typeof TONIGHT_CHANGE_TYPES)[number];

const MINUTES_IN_DAY = 1440;
/** `MinuteSchema`'s top: a service day runs on a two-day minute scale (ADR-029). */
const MINUTES_IN_TWO_DAYS = 2880;
/** The reservations API's page-size ceiling; a venue's tables fit in one page. */
const TABLES_LIMIT = 100;

export const AVAILABILITY_PAGE =
  "Tell the user to make this change on the Availability page in the dashboard.";

export const ClockSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a 24-hour venue-local time as HH:MM");

type ChangeField = "closeAt" | "from" | "to" | "service" | "tables" | "covers";
const CHANGE_FIELDS: readonly ChangeField[] = [
  "closeAt",
  "from",
  "to",
  "service",
  "tables",
  "covers",
];

/** The fields each change type takes, and which of them it needs. */
const FIELDS_BY_CHANGE: Record<
  TonightChangeType,
  { readonly allowed: readonly ChangeField[]; readonly required: readonly ChangeField[] }
> = {
  pause_online: { allowed: [], required: [] },
  close_early: { allowed: ["closeAt", "service"], required: ["closeAt"] },
  stop_window: { allowed: ["from", "to"], required: ["from", "to"] },
  block_tables: { allowed: ["tables", "from", "to"], required: ["tables"] },
  pacing: { allowed: ["covers"], required: ["covers"] },
};

const ChangeTonightInputSchema = z
  .object({
    change: z
      .enum(TONIGHT_CHANGE_TYPES)
      .describe(
        "pause_online stops online booking for tonight; close_early stops seating at closeAt; stop_window takes no bookings from..to; block_tables takes the tables out of booking (rest of tonight, or from..to); pacing caps covers per slot"
      ),
    closeAt: ClockSchema.optional().describe("close_early: last time, HH:MM venue-local"),
    from: ClockSchema.optional().describe("stop_window / block_tables: start, HH:MM"),
    to: ClockSchema.optional().describe("stop_window / block_tables: end, HH:MM"),
    service: z
      .string()
      .min(1)
      .optional()
      .describe("close_early: the one service to close early, by name; omit for every service"),
    tables: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe("block_tables: table names or numbers, as staff call them"),
    covers: z.number().int().min(1).optional().describe("pacing: covers per slot"),
  })
  .superRefine((input, ctx) => {
    const { allowed, required } = FIELDS_BY_CHANGE[input.change];
    for (const field of CHANGE_FIELDS) {
      const present = input[field] !== undefined;
      if (present && !allowed.includes(field)) {
        ctx.addIssue({
          code: "custom",
          path: [field],
          message: `${field} doesn't apply to ${input.change}`,
        });
      }
      if (!present && required.includes(field)) {
        ctx.addIssue({ code: "custom", path: [field], message: `${input.change} needs ${field}` });
      }
    }
  });

type ChangeTonightInput = z.infer<typeof ChangeTonightInputSchema>;
type DifferentHoursException = Extract<DateException, { kind: "different_hours" }>;

/** One active Tonight entry in the ADR-041 V2 model. */
export type TonightEntry =
  | { kind: "exception"; exception: DifferentHoursException }
  | { kind: "block"; block: AvailabilityBlock };

const entryId = (entry: TonightEntry): string =>
  entry.kind === "exception" ? entry.exception.id : entry.block.id;

export function clockToMinute(clock: string): number {
  const [hours, minutes] = clock.split(":").map(Number);
  return hours! * 60 + minutes!;
}

/**
 * A wall-clock time on the service day's minute scale: a time before the
 * venue's earliest opening belongs to the night that started the day before
 * (01:00 after a late dinner is minute 1500).
 */
function serviceDayMinute(clock: string, config: AvailabilityConfigV2, date: string): number {
  const minute = clockToMinute(clock);
  const weekday = weekdayIndexOf(date);
  const opens = config.weeklyScheduleServices
    .filter((s) => s.weekday === weekday)
    .map((s) => s.opensAt);
  const earliest = opens.length ? Math.min(...opens) : 0;
  return minute < earliest ? minute + MINUTES_IN_DAY : minute;
}

export function minuteToClock(minute: number): string {
  const wall = minute % MINUTES_IN_DAY;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(wall / 60))}:${pad(wall % 60)}`;
}

const isUnexpired = (
  row: { readonly startsOn: string; readonly expiresAt?: string | null },
  today: string,
  now: Date
): boolean => (row.expiresAt ? Date.parse(row.expiresAt) > now.getTime() : row.startsOn === today);

/** The Tonight changes still in force: blocks with `source: "tonight"` and single-date pacing overlays. */
export function activeTonightRules(
  config: AvailabilityConfigV2,
  today: string,
  now: Date
): TonightEntry[] {
  const blocks: TonightEntry[] = config.availabilityBlocks
    .filter((b) => b.deletedAt == null && b.source === "tonight" && isUnexpired(b, today, now))
    .map((block) => ({ kind: "block", block }));

  const pacing: TonightEntry[] = config.dateExceptions
    .filter(
      (e): e is DifferentHoursException =>
        e.deletedAt == null &&
        e.kind === "different_hours" &&
        e.startsOn === today &&
        e.endsOn === today &&
        e.pacingCap != null &&
        isUnexpired(e, today, now)
    )
    .map((exception) => ({ kind: "exception", exception }));

  return [...blocks, ...pacing];
}

function changeTypeOf(entry: TonightEntry): TonightChangeType {
  if (entry.kind === "exception") return "pacing";
  const { block } = entry;
  if (block.targetKind === "channel") return "pause_online";
  if (block.targetKind === "table") return "block_tables";
  if (block.targetKind === "service") return "close_early";
  if (block.window && block.window.to >= MINUTES_IN_TWO_DAYS) return "close_early";
  return "stop_window";
}

/** A stop window as staff say it; "rest of tonight" (whole day / null) has no times. */
function stopTimes(window: { from: number; to: number } | null | undefined) {
  if (!window || (window.from === 0 && window.to === MINUTES_IN_TWO_DAYS)) return {};
  return { from: minuteToClock(window.from), to: minuteToClock(window.to) };
}

export function describeTonightRule(
  entry: TonightEntry,
  serviceName: (id: string) => string | undefined,
  tableName: (id: string) => string
) {
  const change = changeTypeOf(entry);
  if (entry.kind === "exception") {
    return { change, covers: entry.exception.pacingCap! };
  }
  const { block } = entry;
  if (change === "close_early") {
    const service = block.targetKind === "service" ? serviceName(block.venueServiceId) : undefined;
    return {
      change,
      closeAt: minuteToClock(block.window?.from ?? 0),
      ...(service ? { service } : {}),
    };
  }
  if (change === "pause_online") return { change };
  if (change === "block_tables") {
    const tableIds = block.targetKind === "table" ? block.tableIds : [];
    return { change, tables: tableIds.map(tableName), ...stopTimes(block.window) };
  }
  return { change, ...stopTimes(block.window) };
}

/** `service` as a venue service id, by exact then case-insensitive name. */
export function resolveService(
  config: Pick<AvailabilityConfigV2, "venueServices">,
  name: string
): { id: string } | { error: string } {
  const live = config.venueServices.filter((s) => !s.archivedAt);
  const steps: ReadonlyArray<(s: (typeof live)[number]) => boolean> = [
    (s) => s.name === name.trim(),
    (s) => s.name.toLowerCase() === name.trim().toLowerCase(),
  ];
  for (const matches of steps) {
    const found = live.filter(matches);
    if (found.length === 1) return { id: found[0]!.id };
    if (found.length > 1) return { error: `More than one service is called ${name}. Ask which.` };
  }
  return {
    error: `This venue has no service called ${name}. Its services are ${live.map((s) => s.name).join(", ")}.`,
  };
}

async function resolveTableIds(
  api: ApiClient,
  venueId: string,
  refs: readonly string[]
): Promise<{ ids: string[] } | { error: string }> {
  const { data } = await api.tables.list({ venueId, limit: TABLES_LIMIT, activeOnly: true });
  const ids: string[] = [];
  for (const ref of refs) {
    const resolved = resolveTable(data, ref);
    if ("error" in resolved) return resolved;
    ids.push(resolved.table.id);
  }
  return { ids };
}

/** The API's Tonight change for a checked input, or why it can't be built. */
async function buildChange(
  input: ChangeTonightInput,
  config: AvailabilityConfigV2,
  api: ApiClient,
  venueId: string,
  serviceDate: string
): Promise<{ change: TonightChange } | { error: string }> {
  const minute = (clock: string) => serviceDayMinute(clock, config, serviceDate);
  const window =
    input.from && input.to ? { from: minute(input.from), to: minute(input.to) } : undefined;
  if (window && window.to <= window.from) {
    return { error: `The window must end after it starts (${input.from} to ${input.to}).` };
  }
  switch (input.change) {
    case "pause_online":
      return { change: { type: "pause_online" } };
    case "pacing":
      return { change: { type: "pacing", covers: input.covers! } };
    case "stop_window":
      return { change: { type: "stop_window", ...window! } };
    case "close_early": {
      if (!input.service) {
        return { change: { type: "close_early", closeAt: minute(input.closeAt!) } };
      }
      const service = resolveService(config, input.service);
      if ("error" in service) return service;
      return {
        change: {
          type: "close_early",
          closeAt: minute(input.closeAt!),
          venueServiceId: service.id,
        },
      };
    }
    case "block_tables": {
      const tables = await resolveTableIds(api, venueId, input.tables!);
      if ("error" in tables) return tables;
      return {
        change: {
          type: "block_tables",
          tableIds: tables.ids,
          ...(input.from ? { from: minute(input.from) } : {}),
          ...(input.to ? { to: minute(input.to) } : {}),
        },
      };
    }
  }
}

const TONIGHT_SAVE_UNSURE = saveUnsure("list_tonight_changes");

/**
 * The change Undo is offered on. The server names it (`undoable`), because the newest row of a
 * one-row page is the newest by time, which after a lock-wait race is not the last change. An
 * older API sends no field, so its newest row stands in.
 */
function undoableOf(
  page: AvailabilityChangesPage
): { id: string; summary: string; at: string } | null {
  if (page.undoable !== undefined) return page.undoable;
  const newest = page.items[0];
  return newest?.revertible ? newest : null;
}

/**
 * A refused availability write, in words the model can pass on. `unsure` is set
 * once the write is on its way: until then a failure can't have changed anything.
 */
function availabilityWriteFailure(err: unknown, action: string, unsure: string | undefined) {
  const refusal = refusalOf(err);
  if (!refusal) {
    return unsure
      ? unsureFailure({ error: unsure })
      : { error: `Couldn't ${action} right now. Ask the user to try again shortly.` };
  }
  const base = { refused: true, ...(refusal.code ? { code: refusal.code } : {}) };
  switch (refusal.code ?? (refusal.status === 403 ? "forbidden" : undefined)) {
    case "decision-required":
      return {
        ...base,
        needsDecisions: true,
        error: `This affects existing bookings, and each one needs a decision (cancel, move or keep). ${AVAILABILITY_PAGE} Nothing was changed.`,
      };
    case "version-conflict":
      return {
        ...base,
        error:
          "Availability changed since it was read, so nothing was saved. Check the current Tonight changes and ask the user to confirm again.",
      };
    case "guests-notified":
      return {
        ...base,
        error: "That change already told guests, so it can't be undone. Nothing was changed.",
      };
    case "not-revertable":
      return {
        ...base,
        error:
          "That change was saved before the schedule fold and can't be undone. Nothing was changed.",
      };
    case "forbidden":
      return {
        ...base,
        error:
          "The user doesn't have permission to make this change. A manager can make it, or it can be done on the Availability page.",
      };
    default:
      return { ...base, error: `${refusal.detail} Nothing was changed.` };
  }
}

/** `runWrite`'s spec for a Tonight write, which words its own failures. */
function availabilityWrite(action: string, onError: (err: unknown) => void): WriteSpec {
  return {
    action,
    onError,
    describeSent: (err) => availabilityWriteFailure(err, action, TONIGHT_SAVE_UNSURE),
    describeUnsent: (err) => availabilityWriteFailure(err, action, undefined),
  };
}

export function createAvailabilityTools(
  log: FastifyBaseLogger,
  api: ApiClient,
  {
    venueId,
    timeZone,
  }: { readonly venueId?: string | undefined; readonly timeZone?: string | undefined }
): ToolSet {
  /** The Tonight entries in force, with the V2 config they came from. */
  async function readTonight() {
    const state = await api.availability.getConfigV2(venueId!);
    const now = new Date();
    const rules = activeTonightRules(
      state.config,
      serviceDayFrom(state.config, timeZone, now),
      now
    );
    return { state, rules };
  }

  return {
    // ── Read ───────────────────────────────────────────────
    list_tonight_changes: tool({
      description:
        "List the Tonight changes in force (paused online booking, close early, stopped windows, blocked tables, pacing), and the newest availability change that can still be undone. Call it before ending or undoing a change.",
      inputSchema: z.object({}),
      execute: async () => {
        if (!venueId) return NO_VENUE;
        log.info({ venueId }, "list_tonight_changes tool called");
        try {
          const { state, rules } = await readTonight();
          const needsTables = rules.some(
            (r) => r.kind === "block" && r.block.targetKind === "table" && r.block.tableIds.length
          );
          const tables = needsTables
            ? (await api.tables.list({ venueId, limit: TABLES_LIMIT })).data
            : [];
          const serviceName = (id: string) =>
            state.config.venueServices.find((s) => s.id === id)?.name;
          const tableName = (id: string) => {
            const table = tables.find((t) => t.id === id);
            return table?.name ?? table?.tableNumber ?? id;
          };
          const undoable = undoableOf(await api.availability.listChanges(venueId, { limit: 1 }));
          return {
            changes: rules.map((rule) => describeTonightRule(rule, serviceName, tableName)),
            undoable: undoable ? { summary: undoable.summary, at: undoable.at } : null,
          };
        } catch (err) {
          log.error({ ...failureLog(err), venueId }, "list_tonight_changes failed");
          return readFailure(err, "tonight's availability");
        }
      },
    }),

    list_upcoming_changes: tool({
      description:
        "List what changes at the venue in the 7 days after the current service day: closures, reopenings, special hours, and schedules that start or end. Holidays are not included: for holidays, point the user to the Availability page.",
      inputSchema: z.object({}),
      execute: async () => {
        if (!venueId) return NO_VENUE;
        log.info({ venueId }, "list_upcoming_changes tool called");
        try {
          const { config } = await api.availability.getConfigV2(venueId);
          const today = currentServiceDateV2(
            {
              timezone: timeZone ?? "UTC",
              config: {
                ...config,
                availabilityBlocks: expandSectionBlocks(config.availabilityBlocks, new Map()),
              },
              sectionMembership: new Map(),
            },
            new Date()
          );
          const from = addDays(today, 1);
          const rows = weekChangesV2(config, from);
          const sectionIds = sectionIdsOf(rows, config);
          const sections = sectionIds.length ? await api.floorPlanSections.list(venueId) : [];
          return {
            from,
            to: addDays(from, WEEK_CHANGES_DAYS - 1),
            changes: describeWeekChanges(
              rows,
              config,
              new Map(sections.map((s) => [s.id, s.name]))
            ),
          };
        } catch (err) {
          log.error({ ...failureLog(err), venueId }, "list_upcoming_changes failed");
          return readFailure(err, "the coming week's availability", {
            notEmpty: "that nothing changes this week",
          });
        }
      },
    }),

    // ── Write (each runs only after the user confirms) ─────
    change_tonight_availability: tool({
      description:
        "Make one Tonight change for the venue's current service day; it ends on its own when the day does. Requires confirmation. For a closure, special hours or regular hours on another day, use close_dates, set_special_hours, close_repeating_days or set_regular_hours instead.",
      inputSchema: ChangeTonightInputSchema,
      execute: async (input) =>
        runWrite(
          availabilityWrite("make the change", (err) =>
            log.error(
              { ...failureLog(err), venueId, change: input.change },
              "change_tonight_availability failed"
            )
          ),
          async (steps) => {
            if (!venueId) return NO_VENUE;
            log.info({ venueId, change: input.change }, "change_tonight_availability tool called");
            const state = await api.availability.getConfigV2(venueId);
            const built = await buildChange(
              input,
              state.config,
              api,
              venueId,
              serviceDayFrom(state.config, timeZone, new Date())
            );
            if ("error" in built) return built;
            steps.sending("list_tonight_changes");
            const result = await api.availability.setTonight(venueId, {
              expectedVersion: state.version,
              ruleId: randomUUID(),
              change: built.change,
            });
            const until = localTimeIn(result.expiresAt, timeZone);
            return {
              applied: true,
              serviceDate: result.serviceDate,
              ...(until ? { until } : {}),
            };
          }
        ),
    }),

    end_tonight_change: tool({
      description:
        "End a Tonight change early so its times or tables open again. Bookings a close-early cancelled stay cancelled. Requires confirmation.",
      inputSchema: z.object({
        change: z.enum(TONIGHT_CHANGE_TYPES).describe("The kind of Tonight change to end"),
        from: ClockSchema.optional().describe(
          "When several stop windows or table blocks are in force: the start of the one to end, HH:MM"
        ),
      }),
      execute: async ({ change, from }) =>
        runWrite(
          availabilityWrite("end the change", (err) =>
            log.error({ ...failureLog(err), venueId, change }, "end_tonight_change failed")
          ),
          async (steps) => {
            if (!venueId) return NO_VENUE;
            log.info({ venueId, change }, "end_tonight_change tool called");
            const { rules } = await readTonight();
            const ofKind = rules.filter((entry) => changeTypeOf(entry) === change);
            const matches = from
              ? ofKind.filter(
                  (entry) =>
                    entry.kind === "block" &&
                    entry.block.window != null &&
                    minuteToClock(entry.block.window.from) === from
                )
              : ofKind;
            if (matches.length === 0) {
              return { error: `No ${change.replace(/_/g, " ")} change is in force tonight.` };
            }
            if (matches.length > 1) {
              return {
                error: `More than one ${change.replace(/_/g, " ")} change is in force. Ask which one, by its start time.`,
              };
            }
            steps.sending("list_tonight_changes");
            await api.availability.endTonight(venueId, entryId(matches[0]!), NO_REPLAY);
            return { ended: true, change };
          }
        ),
    }),

    undo_availability_change: tool({
      description:
        "Undo the newest availability change, when list_tonight_changes offers it as undoable. Pass its summary exactly as listed. A change that told guests can't be undone. Requires confirmation.",
      inputSchema: z.object({
        summary: z.string().min(1).describe("The undoable change's summary, copied exactly"),
      }),
      execute: async ({ summary }) =>
        runWrite(
          availabilityWrite("undo the change", (err) =>
            log.error({ ...failureLog(err), venueId }, "undo_availability_change failed")
          ),
          async (steps) => {
            if (!venueId) return NO_VENUE;
            log.info({ venueId }, "undo_availability_change tool called");
            const newest = undoableOf(await api.availability.listChanges(venueId, { limit: 1 }));
            if (!newest) {
              return {
                error: "No availability change can be undone right now. Nothing was changed.",
              };
            }
            // The user confirmed this summary: undo only that change, never whatever is newest now.
            if (newest.summary !== summary) {
              return {
                error: `The newest change is now "${newest.summary}", not the one confirmed. Nothing was changed; ask the user again.`,
              };
            }
            const { version } = await api.availability.getConfigV2(venueId);
            steps.sending("list_tonight_changes");
            await api.availability.revertChange(venueId, newest.id, version);
            return { undone: true, summary };
          }
        ),
    }),
  };
}
