import { randomUUID } from "node:crypto";
import {
  currentServiceDateV2,
  expandSectionBlocks,
  resolveDayV2,
  stillClosedAfterReopenV2,
  type AvailabilitySnapshotV2,
} from "@mbe/availability";
import type {
  AvailabilityChangeOutcome,
  AvailabilityConfigV2,
  ClosureAction,
  ClosureAlongsideV2,
  ClosureResult,
  ClosureTargetV2,
  CreateClosureV2Body,
  CreateClosuresV2Body,
  ReopenResult,
  StrandedReservation,
} from "@mbe/types";
import { STRANDED_ISSUE_DETAIL_MAX } from "@mbe/types";
import type { Prisma, PrismaClient } from "../generated/prisma/index.js";
import { findStrandedReservationsV2 } from "./availability-config-checks.js";
import { futureBookings, refuseSeriesChanged } from "./availability-config-shared.js";
import {
  commitSaveV2,
  loadConfigStateV2,
  type ConfigStateV2,
  type StoreDbV2,
} from "./availability-config-v2.js";
import { normalizeConfigV2WithBlocks } from "./availability-config-plan-v2.js";
import { civilDateIn } from "./availability-migration.js";
import { inAvailabilityTransaction, Refused, type RefusalIssue } from "./availability-refusal.js";
import { applyTransitions } from "./closure-apply.js";
import { carryOutcomes, type CarriedOutcomes } from "./closure-carry-outcomes.js";
import { checkDecisions, countActions } from "./closure-command-plan.js";
import type {
  ClosureCaller,
  ClosurePostCommit,
  CreateClosureOutcome,
  CreateClosuresOutcome,
  ReopenNotice,
  ReopenOutcome,
} from "./closure-command-types.js";
import { givenBackGuestsV2, type GivenBackGuests } from "./closure-given-back.js";
import {
  impactInTransactionV2,
  moveTargetV2,
  targetDatesOf,
  targetIdOf,
  withClosureV2,
  type ClosureImpactOutcomeV2,
} from "./closure-impact-v2.js";
import { outcomeOwnerWhere, type ClosureOwnerKind } from "./closure-outcome-link.js";
import { carryByDate, rangeAroundBlock, rangeAroundException } from "./closure-reopen-date.js";
import { prisma } from "./database.js";
import { keepEventDeposits } from "./closure-event-deposits.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { loadSectionIndex } from "./section-index.js";

/**
 * V2 closure command (ADR-041 Stage 4, #12838): saves and reopens V2
 * `DateException` and `AvailabilityBlock` records atomically with
 * `ClosureOutcome` rows linked via `dateExceptionId` / `availabilityBlockId`.
 */

type StoreClient = Pick<PrismaClient, "$transaction">;
type DbV2 = StoreDbV2 &
  Pick<
    PrismaClient,
    | "closureOutcome"
    | "deposit"
    | "reservationEvent"
    | "reservationHold"
    | "reservationTimeUpgradeAuthorization"
    | "$executeRaw"
    | "$queryRaw"
  >;

type Refusal = Exclude<CreateClosureOutcome, { kind: "saved" }>;

interface BatchShape {
  count: number;
  ruleIds: string[];
}

interface ClosureMetaV2 {
  ruleId: string;
  ownerKind?: ClosureOwnerKind;
  idempotencyKey: string;
  version: number;
  outcome?: AvailabilityChangeOutcome;
  batch?: BatchShape;
  carried?: CarriedOutcomes;
  givenBack?: GivenBackGuests;
  counts?: Record<ClosureAction, number>;
}

interface SavedV2 {
  result: ClosureResult;
  postCommit: ClosurePostCommit | null;
}

function sameBatch(stored: BatchShape | undefined, now: BatchShape): boolean {
  return (
    stored !== undefined &&
    stored.count === now.count &&
    Array.isArray(stored.ruleIds) &&
    stored.ruleIds.length === now.ruleIds.length &&
    stored.ruleIds.every((id, i) => id === now.ruleIds[i])
  );
}

function strandedIssues(stranded: readonly StrandedReservation[], message: string): RefusalIssue[] {
  const soonestFirst = [...stranded].sort(
    (a, b) => a.startTime.localeCompare(b.startTime) || a.id.localeCompare(b.id)
  );
  return soonestFirst.map((r, i) => ({
    path: `reservations.${r.id}`,
    code: "strands_booking",
    message,
    ...(i < STRANDED_ISSUE_DETAIL_MAX ? { reservation: r } : {}),
  }));
}

function canonicalTarget(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalTarget).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0))
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalTarget(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function sameTargetV2(a: ClosureTargetV2, b: ClosureTargetV2): boolean {
  return canonicalTarget(a) === canonicalTarget(b);
}

function isTonightTarget(target: ClosureTargetV2): boolean {
  return target.kind === "exception"
    ? target.exception.source === "tonight"
    : target.block.source === "tonight";
}

function isHostEmergencyTargetV2(target: ClosureTargetV2, serviceDate: string): boolean {
  return (
    target.kind === "exception" &&
    target.exception.kind === "closed" &&
    target.exception.startsOn === serviceDate &&
    target.exception.endsOn === serviceDate
  );
}

function isEmergencyTonightTargetV2(
  snapshot: AvailabilitySnapshotV2,
  target: ClosureTargetV2,
  activeTableIds: readonly string[]
): boolean {
  const { startsOn } = targetDatesOf(target);
  const afterConfig = withClosureV2(
    {
      ...snapshot.config,
      availabilityBlocks: [...snapshot.config.availabilityBlocks],
    },
    target
  );
  const after: AvailabilitySnapshotV2 = {
    timezone: snapshot.timezone,
    config: {
      ...afterConfig,
      availabilityBlocks: expandSectionBlocks(
        afterConfig.availabilityBlocks,
        snapshot.sectionMembership ?? new Map()
      ),
    },
    sectionMembership: snapshot.sectionMembership,
  };
  const day = resolveDayV2(after, startsOn);
  if (day.services.length === 0) return true;
  const isChannelOpenForService = (s: (typeof day.services)[number]) =>
    s.bookingTypes.some(
      (channel) =>
        day.bookingOpen[channel] &&
        !day.closures.some(
          (b) =>
            b.targetKind === "booking" &&
            b.from <= s.opensAt &&
            b.to >= s.closesAt &&
            (b.bookingTypes ?? []).includes(channel)
        )
    );
  const allClosed = day.services.every(
    (s) =>
      !isChannelOpenForService(s) ||
      day.closures.some(
        (b) =>
          (b.targetKind === "venue" ||
            (b.targetKind === "service" && b.venueServiceId === s.venueServiceId)) &&
          b.from <= s.opensAt &&
          b.to >= s.closesAt
      )
  );
  if (allClosed) return true;
  if (activeTableIds.length > 0) {
    const allTablesBlocked = day.services.every((s) => {
      const blocked = new Set<string>();
      for (const b of day.closures) {
        if (b.targetKind === "tables" && b.from <= s.opensAt && b.to >= s.closesAt) {
          for (const t of b.tableIds ?? []) blocked.add(t);
        }
      }
      return activeTableIds.every((t) => blocked.has(t));
    });
    if (allTablesBlocked) return true;
  }
  return false;
}

export async function mayCloseForV2(
  db: StoreDbV2,
  venueId: string,
  caller: Pick<ClosureCaller, "isManager">,
  target: ClosureTargetV2,
  now: Date
): Promise<boolean | null> {
  const venue = await db.venue.findUnique({
    where: { id: venueId },
    select: { hostEmergencyClose: true },
  });
  if (!venue) return null;
  if (caller.isManager) return true;
  const tonight = isTonightTarget(target);
  if (!tonight && !venue.hostEmergencyClose) return false;
  const state = await loadConfigStateV2(db, venueId, now);
  if (!state) return null;
  const snapshot: AvailabilitySnapshotV2 = {
    timezone: state.timezone,
    config: {
      ...state.effective,
      availabilityBlocks: expandSectionBlocks(
        state.effective.availabilityBlocks,
        state.sectionMembership
      ),
    },
    sectionMembership: state.sectionMembership,
  };
  const serviceDate = currentServiceDateV2(snapshot, now);
  if (!tonight) return isHostEmergencyTargetV2(target, serviceDate);
  if (targetDatesOf(target).startsOn !== serviceDate) return false;
  if (venue.hostEmergencyClose) return true;
  const tables = await db.table.findMany({
    where: { venueId, isActive: true },
    select: { id: true },
  });
  return !isEmergencyTonightTargetV2(
    snapshot,
    target,
    tables.map((t) => t.id)
  );
}

export function mayCloseV2(
  venueId: string,
  isManager: boolean,
  target: ClosureTargetV2,
  now: Date,
  client: StoreClient = prisma
): Promise<boolean | null> {
  return inVenueTransaction(client, venueId, async (tx) =>
    mayCloseForV2(tx as unknown as StoreDbV2, venueId, { isManager }, target, now)
  );
}

async function findReplayV2(
  db: Pick<PrismaClient, "availabilityChange">,
  venueId: string,
  key: string
): Promise<{ id: string; actorId: string; closure: ClosureMetaV2 } | null> {
  const change = await db.availabilityChange.findFirst({
    where: {
      venueId,
      kind: "closure",
      inverse: { path: ["closure", "idempotencyKey"], equals: key },
    },
    select: { id: true, actorId: true, inverse: true },
  });
  const closure = (change?.inverse as { closure?: ClosureMetaV2 } | null | undefined)?.closure;
  return change && closure ? { id: change.id, actorId: change.actorId, closure } : null;
}

function savedOfV2(
  venueId: string,
  closure: Pick<ClosureMetaV2, "ruleId" | "version" | "carried" | "givenBack">,
  changeId: string,
  counts: Record<ClosureAction, number>
): SavedV2 {
  const { ruleId, givenBack } = closure;
  const result: ClosureResult = {
    ruleId,
    version: closure.version,
    changeId,
    outcomes: counts,
    ...(givenBack ? { givenBackNotified: givenBack.outcomeIds.length } : {}),
  };
  const decided = counts.cancel + counts.move + counts.keep_notify + counts.keep_silent;
  if (decided === 0 && !givenBack) return { result, postCommit: null };
  return {
    result,
    postCommit: {
      venueId,
      ruleId,
      carried: closure.carried?.outcomeIds ?? [],
      refunds: counts.cancel > 0,
      givenBack: givenBack ?? null,
    },
  };
}

async function storedSaveV2(
  tx: Pick<PrismaClient, "closureOutcome">,
  venueId: string,
  replay: { id: string; closure: ClosureMetaV2 }
): Promise<SavedV2> {
  const { closure } = replay;
  const rows = closure.counts
    ? []
    : await tx.closureOutcome.findMany({
        where: {
          ...outcomeOwnerWhere(venueId, closure.ruleId),
          id: { notIn: closure.carried?.outcomeIds ?? [] },
        },
        select: { action: true },
      });
  const counts = closure.counts ?? countActions(rows.map((r) => r.action));
  return savedOfV2(venueId, closure, replay.id, counts);
}

interface PlanV2 {
  rows: Prisma.ClosureOutcomeCreateManyInput[];
  counts: Record<ClosureAction, number>;
  notifiedGuests: boolean;
  starts: ReadonlyMap<string, Date>;
}

function planOutcomesV2(
  venueId: string,
  actorId: string,
  state: ConfigStateV2,
  target: ClosureTargetV2,
  alongside: ClosureAlongsideV2 | undefined,
  found: Extract<ClosureImpactOutcomeV2, { kind: "ok" }>,
  actions: ReadonlyMap<string, { action: ClosureAction }>,
  now: Date
): PlanV2 | Refusal {
  const { impact, tablesOf, toSettle } = found;
  const afterConfig = withClosureV2(state.effective, target, alongside);
  const after: AvailabilitySnapshotV2 = {
    timezone: state.timezone,
    config: {
      ...afterConfig,
      availabilityBlocks: expandSectionBlocks(
        afterConfig.availabilityBlocks,
        state.sectionMembership
      ),
    },
    sectionMembership: state.sectionMembership,
  };
  const targetId = targetIdOf(target);
  const fkCols =
    target.kind === "exception"
      ? { dateExceptionId: targetId, availabilityBlockId: null }
      : { dateExceptionId: null, availabilityBlockId: targetId };

  const rows: Prisma.ClosureOutcomeCreateManyInput[] = [];
  const stuck: string[] = [];
  const starts = new Map<string, Date>();
  for (const group of impact.groups) {
    const action = actions.get(group.groupKey)!.action;
    for (const r of group.reservations) {
      const move =
        action === "move"
          ? moveTargetV2(after, group.date, r, tablesOf.get(r.id) ?? [], now)
          : null;
      if (action === "move" && !move) stuck.push(r.id);
      starts.set(r.id, new Date(r.startTime));
      rows.push({
        venueId,
        ...fkCols,
        reservationId: r.id,
        action,
        movedTo: move?.startTime ?? null,
        refund: action === "cancel" && toSettle.has(r.id) ? "pending" : "none",
        refundCents: action === "cancel" && r.deposit ? r.deposit.amountCents : null,
        acknowledgedBy: action === "keep_silent" ? actorId : null,
      });
    }
  }
  if (stuck.length > 0) return { kind: "move_unavailable", reservationIds: stuck };
  const counts = { cancel: 0, move: 0, keep_notify: 0, keep_silent: 0 };
  for (const row of rows) counts[row.action] += 1;
  const notifiedGuests = [...actions.values()].some((d) => d.action !== "keep_silent");
  return { rows, counts, notifiedGuests, starts };
}

function describeTargetV2(target: ClosureTargetV2, counts: Record<ClosureAction, number>): string {
  const { startsOn, endsOn } = targetDatesOf(target);
  const span = endsOn && endsOn !== startsOn ? `${startsOn} to ${endsOn}` : startsOn;
  const kept = counts.keep_notify + counts.keep_silent;
  const what = isTonightTarget(target) ? "Closing early" : "Closure saved for";
  return `${what} ${span}: ${counts.cancel} cancelled, ${counts.move} moved, ${kept} kept`;
}

function closureDetailV2(target: ClosureTargetV2, counts: Record<ClosureAction, number>) {
  const { startsOn, endsOn } = targetDatesOf(target);
  return {
    code: isTonightTarget(target) ? "close_early_saved" : "closure_saved",
    startsOn,
    endsOn,
    cancelled: counts.cancel,
    moved: counts.move,
    kept: counts.keep_notify + counts.keep_silent,
  };
}

type CommitInputV2 = {
  venueId: string;
  caller: ClosureCaller;
  body: CreateClosureV2Body;
  key: string;
  now: Date;
  batch?: BatchShape;
  /** Tonight close_early may atomically remove subsumed Tonight stop_window blocks as a Host. */
  allowSubsumedTonightRemovals?: boolean;
};

async function replayOfV2(tx: DbV2, input: CommitInputV2): Promise<SavedV2 | null> {
  const { venueId, caller, body, key } = input;
  const replay = await findReplayV2(tx, venueId, key);
  if (!replay) return null;
  if (replay.closure.ruleId !== targetIdOf(body.target)) throw new Refused({ kind: "key_reused" });
  if (!caller.isManager && replay.actorId !== caller.actorId) {
    throw new Refused({ kind: "forbidden" });
  }
  return storedSaveV2(tx, venueId, replay);
}

async function refuseBadAlongsideV2(
  tx: DbV2,
  input: CommitInputV2,
  state: ConfigStateV2
): Promise<void> {
  const { body, caller, venueId, now } = input;
  const { alongside } = body;
  if (!alongside) return;
  const hasAny =
    alongside.upsertExceptions.length > 0 ||
    alongside.removeExceptions.length > 0 ||
    alongside.upsertBlocks.length > 0 ||
    alongside.removeBlocks.length > 0;
  if (!hasAny) return;

  if (!caller.isManager && !input.allowSubsumedTonightRemovals) {
    throw new Refused({ kind: "forbidden" });
  }
  if (alongside.replaces) {
    const repId = targetIdOf(alongside.replaces);
    const storedMatch: ClosureTargetV2 | undefined =
      alongside.replaces.kind === "exception"
        ? (() => {
            const e = state.stored.dateExceptions.find((x) => x.id === repId);
            return e ? { kind: "exception", exception: e } : undefined;
          })()
        : (() => {
            const b = state.stored.availabilityBlocks.find((x) => x.id === repId);
            return b ? { kind: "block", block: b } : undefined;
          })();
    if (storedMatch && !sameTargetV2(alongside.replaces, storedMatch)) {
      throw new Refused(await refuseSeriesChanged(tx, venueId, body.expectedVersion));
    }
  }
  const sections = await loadSectionIndex(tx, venueId);
  const today = civilDateIn(now, state.timezone);
  // The closure itself may keep a booking the removed row served (its hours, edited). One it does
  // not keep is asked about in Step 2 when its date is the closure's, and refused when it is not.
  const asked = targetDatesOf(body.target);
  const stranded = findStrandedReservationsV2(
    {
      timezone: state.timezone,
      config: normalizeConfigV2WithBlocks(state.effective, sections),
      sectionMembership: sections.membership,
    },
    {
      timezone: state.timezone,
      config: normalizeConfigV2WithBlocks(
        withClosureV2(state.effective, body.target, alongside),
        sections
      ),
      sectionMembership: sections.membership,
    },
    (await futureBookings(tx, venueId, today, now)).filter((booking) => {
      const date = booking.date?.toISOString().slice(0, 10);
      return (
        date === undefined || date < asked.startsOn || (asked.endsOn != null && date > asked.endsOn)
      );
    })
  );
  if (stranded.length > 0) {
    throw new Refused({
      kind: "invalid",
      issues: strandedIssues(
        stranded,
        "This change would leave a booking without service. Keep its date, or move or cancel the booking, then save again."
      ),
    });
  }
}

async function commitV2(tx: DbV2, input: CommitInputV2): Promise<SavedV2> {
  const { venueId, caller, body, now } = input;
  const { target } = body;
  const targetId = targetIdOf(target);

  const replayed = await replayOfV2(tx, input);
  if (replayed) return replayed;

  const allowed = await mayCloseForV2(tx, venueId, caller, target, now);
  if (allowed === null) throw new Refused({ kind: "not_found" });
  if (!allowed) throw new Refused({ kind: "forbidden" });

  const existingOutcomes = await tx.closureOutcome.count({
    where: outcomeOwnerWhere(venueId, targetId),
  });
  if (existingOutcomes > 0) throw new Refused({ kind: "closure_exists" });

  let audited: { meta: ClosureMetaV2; notifiedGuests: boolean } | undefined;
  let counts: PlanV2["counts"] | undefined;
  let sectionsCache: Awaited<ReturnType<typeof loadSectionIndex>> | undefined;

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
      const existsInStore =
        target.kind === "exception"
          ? state.stored.dateExceptions.some((e) => e.id === targetId)
          : state.stored.availabilityBlocks.some((b) => b.id === targetId);
      if (existsInStore) throw new Refused({ kind: "closure_exists" });

      await refuseBadAlongsideV2(tx, input, state);
      const found = await impactInTransactionV2(tx, venueId, state, target, now, body.alongside);
      if (found.kind !== "ok") throw new Refused(found);
      const checked = checkDecisions(found.impact, body.decisions);
      if (checked.kind === "decision-required") {
        throw new Refused({ kind: "decision_required", groupKeys: checked.groupKeys });
      }
      if (checked.kind === "invalid-decision") {
        throw new Refused({ kind: "invalid_decision", groupKeys: checked.groupKeys });
      }
      const plan = planOutcomesV2(
        venueId,
        caller.actorId,
        state,
        target,
        body.alongside,
        found,
        checked.actions,
        now
      );
      if ("kind" in plan) throw new Refused(plan);
      counts = plan.counts;
      sectionsCache = await loadSectionIndex(tx, venueId);
      const next: AvailabilityConfigV2 = withClosureV2(state.effective, target, body.alongside);
      const dates = targetDatesOf(target);

      return {
        next,
        validate: "touched",
        stranded: "caller",
        kind: "closure",
        summary: describeTargetV2(target, plan.counts),
        detail: closureDetailV2(target, plan.counts),
        prepare: async () => {
          const deciding = plan.rows.map((r) => r.reservationId);
          const replacedExcId = body.alongside?.removeExceptions[0];
          const replacedBlkId = body.alongside?.removeBlocks[0];
          const replacedId = replacedExcId ?? replacedBlkId;
          const fromKind: ClosureOwnerKind | undefined = replacedExcId
            ? "exception"
            : replacedBlkId
              ? "block"
              : undefined;
          const toKind: ClosureOwnerKind = target.kind;

          const replacedTarget: ClosureTargetV2 | undefined = replacedExcId
            ? (() => {
                const e = state.stored.dateExceptions.find((x) => x.id === replacedExcId);
                return e ? { kind: "exception", exception: e } : undefined;
              })()
            : replacedBlkId
              ? (() => {
                  const b = state.stored.availabilityBlocks.find((x) => x.id === replacedBlkId);
                  return b ? { kind: "block", block: b } : undefined;
                })()
              : undefined;

          const today = civilDateIn(now, state.timezone);
          const givenBack =
            body.tellGivenBackGuests && replacedTarget
              ? await givenBackGuestsV2(tx, {
                  venueId,
                  stored: state.stored,
                  replaced: replacedTarget,
                  next: target,
                  today,
                  now,
                  timezone: state.timezone,
                  sectionMembership: sectionsCache?.membership ?? state.sectionMembership,
                })
              : null;

          const carried =
            replacedId && fromKind
              ? replacedTarget &&
                (replacedTarget.kind === "exception" ||
                  replacedTarget.block.repeatWeekdays.length === 0)
                ? await carryByDate(
                    tx,
                    venueId,
                    replacedId,
                    [{ id: targetId, startsOn: dates.startsOn, endsOn: dates.endsOn }],
                    deciding,
                    { fromKind, toKind },
                    givenBack?.outcomeIds
                  )
                : await carryOutcomes(
                    tx,
                    venueId,
                    replacedId,
                    targetId,
                    deciding,
                    {
                      fromKind,
                      toKind,
                    },
                    givenBack?.outcomeIds
                  )
              : null;

          const meta: ClosureMetaV2 = {
            ruleId: targetId,
            ownerKind: target.kind,
            idempotencyKey: input.key,
            version: committedVersion,
            outcome: {
              cancelled: plan.counts.cancel,
              moved: plan.counts.move,
              kept: plan.counts.keep_notify + plan.counts.keep_silent,
              closeEarly: isTonightTarget(target),
              startsOn: dates.startsOn,
              endsOn: dates.endsOn,
            },
            ...(input.batch ? { batch: input.batch } : {}),
            ...(carried ? { carried } : {}),
            ...(givenBack ? { givenBack } : {}),
            counts: plan.counts,
          };
          audited = { meta, notifiedGuests: plan.notifiedGuests || givenBack !== null };
          return {
            inverseMeta: { closure: meta },
            notifiedGuests: audited.notifiedGuests,
          };
        },
        afterChange: async () => {
          if (plan.rows.length > 0) {
            await tx.closureOutcome.createMany({
              data: await keepEventDeposits(tx, venueId, plan.rows),
            });
          }
          const afterSnapshot: AvailabilitySnapshotV2 = {
            timezone: state.timezone,
            config: normalizeConfigV2WithBlocks(next, sectionsCache),
            sectionMembership: sectionsCache?.membership ?? state.sectionMembership,
          };
          const applied = await applyTransitions(
            tx,
            venueId,
            caller.actorId,
            afterSnapshot,
            plan.rows.map((r) => ({
              reservationId: r.reservationId,
              action: r.action,
              movedTo: r.movedTo as Date | null,
              expectedStartTime: plan.starts.get(r.reservationId) as Date,
            })),
            caller.actedVia,
            now
          );
          if (applied.kind === "move_conflict") {
            throw new Refused({ kind: "move_unavailable", reservationIds: applied.reservationIds });
          }
          if (applied.kind === "cannot_cancel") {
            throw new Refused({
              kind: "invalid",
              issues: [
                {
                  path: `reservations.${applied.reservationId}`,
                  code: "cannot_cancel",
                  message: applied.detail,
                },
              ],
            });
          }
        },
      };
    }
  );
  return savedOfV2(venueId, audited!.meta, saved.changeId, counts!);
}

export async function createClosureV2(
  input: {
    venueId: string;
    caller: ClosureCaller;
    body: CreateClosureV2Body;
    idempotencyKey: string;
    now: Date;
    allowSubsumedTonightRemovals?: boolean;
  },
  client: StoreClient = prisma
): Promise<CreateClosureOutcome> {
  const { venueId, caller, body, idempotencyKey: key, now, allowSubsumedTonightRemovals } = input;
  try {
    const saved = await inVenueTransaction(client, venueId, async (tx) =>
      commitV2(tx as unknown as DbV2, {
        venueId,
        caller,
        body,
        key,
        now,
        ...(allowSubsumedTonightRemovals ? { allowSubsumedTonightRemovals } : {}),
      })
    );
    return { kind: "saved", ...saved };
  } catch (error) {
    if (error instanceof Refused) return error.outcome as CreateClosureOutcome;
    throw error;
  }
}

export async function createClosuresV2(
  input: {
    venueId: string;
    caller: ClosureCaller;
    body: CreateClosuresV2Body;
    idempotencyKey: string;
    now: Date;
  },
  client: StoreClient = prisma
): Promise<CreateClosuresOutcome> {
  const { venueId, caller, body, idempotencyKey: key, now } = input;
  if (!caller.isManager) return { kind: "forbidden" };
  try {
    const saved = await inVenueTransaction(client, venueId, async (tx) => {
      const db = tx as unknown as DbV2;
      const items: SavedV2[] = [];
      const batch: BatchShape = {
        count: body.items.length,
        ruleIds: body.items.map((i) => targetIdOf(i.target)),
      };
      const first = await findReplayV2(db, venueId, `${key}#0`);
      if (first && !sameBatch(first.closure.batch, batch)) {
        throw new Refused({ kind: "key_reused" });
      }
      let expectedVersion = body.expectedVersion;
      for (const [i, item] of body.items.entries()) {
        const committed = await commitV2(db, {
          venueId,
          caller,
          body: { expectedVersion, target: item.target, decisions: item.decisions },
          key: `${key}#${i}`,
          now,
          batch,
        });
        items.push(committed);
        expectedVersion = committed.result.version;
      }
      return items;
    });
    const results = saved.map((s) => s.result);
    return {
      kind: "saved",
      result: { version: results.at(-1)!.version, results },
      postCommit: saved.flatMap((s) => (s.postCommit ? [s.postCommit] : [])),
    };
  } catch (error) {
    if (error instanceof Refused) return error.outcome as CreateClosuresOutcome;
    throw error;
  }
}

// ── Reopen V2 ────────────────────────────────────────────────────────────────

async function requireAuthorV2(
  db: Pick<PrismaClient, "availabilityChange">,
  venueId: string,
  ruleId: string,
  actorId: string
): Promise<void> {
  const saved = await db.availabilityChange.findFirst({
    where: { venueId, kind: "closure", inverse: { path: ["closure", "ruleId"], equals: ruleId } },
    orderBy: { at: "desc" },
    select: { actorId: true },
  });
  if (saved?.actorId !== actorId) throw new Refused({ kind: "forbidden" });
}

function upcomingCancelledV2(
  db: DbV2,
  venueId: string,
  ruleId: string,
  now: Date
): Promise<number> {
  return db.closureOutcome.count({
    where: {
      ...outcomeOwnerWhere(venueId, ruleId),
      action: "cancel",
      reservation: { startTime: { gt: now } },
    },
  });
}

const rebuildJoinRows = (blocks: readonly AvailabilityConfigV2["availabilityBlocks"][number][]) =>
  blocks.flatMap((b) =>
    b.targetKind === "table" && !b.deletedAt
      ? b.tableIds.map((tableId) => ({ blockId: b.id, tableId }))
      : []
  );

const refuseReopenV2 = (code: string, path: string, message: string) =>
  new Refused({ kind: "invalid", issues: [{ path, code, message }] });

export async function reopenClosureV2(
  input: {
    venueId: string;
    ruleId: string;
    caller: ClosureCaller;
    tellCancelledGuests: boolean;
    now: Date;
    seen?: ClosureTargetV2;
    date?: string;
  },
  client: StoreClient = prisma
): Promise<ReopenOutcome> {
  const { venueId, ruleId, caller, now } = input;
  return inAvailabilityTransaction<ReopenOutcome>(client, venueId, async (tx) => {
    const db = tx as unknown as DbV2;
    let after:
      | { notice: ReopenNotice | null; notified: number; stillClosed: ReopenResult["stillClosed"] }
      | undefined;

    const saved = await commitSaveV2(
      db,
      {
        venueId,
        actorId: caller.actorId,
        actorName: caller.actorName ?? null,
        actedVia: caller.actedVia ?? null,
        version: { current: true },
        now,
      },
      async (state, { committedVersion }) => {
        const exc = state.stored.dateExceptions.find((e) => e.id === ruleId);
        const blk = exc ? undefined : state.stored.availabilityBlocks.find((b) => b.id === ruleId);
        if (!exc && !blk) throw new Refused({ kind: "not_found" });
        const target: ClosureTargetV2 = exc
          ? { kind: "exception", exception: exc }
          : { kind: "block", block: blk! };
        if (isTonightTarget(target)) throw new Refused({ kind: "not_found" });

        const allowed = await mayCloseForV2(db, venueId, caller, target, now);
        if (allowed === null) throw new Refused({ kind: "not_found" });
        if (!allowed) throw new Refused({ kind: "forbidden" });
        if (!caller.isManager) await requireAuthorV2(db, venueId, ruleId, caller.actorId);

        if (input.seen && !sameTargetV2(input.seen, target)) {
          throw new Refused(await refuseSeriesChanged(db, venueId, committedVersion - 1));
        }

        let next: AvailabilityConfigV2;
        let carryParts: Array<{ id: string; startsOn: string; endsOn: string | null }> = [];
        const ownerKind: ClosureOwnerKind = target.kind;

        if (input.date) {
          if (!caller.isManager) throw new Refused({ kind: "forbidden" });
          if (!input.seen) {
            throw refuseReopenV2(
              "seen_required",
              "seen",
              "Reopening one date needs the closure as you saw it."
            );
          }
          if (target.kind === "exception") {
            const split = rangeAroundException(target.exception, input.date, randomUUID);
            if (split.kind === "invalid")
              throw refuseReopenV2("invalid_date", "date", split.message);
            carryParts = split.parts.map((p) => ({
              id: p.id,
              startsOn: p.startsOn,
              endsOn: p.endsOn ?? null,
            }));
            next = {
              ...state.stored,
              dateExceptions: [
                ...state.stored.dateExceptions.filter((e) => e.id !== ruleId),
                ...split.parts,
              ],
            };
          } else {
            const split = rangeAroundBlock(target.block, input.date, randomUUID);
            if (split.kind === "invalid")
              throw refuseReopenV2("invalid_date", "date", split.message);
            carryParts = split.parts.map((p) => ({
              id: p.id,
              startsOn: p.startsOn,
              endsOn: p.endsOn ?? null,
            }));
            const availabilityBlocks = [
              ...state.stored.availabilityBlocks.filter((b) => b.id !== ruleId),
              ...split.parts,
            ];
            next = {
              ...state.stored,
              availabilityBlocks,
              availabilityBlockTables: rebuildJoinRows(availabilityBlocks),
            };
          }
        } else if (target.kind === "exception") {
          next = {
            ...state.stored,
            dateExceptions: state.stored.dateExceptions.filter((e) => e.id !== ruleId),
          };
        } else {
          const availabilityBlocks = state.stored.availabilityBlocks.filter((b) => b.id !== ruleId);
          next = {
            ...state.stored,
            availabilityBlocks,
            availabilityBlockTables: rebuildJoinRows(availabilityBlocks),
          };
        }

        const today = civilDateIn(now, state.timezone);
        const reopenedTarget: ClosureTargetV2 = input.date
          ? target.kind === "exception"
            ? {
                kind: "exception",
                exception: {
                  ...target.exception,
                  startsOn: input.date,
                  endsOn: input.date,
                } as typeof target.exception,
              }
            : {
                kind: "block",
                block: { ...target.block, startsOn: input.date, endsOn: input.date },
              }
          : target;
        const sections = await loadSectionIndex(db, venueId);
        const stillClosed = stillClosedAfterReopenV2(
          state.stored,
          reopenedTarget,
          today,
          sections.membership
        );
        const stranded = findStrandedReservationsV2(
          {
            timezone: state.timezone,
            config: normalizeConfigV2WithBlocks(state.effective, sections),
            sectionMembership: sections.membership,
          },
          {
            timezone: state.timezone,
            config: normalizeConfigV2WithBlocks(next, sections),
            sectionMembership: sections.membership,
          },
          await futureBookings(db, venueId, today, now)
        );
        if (stranded.length > 0) {
          throw new Refused({
            kind: "invalid",
            issues: strandedIssues(
              stranded,
              "Removing this would leave this booking without service."
            ),
          });
        }

        const dates = targetDatesOf(reopenedTarget);
        return {
          next,
          validate: "touched",
          stranded: "caller",
          kind: "reopen",
          summary: `Closure reopened (${dates.startsOn})`,
          detail: {
            code: "closure_reopened",
            startsOn: dates.startsOn,
            endsOn: dates.endsOn,
          },
          prepare: async () => {
            const carried =
              carryParts.length > 0
                ? await carryByDate(db, venueId, ruleId, carryParts, [], {
                    fromKind: ownerKind,
                    toKind: ownerKind,
                  })
                : null;
            const notice: ReopenNotice | null =
              input.tellCancelledGuests && !stillClosed.everyDate
                ? { venueId, ruleId, ...(input.date ? { date: input.date } : {}) }
                : null;
            const notified = notice ? await upcomingCancelledV2(db, venueId, ruleId, now) : 0;
            after = { notice, notified, stillClosed };
            return {
              ...(carried ? { inverseMeta: { closure: { carried } } } : {}),
              notifiedGuests: notified > 0,
              ...(input.date ? { range: { from: input.date, to: input.date } } : {}),
            };
          },
        };
      }
    );
    const { notice, notified, stillClosed } = after!;
    return {
      kind: "reopened" as const,
      result: { version: saved.version, changeId: saved.changeId, notified, stillClosed },
      notice,
    };
  });
}

export { type DbV2 };
