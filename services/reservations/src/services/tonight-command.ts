import { createHash } from "node:crypto";
import {
  MINUTES_PER_DAY,
  addDays,
  currentServiceDate,
  currentServiceDateV2,
  expandSectionBlocks,
  resolveDay,
  resolveDayV2,
  serviceDayInstant,
  weekdayIndexOf,
} from "@mbe/availability";
import type {
  AvailabilityBlock,
  AvailabilityConfig,
  AvailabilityConfigV2,
  DateException,
  DateRule,
  ReopenResult,
  SetTonightBody,
  TonightChange,
  TonightResult,
} from "@mbe/types";
import type { PrismaClient } from "../generated/prisma/index.js";
import {
  loadConfigState,
  type ConfigState,
  type SavedChange,
  type StoreDb,
} from "./availability-config.js";
import { commitSave } from "./availability-commit.js";
import {
  commitSaveV2,
  hasV2WriteDelegates,
  loadConfigStateV2,
  type ConfigStateV2,
  type StoreDbV2,
} from "./availability-config-v2.js";
import { isV2ReadEnabled } from "./availability-snapshot-shared.js";
import { tonightDetail, tonightEndedDetail } from "./availability-change-detail.js";
import {
  createClosure,
  mayCloseFor,
  TONIGHT_RULE_KINDS,
  type ClosureCaller,
  type ClosurePostCommit,
  type CreateClosureOutcome,
} from "./closure-command.js";
import { createClosureV2, mayCloseForV2 } from "./closure-command-v2.js";
import { inAvailabilityTransaction, refuse, Refused } from "./availability-refusal.js";
import { prisma } from "./database.js";
import type { ActedVia } from "./reservation-events.js";

/**
 * The Tonight API (docs/features/venue-availability/architecture.md
 * § Reservations HTTP). A Tonight change is a `tonight` date rule for the
 * current service day with a server-computed `expiresAt`. The engine reads a
 * Tonight rule only on its own `startsOn`, so it is gone from the next service
 * day with no cron and no schedule touched.
 *
 * Pause online, stop window, table blocks and pacing leave existing bookings
 * alone and are written here, through `commitSave`, the shared save path (version
 * compare-and-set, rows, audit row). A close-early can strand bookings, so
 * it goes through the closure command (decisions, outcomes, cancels and moves
 * in one transaction); this file only builds its rule.
 */

type StoreClient = Pick<PrismaClient, "$transaction">;
type Db = StoreDb;

/** A band that runs to the end of the service day, past-midnight tail included. */
const REST_OF_TONIGHT = 2 * MINUTES_PER_DAY;

/** Only a close-early runs the closure command, so only it can owe post-commit work. */
export type SetTonightOutcome =
  | { kind: "saved"; result: TonightResult; postCommit: ClosurePostCommit | null }
  | SetTonightRefusal;

type SetTonightRefusal = Exclude<CreateClosureOutcome, { kind: "saved" }>;

interface TonightDeps {
  createClosure: typeof createClosure;
  createClosureV2?: typeof createClosureV2;
}

interface TonightPacingOverlayMeta {
  exceptionId: string;
  previousPacingCap: number | null;
  previousKind: "different_hours" | "use_schedule";
  previousScheduleId?: string;
}

function dayBoundaryV2(state: ConfigStateV2, serviceDate: string): Date {
  const planned: AvailabilityConfigV2 = {
    ...state.effective,
    dateExceptions: state.effective.dateExceptions.filter((e) => e.source !== "tonight"),
    availabilityBlocks: state.effective.availabilityBlocks.filter((b) => b.source !== "tonight"),
  };
  const closes = resolveDayV2(
    {
      timezone: state.timezone,
      config: {
        ...planned,
        availabilityBlocks: expandSectionBlocks(
          planned.availabilityBlocks,
          state.sectionMembership
        ),
      },
      sectionMembership: state.sectionMembership,
    },
    serviceDate
  ).services.map((s) => s.closesAt);
  const end = Math.max(MINUTES_PER_DAY, ...closes);
  return (
    serviceDayInstant(serviceDate, end, state.timezone) ??
    serviceDayInstant(serviceDate, end + 60, state.timezone) ??
    new Date(`${addDays(serviceDate, 1)}T00:00:00.000Z`)
  );
}

function buildBlockV2(
  body: SetTonightBody,
  serviceDate: string,
  expiresAt: Date
): AvailabilityBlock {
  const base = {
    id: body.ruleId,
    startsOn: serviceDate,
    endsOn: serviceDate,
    repeatWeekdays: [] as number[],
    excludedDates: [] as string[],
    source: "tonight" as const,
    expiresAt: expiresAt.toISOString(),
    guestMessage: body.guestMessage ?? null,
    staffNote: body.staffNote ?? null,
  };
  const { change } = body;
  switch (change.type) {
    case "pause_online": {
      const from = change.from ?? 0;
      const to = change.to ?? REST_OF_TONIGHT;
      const window = from <= 0 && to >= REST_OF_TONIGHT ? null : { version: 1 as const, from, to };
      return { ...base, targetKind: "channel", channels: ["online"], window };
    }
    case "close_early":
      return change.venueServiceId
        ? {
            ...base,
            targetKind: "service",
            venueServiceId: change.venueServiceId,
            window: { version: 1, from: change.closeAt, to: REST_OF_TONIGHT },
          }
        : {
            ...base,
            targetKind: "venue",
            window: { version: 1, from: change.closeAt, to: REST_OF_TONIGHT },
          };
    case "stop_window":
      return {
        ...base,
        targetKind: "venue",
        window: { version: 1, from: change.from, to: change.to },
      };
    case "block_tables": {
      const from = change.from ?? 0;
      const to = change.to ?? REST_OF_TONIGHT;
      const window = from <= 0 && to >= REST_OF_TONIGHT ? null : { version: 1 as const, from, to };
      return { ...base, targetKind: "table", tableIds: [...change.tableIds], window };
    }
    case "pacing":
      throw new Error("pacing is stored on DateException, not AvailabilityBlock");
  }
}

function blockFingerprint(block: AvailabilityBlock): string {
  return JSON.stringify(
    sortKeys({
      targetKind: block.targetKind,
      venueServiceId: block.targetKind === "service" ? block.venueServiceId : null,
      channels: block.targetKind === "channel" ? [...block.channels].sort() : [],
      sectionId: block.targetKind === "section" ? block.sectionId : null,
      tableIds: block.targetKind === "table" ? [...block.tableIds].sort() : [],
      window: block.window ?? null,
      source: block.source,
    })
  );
}

function closeEarlyKeyV2(block: AvailabilityBlock): string {
  const digest = createHash("sha256").update(blockFingerprint(block)).digest("hex").slice(0, 16);
  return `tonight:${block.id}:${digest}`;
}

/**
 * Tonight `close_early` convenience (ADR-041 §3.2): returns IDs of existing live Tonight
 * `stop_window` blocks on the same target whose window is subsumed by `[closeAt, 2880]`.
 * Manual Manager blocks are never removed (they still produce `block_conflict`).
 */
function subsumedTonightStopIds(
  state: ConfigStateV2,
  closeEarlyBlock: AvailabilityBlock,
  serviceDate: string
): string[] {
  const closeAt = closeEarlyBlock.window?.from ?? 0;
  return state.stored.availabilityBlocks
    .filter((b) => {
      if (b.id === closeEarlyBlock.id || b.deletedAt != null) return false;
      if (b.source !== "tonight" || b.startsOn !== serviceDate) return false;
      if (b.window == null) return false;
      if (b.window.from < closeAt || b.window.to > REST_OF_TONIGHT) return false;
      if (closeEarlyBlock.targetKind === "venue") return b.targetKind === "venue";
      if (closeEarlyBlock.targetKind === "service") {
        return b.targetKind === "service" && b.venueServiceId === closeEarlyBlock.venueServiceId;
      }
      return false;
    })
    .map((b) => b.id);
}

function rebuildBlockTables(blocks: readonly AvailabilityBlock[]) {
  return blocks.flatMap((b) =>
    b.targetKind === "table" && !b.deletedAt
      ? b.tableIds.map((tableId) => ({ blockId: b.id, tableId }))
      : []
  );
}

async function replayBlockV2(
  tx: StoreDbV2,
  venueId: string,
  block: AvailabilityBlock,
  state: ConfigStateV2
): Promise<TonightResult | null> {
  const existing = state.stored.availabilityBlocks.find((b) => b.id === block.id);
  if (!existing) {
    if (state.stored.dateExceptions.some((e) => e.id === block.id)) {
      throw new Refused({ kind: "closure_exists" });
    }
    return null;
  }
  if (existing.source !== "tonight" || blockFingerprint(existing) !== blockFingerprint(block)) {
    throw new Refused({ kind: "closure_exists" });
  }
  const saved = await tx.availabilityChange.findFirst({
    where: { venueId, kind: "tonight", inverse: { path: ["tonight", "ruleId"], equals: block.id } },
    select: { id: true, inverse: true },
  });
  const meta = (saved?.inverse as { tonight?: TonightMeta } | null | undefined)?.tonight;
  return {
    ruleId: block.id,
    version: meta?.version ?? state.version,
    changeId: saved?.id ?? "",
    serviceDate: existing.startsOn,
    expiresAt: existing.expiresAt ?? block.expiresAt ?? "",
    outcomes: ZERO_OUTCOMES,
  };
}

async function setTonightPacingV2(
  tx: StoreDbV2,
  input: {
    venueId: string;
    caller: ClosureCaller;
    body: SetTonightBody & { change: Extract<TonightChange, { type: "pacing" }> };
    serviceDate: string;
    expiresAt: Date;
    now: Date;
  }
): Promise<TonightResult> {
  const { venueId, caller, body, serviceDate, expiresAt, now } = input;
  const covers = body.change.covers;

  // Replay check when the client retries the exact same ruleId + covers.
  const initialState = await loadConfigStateV2(tx, venueId, now);
  if (!initialState) return refuse({ kind: "not_found" });
  const existingById = initialState.stored.dateExceptions.find((e) => e.id === body.ruleId);
  if (existingById) {
    if (
      existingById.kind === "different_hours" &&
      existingById.startsOn === serviceDate &&
      existingById.endsOn === serviceDate &&
      existingById.pacingCap === covers
    ) {
      const saved = await tx.availabilityChange.findFirst({
        where: {
          venueId,
          kind: "tonight",
          inverse: { path: ["tonight", "ruleId"], equals: existingById.id },
        },
        select: { id: true, inverse: true },
      });
      const meta = (saved?.inverse as { tonight?: TonightMeta } | null | undefined)?.tonight;
      return {
        ruleId: existingById.id,
        version: meta?.version ?? initialState.version,
        changeId: saved?.id ?? "",
        serviceDate,
        expiresAt: existingById.expiresAt ?? expiresAt.toISOString(),
        outcomes: ZERO_OUTCOMES,
      };
    }
    throw new Refused({ kind: "closure_exists" });
  }
  if (initialState.stored.availabilityBlocks.some((b) => b.id === body.ruleId)) {
    throw new Refused({ kind: "closure_exists" });
  }

  let effectiveRuleId = body.ruleId;
  const saved = await commitSaveV2(
    tx,
    {
      venueId,
      actorId: caller.actorId,
      actorName: caller.actorName ?? null,
      actedVia: caller.actedVia ?? null,
      version: { expected: body.expectedVersion },
      now,
    },
    async (state, { committedVersion }) => {
      const sameDayExc = state.stored.dateExceptions.find(
        (e) => e.deletedAt == null && e.startsOn === serviceDate && e.endsOn === serviceDate
      );

      let nextException: DateException;
      let overlayMeta: TonightPacingOverlayMeta | undefined;

      if (!sameDayExc) {
        // Case 1: No single-date DateException on today -> create pacing-only different_hours.
        effectiveRuleId = body.ruleId;
        nextException = {
          id: body.ruleId,
          kind: "different_hours",
          startsOn: serviceDate,
          endsOn: serviceDate,
          services: null,
          pacingCap: covers,
          source: "tonight",
          expiresAt: expiresAt.toISOString(),
          guestMessage: body.guestMessage ?? null,
          staffNote: body.staffNote ?? null,
        };
      } else if (sameDayExc.kind === "closed") {
        // Case 4: Closed single-date exception -> refuse with 422 day_closed.
        throw new Refused({
          kind: "invalid",
          issues: [
            {
              path: "change.covers",
              code: "day_closed",
              message: "Cannot lower pacing on a closed day.",
            },
          ],
        });
      } else if (sameDayExc.kind === "different_hours") {
        // Case 2: Existing single-date different_hours -> update pacingCap in place, preserving hours/bookingOpensAt.
        effectiveRuleId = sameDayExc.id;
        overlayMeta = {
          exceptionId: sameDayExc.id,
          previousPacingCap: sameDayExc.pacingCap ?? null,
          previousKind: "different_hours",
        };
        nextException = {
          ...sameDayExc,
          pacingCap: covers,
        };
      } else {
        // Case 3: Existing single-date use_schedule -> materialize schedule's weekday services into different_hours.
        effectiveRuleId = sameDayExc.id;
        const weekday = weekdayIndexOf(serviceDate);
        const scheduleServices = state.effective.weeklyScheduleServices
          .filter((r) => r.weeklyScheduleId === sameDayExc.scheduleId && r.weekday === weekday)
          .map((r) => ({
            venueServiceId: r.venueServiceId,
            opensAt: r.opensAt,
            lastSeatingAt: r.lastSeatingAt,
            closesAt: r.closesAt,
            seating: r.seating,
            bookingTypes: [...r.bookingTypes],
            ...(r.rules ? { rules: r.rules } : {}),
          }));
        overlayMeta = {
          exceptionId: sameDayExc.id,
          previousPacingCap: null,
          previousKind: "use_schedule",
          previousScheduleId: sameDayExc.scheduleId,
        };
        nextException = {
          id: sameDayExc.id,
          kind: "different_hours",
          startsOn: sameDayExc.startsOn,
          endsOn: serviceDate,
          services: { version: 1, services: scheduleServices },
          pacingCap: covers,
          bookingOpensAt: sameDayExc.bookingOpensAt ?? null,
          source: sameDayExc.source,
          holidayKey: sameDayExc.holidayKey ?? null,
          guestMessage: sameDayExc.guestMessage ?? null,
          staffNote: sameDayExc.staffNote ?? null,
          expiresAt: sameDayExc.expiresAt ?? null,
        };
      }

      const nextConfig: AvailabilityConfigV2 = {
        ...state.effective,
        dateExceptions: [
          ...state.effective.dateExceptions.filter((e) => e.id !== nextException.id),
          nextException,
        ],
      };

      return {
        next: nextConfig,
        kind: "tonight",
        validate: "full",
        stranded: "caller",
        prepare: () => {
          const meta: TonightMeta = { ruleId: effectiveRuleId, version: committedVersion };
          return {
            summary: describeChange(body.change),
            detail: tonightDetail(body.change),
            inverseMeta: {
              tonight: meta,
              ...(overlayMeta ? { tonightPacingOverlay: overlayMeta } : {}),
            },
          };
        },
      };
    }
  );

  return {
    ruleId: effectiveRuleId,
    version: saved.version,
    changeId: saved.changeId,
    serviceDate,
    expiresAt: expiresAt.toISOString(),
    outcomes: ZERO_OUTCOMES,
  };
}

/**
 * The end of the service day `serviceDate`: midnight after it, or the latest
 * close of its planned services when one runs past midnight. Planned means
 * without Tonight changes, so ending a close-early never moves it.
 */
function dayBoundary(state: ConfigState, serviceDate: string): Date {
  const planned: AvailabilityConfig = {
    ...state.effective,
    dateRules: state.effective.dateRules.filter((r) => r.kind !== "tonight"),
  };
  const closes = resolveDay(
    { timezone: state.timezone, config: planned },
    serviceDate
  ).services.map((s) => s.closesAt);
  const end = Math.max(MINUTES_PER_DAY, ...closes);
  return (
    serviceDayInstant(serviceDate, end, state.timezone) ??
    serviceDayInstant(serviceDate, end + 60, state.timezone) ??
    new Date(`${addDays(serviceDate, 1)}T00:00:00.000Z`)
  );
}

type RuleShape = Pick<
  Extract<DateRule, { kind: "tonight" }>,
  "targetKind" | "payload" | "venueServiceId" | "bookingTypes" | "tableIds"
>;

function shapeOf(change: TonightChange): RuleShape {
  switch (change.type) {
    case "pause_online":
      return {
        targetKind: "booking",
        bookingTypes: ["online"],
        payload: {
          version: 1,
          stop: { from: change.from ?? 0, to: change.to ?? REST_OF_TONIGHT },
        },
      };
    case "close_early":
      return change.venueServiceId
        ? {
            targetKind: "service",
            venueServiceId: change.venueServiceId,
            payload: { version: 1, closeAt: change.closeAt },
          }
        : { targetKind: "venue", payload: { version: 1, closeAt: change.closeAt } };
    case "stop_window":
      return {
        targetKind: "venue",
        payload: { version: 1, stop: { from: change.from, to: change.to } },
      };
    case "block_tables":
      return {
        targetKind: "tables",
        tableIds: change.tableIds,
        payload: {
          version: 1,
          stop: { from: change.from ?? 0, to: change.to ?? REST_OF_TONIGHT },
        },
      };
    case "pacing":
      return { targetKind: "venue", payload: { version: 1, pacing: { covers: change.covers } } };
  }
}

function buildRule(
  body: SetTonightBody,
  serviceDate: string,
  expiresAt: Date
): Extract<DateRule, { kind: "tonight" }> {
  return {
    id: body.ruleId,
    kind: "tonight",
    ...shapeOf(body.change),
    startsOn: serviceDate,
    endsOn: serviceDate,
    expiresAt: expiresAt.toISOString(),
    ...(body.guestMessage ? { guestMessage: body.guestMessage } : {}),
    ...(body.staffNote ? { staffNote: body.staffNote } : {}),
  };
}

function describeChange(change: TonightChange): string {
  switch (change.type) {
    case "pause_online":
      return "Tonight: online booking paused";
    case "close_early":
      return "Tonight: closing early";
    case "stop_window":
      return "Tonight: booking stopped for a window";
    case "block_tables":
      return `Tonight: ${change.tableIds.length} table(s) blocked`;
    case "pacing":
      return `Tonight: pacing lowered to ${change.covers} covers`;
  }
}

const sortKeys = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sortKeys)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, v]) => [k, sortKeys(v)])
        )
      : value;

/** What makes two Tonight rules the same change, for telling a retry from an id clash. */
function fingerprint(rule: DateRule): string {
  return JSON.stringify(
    sortKeys({
      kind: rule.kind,
      targetKind: rule.targetKind,
      venueServiceId: rule.venueServiceId ?? null,
      bookingTypes: rule.bookingTypes ?? [],
      tableIds: [...(rule.tableIds ?? [])].sort(),
      payload: "payload" in rule ? rule.payload : null,
    })
  );
}

/** The stored rule with this id, refusing it when it is a different change. */
function storedSame(
  state: ConfigState,
  rule: DateRule
): Extract<DateRule, { kind: "tonight" }> | null {
  const existing = state.stored.dateRules.find((r) => r.id === rule.id);
  if (!existing) return null;
  if (existing.kind !== "tonight" || fingerprint(existing) !== fingerprint(rule)) {
    throw new Refused({ kind: "closure_exists" });
  }
  return existing;
}

/**
 * The closure command's replay key for a close-early: the id and the change,
 * so the same id with another `closeAt` never replays the first result, even
 * after that close-early was ended and its rule is gone.
 */
function closeEarlyKey(rule: DateRule): string {
  const digest = createHash("sha256").update(fingerprint(rule)).digest("hex").slice(0, 16);
  return `tonight:${rule.id}:${digest}`;
}

interface TonightMeta {
  ruleId: string;
  version: number;
}

const ZERO_OUTCOMES = { cancel: 0, move: 0, keep_notify: 0, keep_silent: 0 };

async function replayOf(
  tx: Db,
  venueId: string,
  rule: Extract<DateRule, { kind: "tonight" }>,
  state: ConfigState
): Promise<TonightResult | null> {
  const existing = storedSame(state, rule);
  if (!existing) return null;
  const saved = await tx.availabilityChange.findFirst({
    where: { venueId, kind: "tonight", inverse: { path: ["tonight", "ruleId"], equals: rule.id } },
    select: { id: true, inverse: true },
  });
  const meta = (saved?.inverse as { tonight?: TonightMeta } | null | undefined)?.tonight;
  return {
    ruleId: rule.id,
    version: meta?.version ?? state.version,
    changeId: saved?.id ?? "",
    serviceDate: existing.startsOn,
    expiresAt: existing.expiresAt ?? rule.expiresAt ?? "",
    outcomes: ZERO_OUTCOMES,
  };
}

/** The config with this Tonight rule in force, replacing any stored under its id. */
function withRule(state: ConfigState, rule: DateRule): AvailabilityConfig {
  return {
    ...state.effective,
    dateRules: [...state.effective.dateRules.filter((r) => r.id !== rule.id), rule],
  };
}

/**
 * Writes a Tonight change through the shared save path: the version compare-and-set, validation
 * (no stranded check: these leave bookings alone), the rows, the audit row and the projection.
 */
async function writeChange(
  tx: Db,
  input: {
    venueId: string;
    actorId: string;
    actorName: string | null;
    actedVia?: ActedVia | null;
    now: Date;
    body: SetTonightBody;
  },
  rule: Extract<DateRule, { kind: "tonight" }>
): Promise<TonightResult> {
  const { venueId, actorId, actorName, actedVia, now, body } = input;
  const saved = await commitSave(
    tx,
    { venueId, actorId, actorName, actedVia, version: { expected: body.expectedVersion }, now },
    async (state, { committedVersion }) => ({
      next: withRule(state, rule),
      kind: "tonight",
      validate: "full",
      stranded: "caller",
      prepare: () => {
        const meta: TonightMeta = { ruleId: rule.id, version: committedVersion };
        return {
          summary: describeChange(body.change),
          detail: tonightDetail(body.change),
          inverseMeta: { tonight: meta },
        };
      },
    })
  );
  return {
    ruleId: rule.id,
    version: saved.version,
    changeId: saved.changeId,
    serviceDate: rule.startsOn,
    expiresAt: rule.expiresAt ?? "",
    outcomes: ZERO_OUTCOMES,
  };
}

const GATED_CHANGES: ReadonlySet<TonightChange["type"]> = new Set([
  "stop_window",
  "block_tables",
  "pause_online",
]);

type Prepared =
  | { kind: "saved"; result: TonightResult }
  | { kind: "delegate"; rule: Extract<DateRule, { kind: "tonight" }> }
  | {
      kind: "delegate_v2";
      block: AvailabilityBlock;
      subsumedBlockIds: string[];
    };

/**
 * Applies one Tonight change for the venue's current service day. Open to any
 * venue member (Host or Manager); a close-early's Manager/Host limits are the
 * closure command's.
 */
export async function setTonight(
  input: { venueId: string; caller: ClosureCaller; body: SetTonightBody; now: Date },
  client: StoreClient = prisma,
  deps: TonightDeps = { createClosure, createClosureV2 }
): Promise<SetTonightOutcome> {
  const { venueId, caller, body, now } = input;
  const prepared = await inAvailabilityTransaction<Prepared, SetTonightRefusal>(
    client,
    venueId,
    async (tx) => {
      if (isV2ReadEnabled() && hasV2WriteDelegates(tx)) {
        const dbV2 = tx as unknown as StoreDbV2;
        const stateV2 = await loadConfigStateV2(dbV2, venueId, now);
        if (!stateV2) return refuse({ kind: "not_found" });
        const serviceDate = currentServiceDateV2(
          {
            timezone: stateV2.timezone,
            config: {
              ...stateV2.effective,
              availabilityBlocks: expandSectionBlocks(
                stateV2.effective.availabilityBlocks,
                stateV2.sectionMembership
              ),
            },
            sectionMembership: stateV2.sectionMembership,
          },
          now
        );
        const expiresAt = dayBoundaryV2(stateV2, serviceDate);

        if (body.change.type === "pacing") {
          const result = await setTonightPacingV2(dbV2, {
            venueId,
            caller,
            body: body as SetTonightBody & { change: Extract<TonightChange, { type: "pacing" }> },
            serviceDate,
            expiresAt,
            now,
          });
          return { kind: "saved", result };
        }

        const block = buildBlockV2(body, serviceDate, expiresAt);
        if (body.change.type === "close_early") {
          const existing = stateV2.stored.availabilityBlocks.find((b) => b.id === block.id);
          if (
            existing &&
            (existing.source !== "tonight" ||
              blockFingerprint(existing) !== blockFingerprint(block))
          ) {
            throw new Refused({ kind: "closure_exists" });
          }
          if (stateV2.stored.dateExceptions.some((e) => e.id === block.id)) {
            throw new Refused({ kind: "closure_exists" });
          }
          const subsumedBlockIds = subsumedTonightStopIds(stateV2, block, serviceDate);
          return { kind: "delegate_v2", block, subsumedBlockIds };
        }

        const replayed = await replayBlockV2(dbV2, venueId, block, stateV2);
        if (replayed) return { kind: "saved", result: replayed };

        if (GATED_CHANGES.has(body.change.type)) {
          const allowed = await mayCloseForV2(dbV2, venueId, caller, { kind: "block", block }, now);
          if (!allowed) return refuse({ kind: allowed === null ? "not_found" : "forbidden" });
        }

        const saved = await commitSaveV2(
          dbV2,
          {
            venueId,
            actorId: caller.actorId,
            actorName: caller.actorName ?? null,
            actedVia: caller.actedVia ?? null,
            version: { expected: body.expectedVersion },
            now,
          },
          async (lockedState, { committedVersion }) => {
            const availabilityBlocks = [
              ...lockedState.effective.availabilityBlocks.filter((b) => b.id !== block.id),
              block,
            ];
            return {
              next: {
                ...lockedState.effective,
                availabilityBlocks,
                availabilityBlockTables: rebuildBlockTables(availabilityBlocks),
              },
              kind: "tonight",
              validate: "full",
              stranded: "caller",
              prepare: () => {
                const meta: TonightMeta = { ruleId: block.id, version: committedVersion };
                return {
                  summary: describeChange(body.change),
                  detail: tonightDetail(body.change),
                  inverseMeta: { tonight: meta },
                };
              },
            };
          }
        );
        return {
          kind: "saved",
          result: {
            ruleId: block.id,
            version: saved.version,
            changeId: saved.changeId,
            serviceDate: block.startsOn,
            expiresAt: block.expiresAt ?? "",
            outcomes: ZERO_OUTCOMES,
          },
        };
      }

      const state = await loadConfigState(tx, venueId, now);
      if (!state) return refuse({ kind: "not_found" });
      const serviceDate = currentServiceDate(
        { timezone: state.timezone, config: state.effective },
        now
      );
      const rule = buildRule(body, serviceDate, dayBoundary(state, serviceDate));
      if (body.change.type === "close_early") {
        storedSame(state, rule);
        return { kind: "delegate", rule };
      }
      const replayed = await replayOf(tx, venueId, rule, state);
      if (replayed) return { kind: "saved", result: replayed };
      if (GATED_CHANGES.has(body.change.type)) {
        // A stop, table block or pause that leaves nothing bookable closes the night like a
        // close-early does (#7721); one that leaves a table and a channel open stays a Host's.
        // After the replay check: a saved stop's retry is not a new close.
        const allowed = await mayCloseFor(tx, venueId, caller, rule, now);
        if (!allowed) return refuse({ kind: allowed === null ? "not_found" : "forbidden" });
      }
      const result = await writeChange(
        tx,
        {
          venueId,
          actorId: caller.actorId,
          actorName: caller.actorName ?? null,
          actedVia: caller.actedVia ?? null,
          now,
          body,
        },
        rule
      );
      return { kind: "saved", result };
    }
  );
  if (
    prepared.kind !== "saved" &&
    prepared.kind !== "delegate" &&
    prepared.kind !== "delegate_v2"
  ) {
    return prepared;
  }
  if (prepared.kind === "saved") return { ...prepared, postCommit: null };
  if (prepared.kind === "delegate_v2") {
    const { block, subsumedBlockIds } = prepared;
    const runCloseV2 = deps.createClosureV2 ?? createClosureV2;
    const closed = await runCloseV2(
      {
        venueId,
        caller,
        body: {
          expectedVersion: body.expectedVersion,
          target: { kind: "block", block },
          ...(subsumedBlockIds.length > 0
            ? {
                alongside: {
                  upsertExceptions: [],
                  removeExceptions: [],
                  upsertBlocks: [],
                  removeBlocks: subsumedBlockIds,
                },
              }
            : {}),
          decisions: body.decisions,
        },
        idempotencyKey: closeEarlyKeyV2(block),
        now,
        allowSubsumedTonightRemovals: subsumedBlockIds.length > 0,
      },
      client
    );
    if (closed.kind !== "saved") return closed;
    return {
      kind: "saved",
      result: { ...closed.result, serviceDate: block.startsOn, expiresAt: block.expiresAt ?? "" },
      postCommit: closed.postCommit,
    };
  }
  const { rule } = prepared;
  const closed = await deps.createClosure({
    venueId,
    caller,
    body: { expectedVersion: body.expectedVersion, rule, decisions: body.decisions },
    idempotencyKey: closeEarlyKey(rule),
    now,
    ruleKinds: TONIGHT_RULE_KINDS,
  });
  if (closed.kind !== "saved") return closed;
  return {
    kind: "saved",
    result: { ...closed.result, serviceDate: rule.startsOn, expiresAt: rule.expiresAt ?? "" },
    postCommit: closed.postCommit,
  };
}

export type EndTonightOutcome = { kind: "ended"; result: ReopenResult } | { kind: "not_found" };

/**
 * Ends a Tonight change early (a soft delete through the same writer, with its
 * inverse). Bookings a close-early cancelled stay cancelled.
 *
 * No expectedVersion is asked for: ending is by rule id, idempotent in effect, and a Host ending
 * Tonight in live service must not be refused for a version they could not know (#8121). The
 * version bump takes the venue row first, so the state the diff and the inverse read is the
 * current one, never a save's that committed while this waited; a refusal rolls the bump back.
 */
export async function endTonight(
  input: {
    venueId: string;
    ruleId: string;
    caller: Pick<ClosureCaller, "actorId" | "actorName" | "actedVia">;
    now: Date;
  },
  client: StoreClient = prisma
): Promise<EndTonightOutcome> {
  const { venueId, ruleId, caller, now } = input;
  const saved = await inAvailabilityTransaction<SavedChange, { kind: "not_found" }>(
    client,
    venueId,
    (tx) => {
      if (isV2ReadEnabled() && hasV2WriteDelegates(tx)) {
        const dbV2 = tx as unknown as StoreDbV2;
        return commitSaveV2(
          dbV2,
          {
            venueId,
            actorId: caller.actorId,
            actorName: caller.actorName ?? null,
            actedVia: caller.actedVia ?? null,
            version: { current: true },
            now,
          },
          async (state) => {
            const blk = state.stored.availabilityBlocks.find((b) => b.id === ruleId);
            if (blk) {
              if (blk.source !== "tonight") return refuse({ kind: "not_found" });
              const availabilityBlocks = state.stored.availabilityBlocks.filter(
                (b) => b.id !== ruleId
              );
              return {
                next: {
                  ...state.stored,
                  availabilityBlocks,
                  availabilityBlockTables: rebuildBlockTables(availabilityBlocks),
                },
                validate: "touched",
                stranded: "caller",
                kind: "tonight_end",
                summary: "Tonight change ended",
                detail: tonightEndedDetail(),
              };
            }

            const exc = state.stored.dateExceptions.find((e) => e.id === ruleId);
            if (!exc || exc.kind !== "different_hours") return refuse({ kind: "not_found" });

            // Standalone pacing-only Tonight exception -> soft-delete row.
            if (exc.source === "tonight" && exc.services == null && exc.bookingOpensAt == null) {
              return {
                next: {
                  ...state.stored,
                  dateExceptions: state.stored.dateExceptions.filter((e) => e.id !== ruleId),
                },
                validate: "touched",
                stranded: "caller",
                kind: "tonight_end",
                summary: "Tonight change ended",
                detail: tonightEndedDetail(),
              };
            }

            // Overlaid Tonight pacing on an existing different_hours or materialized use_schedule.
            if (exc.pacingCap == null) return refuse({ kind: "not_found" });

            const overlayChange = await dbV2.availabilityChange.findFirst({
              where: {
                venueId,
                kind: "tonight",
                inverse: { path: ["tonightPacingOverlay", "exceptionId"], equals: ruleId },
              },
              orderBy: { at: "desc" },
              select: { inverse: true },
            });
            const overlay = (
              overlayChange?.inverse as
                { tonightPacingOverlay?: TonightPacingOverlayMeta } | null | undefined
            )?.tonightPacingOverlay;
            if (!overlay && exc.source !== "tonight") return refuse({ kind: "not_found" });

            const restored: DateException =
              overlay?.previousKind === "use_schedule" && overlay.previousScheduleId
                ? {
                    id: exc.id,
                    kind: "use_schedule",
                    startsOn: exc.startsOn,
                    endsOn: exc.endsOn,
                    scheduleId: overlay.previousScheduleId,
                    bookingOpensAt: exc.bookingOpensAt ?? null,
                    source: exc.source,
                    holidayKey: exc.holidayKey ?? null,
                    guestMessage: exc.guestMessage ?? null,
                    staffNote: exc.staffNote ?? null,
                    expiresAt: exc.expiresAt ?? null,
                  }
                : {
                    ...exc,
                    pacingCap: overlay?.previousPacingCap ?? null,
                  };

            return {
              next: {
                ...state.stored,
                dateExceptions: state.stored.dateExceptions.map((e) =>
                  e.id === ruleId ? restored : e
                ),
              },
              validate: "touched",
              stranded: "caller",
              kind: "tonight_end",
              summary: "Tonight change ended",
              detail: tonightEndedDetail(),
            };
          }
        );
      }

      return commitSave(
        tx,
        {
          venueId,
          actorId: caller.actorId,
          actorName: caller.actorName ?? null,
          actedVia: caller.actedVia ?? null,
          version: { current: true },
          now,
        },
        async (state) => {
          const rule = state.stored.dateRules.find((r) => r.id === ruleId);
          if (!rule || rule.kind !== "tonight") return refuse({ kind: "not_found" });
          return {
            next: {
              ...state.stored,
              dateRules: state.stored.dateRules.filter((r) => r.id !== ruleId),
            },
            // Ending only removes a rule: nothing it touches can be invalid, and a venue holding
            // some other invalid row must still be able to end Tonight.
            validate: "touched",
            stranded: "caller",
            kind: "tonight_end",
            summary: "Tonight change ended",
            detail: tonightEndedDetail(),
          };
        }
      );
    }
  );
  if (saved.kind !== "saved") return saved;
  return { kind: "ended", result: { version: saved.version, changeId: saved.changeId } };
}
