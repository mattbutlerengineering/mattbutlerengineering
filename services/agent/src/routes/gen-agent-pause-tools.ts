import { serviceDayFrom } from "../lib/tonight.js";
import { randomUUID } from "node:crypto";
import { tool } from "ai";
import type { ToolSet } from "ai";
import { z } from "zod";
import type { FastifyBaseLogger } from "fastify";
import { GUEST_MESSAGE_MAX_LENGTH } from "@mbe/types";
import type { AvailabilityBlock, AvailabilityConfigV2, ClosureTargetV2 } from "@mbe/types";
import { closureWrite, writeIfNoBookings } from "./gen-agent-closure-tools.js";
import { UNTIL_REOPENED, dayNumber, spanText } from "./gen-agent-closure-support.js";
import {
  NO_REPLAY,
  NO_VENUE,
  failureLog,
  resolveTable,
  type ApiClient,
} from "./gen-tool-support.js";
import { runWrite, type WriteSteps } from "./gen-write-outcome.js";

/**
 * Chat tools for booking pauses and table pauses, targeting ADR-041 V2
 * `AvailabilityBlock` endpoints (compatible with PAT write-scope allowlist).
 */

const TABLES_LIMIT = 100;

export const UntilField = z
  .string()
  .min(1)
  .describe(
    `The last date paused as YYYY-MM-DD (today or later), or "${UNTIL_REOPENED}" for no end`
  );

type ToolContext = {
  readonly log: FastifyBaseLogger;
  readonly api: ApiClient;
  readonly venueId: string | undefined;
  readonly timeZone: string | undefined;
};

const liveBlocks = (config: AvailabilityConfigV2, today: string): AvailabilityBlock[] =>
  config.availabilityBlocks.filter(
    (b) => b.deletedAt == null && b.source !== "tonight" && (b.endsOn == null || b.endsOn >= today)
  );

/** The pause the Pause dialog or `pause_online_booking` made, still in force. */
const onlinePauses = (config: AvailabilityConfigV2, today: string): AvailabilityBlock[] =>
  liveBlocks(config, today).filter(
    (b) => b.targetKind === "channel" && b.source === "pause" && b.channels.includes("online")
  );

/** `endsOn` of a pause: null when it has no end, else a real date that is not in the past. */
export function checkUntil(
  until: string,
  today: string
): { endsOn: string | null } | { error: string } {
  if (until.trim() === UNTIL_REOPENED) return { endsOn: null };
  const end = dayNumber(until);
  if (end === undefined) {
    return {
      error: `The last date can't be read. Use a real date as YYYY-MM-DD, or "${UNTIL_REOPENED}". Nothing was changed.`,
    };
  }
  if (end < dayNumber(today)!) {
    return { error: `${until.trim()} is in the past (today is ${today}). Nothing was changed.` };
  }
  return { endsOn: until.trim() };
}

/** Reopens one pause block. Sends the block as read as `seen`, so a change in the gap is refused. */
async function resumeBlock(
  { api, venueId }: ToolContext,
  steps: WriteSteps,
  block: AvailabilityBlock,
  fields: Record<string, unknown>
) {
  steps.sending("list_closures");
  const saved = await api.availability.reopenClosureV2(venueId!, block.id, false, NO_REPLAY, {
    kind: "block",
    block,
  });
  if (saved.stillClosed?.everyDate) {
    return {
      resumed: false,
      pauseRemoved: true,
      ...fields,
      note: "The pause was removed, but another closure still keeps those dates shut, so nothing can be booked yet.",
    };
  }
  return { resumed: true, ...fields, was: spanText(block) };
}

function pauseOnlineBooking(ctx: ToolContext) {
  const { log, api, venueId, timeZone } = ctx;
  return tool({
    description:
      "Pause ONLINE booking from today until a date or until it is resumed, so guests can't book on the booking widget; phone and staff bookings and existing bookings are untouched. Optionally add a message guests see. Requires confirmation. To undo, use resume_online_booking. For only the rest of tonight use change_tonight_availability.",
    inputSchema: z.object({
      until: UntilField,
      message: z
        .string()
        .min(1)
        .max(GUEST_MESSAGE_MAX_LENGTH)
        .optional()
        .describe("A short message guests see while booking is paused"),
    }),
    execute: async ({ until, message }) =>
      runWrite(
        closureWrite(
          "pause online booking",
          "Couldn't pause online booking right now. Nothing was changed.",
          (err, sent) =>
            log.error(
              { ...failureLog(err), venueId },
              sent ? "pause_online_booking save failed" : "pause_online_booking failed"
            )
        ),
        async (steps) => {
          if (!venueId) return NO_VENUE;
          log.info({ venueId }, "pause_online_booking tool called");
          const state = await api.availability.getConfigV2(venueId);
          const today = serviceDayFrom(state.config, timeZone, new Date());
          const end = checkUntil(until, today);
          if ("error" in end) return end;
          const existing = onlinePauses(state.config, today)[0];
          if (existing) {
            return {
              error: `Online booking is already paused (${spanText(existing)}). Resume it first to change when it ends. Nothing was changed.`,
            };
          }
          const target: ClosureTargetV2 = {
            kind: "block",
            block: {
              id: randomUUID(),
              targetKind: "channel",
              channels: ["online"],
              source: "pause",
              startsOn: today,
              endsOn: end.endsOn,
              repeatWeekdays: [],
              excludedDates: [],
              window: null,
              ...(message ? { guestMessage: message } : {}),
            },
          };
          steps.sending("list_closures");
          await api.availability.createClosureV2(
            venueId,
            { expectedVersion: state.version, target, decisions: [] },
            randomUUID()
          );
          return {
            saved: true,
            from: today,
            until: end.endsOn ?? UNTIL_REOPENED,
            note: "Online booking is paused. Existing bookings are untouched. resume_online_booking undoes it.",
          };
        }
      ),
  });
}

function resumeOnlineBooking(ctx: ToolContext) {
  const { log, api, venueId, timeZone } = ctx;
  return tool({
    description:
      "Resume online booking: remove the pause so guests can book online again. This undoes pause_online_booking and the Pause button. Requires confirmation. Pauses for only tonight are ended with end_tonight_change.",
    inputSchema: z.object({}),
    execute: async () =>
      runWrite(
        closureWrite(
          "resume online booking",
          "Couldn't read the pauses. Nothing was changed.",
          (err, sent) =>
            log.error(
              { ...failureLog(err), venueId },
              sent ? "resume pause failed" : "resume_online_booking failed to read"
            )
        ),
        async (steps) => {
          if (!venueId) return NO_VENUE;
          log.info({ venueId }, "resume_online_booking tool called");
          const state = await api.availability.getConfigV2(venueId);
          const pauses = onlinePauses(
            state.config,
            serviceDayFrom(state.config, timeZone, new Date())
          );
          if (pauses.length !== 1) {
            return {
              error:
                pauses.length === 0
                  ? "Online booking isn't paused by a pause made from the dashboard or chat. Check list_closures; a Tonight pause is ended with end_tonight_change. Nothing was changed."
                  : "More than one online pause is in force, so they can't be told apart here. Use the Availability page. Nothing was changed.",
            };
          }
          return resumeBlock(ctx, steps, pauses[0]!, { booking: "online" });
        }
      ),
  });
}

export async function namedTableIds(
  api: ApiClient,
  venueId: string,
  names: readonly string[]
): Promise<{ ids: string[]; names: string[] } | { error: string }> {
  const { data } = await api.tables.list({ venueId, limit: TABLES_LIMIT, activeOnly: true });
  const found = new Map<string, string>();
  for (const name of names) {
    const resolved = resolveTable(data, name);
    if ("error" in resolved) return { error: `${resolved.error} Nothing was changed.` };
    found.set(resolved.table.id, resolved.table.name ?? resolved.table.tableNumber ?? name);
  }
  return { ids: [...found.keys()], names: [...found.values()] };
}

/**
 * The V2 `AvailabilityBlock` target a table pause saves. Uses only the keys
 * allowed by `pat-write-scope.ts`'s `TABLE_PAUSE_BLOCK_V2_FIELDS`.
 */
export const tablePauseTarget = (
  tableIds: readonly string[],
  today: string,
  endsOn: string | null
): ClosureTargetV2 => ({
  kind: "block",
  block: {
    id: randomUUID(),
    targetKind: "table",
    tableIds: [...tableIds],
    startsOn: today,
    endsOn,
    repeatWeekdays: [],
    excludedDates: [],
    window: null,
    source: "pause",
  },
});

export const TablesField = z
  .array(z.string().min(1))
  .min(1)
  .describe("The tables' names or numbers, as staff call them");

function pauseTables(ctx: ToolContext) {
  const { log, api, venueId, timeZone } = ctx;
  return tool({
    description:
      "Take tables out of booking from today until a date or until resumed (a table pause: nothing can be booked on them). It saves only when no booking sits on those tables; otherwise it refuses and the user finishes it on the Availability page. Requires confirmation. To undo, use resume_tables. For only the rest of tonight use change_tonight_availability.",
    inputSchema: z.object({ tables: TablesField, until: UntilField }),
    execute: async ({ tables, until }) =>
      runWrite(
        closureWrite("pause the tables", "Couldn't pause the tables. Nothing was changed.", (err) =>
          log.error({ ...failureLog(err), venueId }, "pause_tables failed")
        ),
        async (steps) => {
          if (!venueId) return NO_VENUE;
          log.info({ venueId }, "pause_tables tool called");
          const state = await api.availability.getConfigV2(venueId);
          const today = serviceDayFrom(state.config, timeZone, new Date());
          const end = checkUntil(until, today);
          if ("error" in end) return end;
          const named = await namedTableIds(api, venueId, tables);
          if ("error" in named) return named;
          const target = tablePauseTarget(named.ids, today, end.endsOn);
          const outcome = await writeIfNoBookings(api, venueId, target, state.version, () =>
            steps.sending("list_closures")
          );
          if (!("saved" in outcome)) return outcome;
          return {
            saved: true,
            tables: named.names,
            from: today,
            until: end.endsOn ?? UNTIL_REOPENED,
          };
        }
      ),
  });
}

/** The one V2 table pause block that holds exactly `tables`, or why there is not exactly one. */
export async function findTablePause(
  api: ApiClient,
  venueId: string,
  tables: readonly string[],
  timeZone: string | undefined
) {
  const named = await namedTableIds(api, venueId, tables);
  if ("error" in named) return named;
  const state = await api.availability.getConfigV2(venueId);
  const wanted = [...named.ids].sort().join(",");
  const matches = liveBlocks(
    state.config,
    serviceDayFrom(state.config, timeZone, new Date())
  ).filter(
    (b) =>
      b.targetKind === "table" &&
      b.window == null &&
      b.repeatWeekdays.length === 0 &&
      [...b.tableIds].sort().join(",") === wanted
  );
  if (matches.length !== 1) {
    return {
      error:
        matches.length === 0
          ? "Those tables aren't paused together by a table pause. Check list_closures, and name exactly the tables that were paused. Nothing was changed."
          : "More than one pause holds those tables, so they can't be told apart here. Use the Availability page. Nothing was changed.",
    };
  }
  return { state, named, block: matches[0]! };
}

function resumeTables(ctx: ToolContext) {
  const { log, api, venueId, timeZone } = ctx;
  return tool({
    description:
      "Put paused tables back into booking: remove the table pause that holds exactly these tables. This undoes pause_tables. Requires confirmation. Section closures and Tonight table blocks are not ended here.",
    inputSchema: z.object({ tables: TablesField }),
    execute: async ({ tables }) =>
      runWrite(
        closureWrite(
          "resume the tables",
          "Couldn't read the pauses. Nothing was changed.",
          (err, sent) =>
            log.error(
              { ...failureLog(err), venueId },
              sent ? "resume pause failed" : "resume_tables failed to read"
            )
        ),
        async (steps) => {
          if (!venueId) return NO_VENUE;
          log.info({ venueId }, "resume_tables tool called");
          const found = await findTablePause(api, venueId, tables, timeZone);
          if ("error" in found) return found;
          const { named, block } = found;
          return resumeBlock(ctx, steps, block, { tables: named.names });
        }
      ),
  });
}

export function createPauseTools(
  log: FastifyBaseLogger,
  api: ApiClient,
  {
    venueId,
    timeZone,
  }: { readonly venueId?: string | undefined; readonly timeZone?: string | undefined }
): ToolSet {
  const ctx: ToolContext = { log, api, venueId, timeZone };
  return {
    pause_online_booking: pauseOnlineBooking(ctx),
    resume_online_booking: resumeOnlineBooking(ctx),
    pause_tables: pauseTables(ctx),
    resume_tables: resumeTables(ctx),
  };
}
