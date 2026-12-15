import { createHash } from "node:crypto";
import {
  MINUTES_PER_DAY,
  currentServiceDate,
  resolveDay,
  serviceDayInstant,
  addDays,
} from "@mbe/availability";
import type {
  AvailabilityConfig,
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
import { tonightDetail, tonightEndedDetail } from "./availability-change-detail.js";
import {
  createClosure,
  mayCloseFor,
  TONIGHT_RULE_KINDS,
  type ClosureCaller,
  type ClosurePostCommit,
  type CreateClosureOutcome,
} from "./closure-command.js";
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
        payload: { version: 1, stop: { from: 0, to: REST_OF_TONIGHT } },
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
  | { kind: "delegate"; rule: Extract<DateRule, { kind: "tonight" }> };

/**
 * Applies one Tonight change for the venue's current service day. Open to any
 * venue member (Host or Manager); a close-early's Manager/Host limits are the
 * closure command's.
 */
export async function setTonight(
  input: { venueId: string; caller: ClosureCaller; body: SetTonightBody; now: Date },
  client: StoreClient = prisma,
  deps: TonightDeps = { createClosure }
): Promise<SetTonightOutcome> {
  const { venueId, caller, body, now } = input;
  const prepared = await inAvailabilityTransaction<Prepared, SetTonightRefusal>(
    client,
    venueId,
    async (tx) => {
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
  if (prepared.kind !== "saved" && prepared.kind !== "delegate") return prepared;
  if (prepared.kind === "saved") return { ...prepared, postCommit: null };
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
    (tx) =>
      commitSave(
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
      )
  );
  if (saved.kind !== "saved") return saved;
  return { kind: "ended", result: { version: saved.version, changeId: saved.changeId } };
}
