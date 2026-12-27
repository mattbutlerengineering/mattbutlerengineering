import { createHash } from "node:crypto";
import {
  MINUTES_PER_DAY,
  addDays,
  currentServiceDateV2,
  expandSectionBlocks,
  resolveDayV2,
  serviceDayInstant,
  weekdayIndexOf,
} from "@mbe/availability";
import type {
  AvailabilityBlock,
  AvailabilityConfigV2,
  DateException,
  ReopenResult,
  SetTonightBody,
  TonightChange,
  TonightResult,
} from "@mbe/types";
import type { SavedChange, StoreClient } from "./availability-config-shared.js";
import {
  commitSaveV2,
  loadConfigStateV2,
  type ConfigStateV2,
  type StoreDbV2,
} from "./availability-config-v2.js";
import { tonightDetail, tonightEndedDetail } from "./availability-change-detail.js";
import type {
  ClosureCaller,
  ClosurePostCommit,
  CreateClosureOutcome,
} from "./closure-command-types.js";
import { createClosureV2, mayCloseForV2 } from "./closure-command-v2.js";
import { inAvailabilityTransaction, refuse, Refused } from "./availability-refusal.js";
import { prisma } from "./database.js";

/**
 * The Tonight API (ADR-041). A Tonight change is a `source: "tonight"` block
 * (or pacing overlay on a `DateException`) for the current service day with a
 * server-computed `expiresAt`. The engine reads it only on its own `startsOn`.
 */

const REST_OF_TONIGHT = 2 * MINUTES_PER_DAY;
const ZERO_OUTCOMES = { cancel: 0, move: 0, keep_notify: 0, keep_silent: 0 };

export type SetTonightOutcome =
  | { kind: "saved"; result: TonightResult; postCommit: ClosurePostCommit | null }
  | SetTonightRefusal;

type SetTonightRefusal = Exclude<CreateClosureOutcome, { kind: "saved" }>;

interface TonightDeps {
  createClosureV2?: typeof createClosureV2;
}

interface TonightMeta {
  ruleId: string;
  version: number;
}

interface TonightPacingOverlayMeta {
  exceptionId: string;
  previousPacingCap: number | null;
  previousKind: "different_hours" | "use_schedule";
  previousScheduleId?: string;
  /** The cap this change set. Absent on rows written before it was recorded. */
  appliedPacingCap?: number;
}

/** The newest Tonight pacing change laid over a date exception, leaving out undone ones. */
async function latestPacingOverlay(
  tx: StoreDbV2,
  venueId: string,
  exceptionId: string
): Promise<TonightPacingOverlayMeta | undefined> {
  const change = await tx.availabilityChange.findFirst({
    where: {
      venueId,
      kind: "tonight",
      inverse: { path: ["tonightPacingOverlay", "exceptionId"], equals: exceptionId },
      revertedById: null,
    },
    orderBy: { at: "desc" },
    select: { inverse: true },
  });
  return (change?.inverse as { tonightPacingOverlay?: TonightPacingOverlayMeta } | null | undefined)
    ?.tonightPacingOverlay;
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
        effectiveRuleId = sameDayExc.id;
        // A second change the same night keeps what the first one replaced. The cap still
        // being the one Tonight set means that change was neither ended nor edited over.
        const earlier = await latestPacingOverlay(tx, venueId, sameDayExc.id);
        const stillInForce =
          earlier?.appliedPacingCap != null && earlier.appliedPacingCap === sameDayExc.pacingCap;
        overlayMeta = stillInForce
          ? { ...earlier, appliedPacingCap: covers }
          : {
              exceptionId: sameDayExc.id,
              previousPacingCap: sameDayExc.pacingCap ?? null,
              previousKind: "different_hours",
              appliedPacingCap: covers,
            };
        nextException = {
          ...sameDayExc,
          pacingCap: covers,
        };
      } else {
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
          appliedPacingCap: covers,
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

const GATED_CHANGES: ReadonlySet<TonightChange["type"]> = new Set([
  "stop_window",
  "block_tables",
  "pause_online",
]);

type Prepared =
  | { kind: "saved"; result: TonightResult }
  | { kind: "delegate_v2"; block: AvailabilityBlock; subsumedBlockIds: string[] };

export async function setTonight(
  input: { venueId: string; caller: ClosureCaller; body: SetTonightBody; now: Date },
  client: StoreClient = prisma,
  deps: TonightDeps = { createClosureV2 }
): Promise<SetTonightOutcome> {
  const { venueId, caller, body, now } = input;
  const prepared = await inAvailabilityTransaction<Prepared, SetTonightRefusal>(
    client,
    venueId,
    async (tx) => {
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
          (existing.source !== "tonight" || blockFingerprint(existing) !== blockFingerprint(block))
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
  );
  if (prepared.kind !== "saved" && prepared.kind !== "delegate_v2") {
    return prepared;
  }
  if (prepared.kind === "saved") return { ...prepared, postCommit: null };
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

export type EndTonightOutcome = { kind: "ended"; result: ReopenResult } | { kind: "not_found" };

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

          if (exc.pacingCap == null) return refuse({ kind: "not_found" });

          const overlay = await latestPacingOverlay(dbV2, venueId, ruleId);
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
  );
  if (saved.kind !== "saved") return saved;
  return { kind: "ended", result: { version: saved.version, changeId: saved.changeId } };
}
