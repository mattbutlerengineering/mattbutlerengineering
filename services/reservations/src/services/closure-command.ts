import { randomUUID } from "node:crypto";
import {
  currentServiceDate,
  stillClosedAfterReopen,
  type AvailabilitySnapshot,
} from "@mbe/availability";
import type {
  AvailabilityChangeOutcome,
  AvailabilityConfig,
  ClosureAlongside,
  ClosureAction,
  ClosureImpact,
  ClosureResult,
  ClosuresResult,
  CreateClosureBody,
  CreateClosuresBody,
  DateRule,
  ReopenResult,
  ReopenSeen,
  StrandedReservation,
} from "@mbe/types";
import { STRANDED_ISSUE_DETAIL_MAX } from "@mbe/types";
import type { Prisma, PrismaClient } from "../generated/prisma/index.js";
import { carryOutcomes, type CarriedOutcomes } from "./closure-carry-outcomes.js";
import { givenBackGuests, type GivenBackGuests } from "./closure-given-back.js";
import { carryByDate, rangeAround } from "./closure-reopen-date.js";
import { findStrandedReservations } from "./availability-config-checks.js";
import {
  futureBookings,
  loadConfigState,
  refuseSeriesChanged,
  type ConfigState,
  type StoreDb,
} from "./availability-config.js";
import { commitSave } from "./availability-commit.js";
import { closureDetail, reopenedDetail } from "./availability-change-detail.js";
import { civilDateIn } from "./availability-migration.js";
import { applyTransitions } from "./closure-apply.js";
import type { ActedVia } from "./reservation-events.js";
import {
  checkDecisions,
  countActions,
  isHostEmergencyClose,
  isEmergencyTonightClose,
  moveTarget,
} from "./closure-command-plan.js";
import {
  checkAlongside,
  isPlainClosure,
  ruleChangedSinceSeen,
  seriesChangedSinceRead,
} from "./closure-alongside.js";
import { withAlongside, withClosure } from "./closure-impact.js";
import { impactInTransaction } from "./closure-impact-store.js";
import {
  inAvailabilityTransaction,
  Refused,
  type AvailabilityRefusal,
  type RefusalIssue,
} from "./availability-refusal.js";
import { prisma } from "./database.js";
import { inVenueTransaction } from "./in-venue-transaction.js";
import { isV2ReadEnabled } from "./availability-snapshot-shared.js";
import { hasV2WriteDelegates, loadConfigStateV2 } from "./availability-config-v2.js";
import { v1AlongsideToV2, v1RuleToClosureTargetV2, v1SeenToTargetV2 } from "./closure-impact-v2.js";
import { commitV2, createClosuresV2, reopenClosureV2 } from "./closure-command-v2.js";

/**
 * The closure command (docs/features/venue-availability/architecture.md
 * § Closure command). One transaction compare-and-sets the venue's
 * `availabilityVersion`, writes the date rule (through the same row writer as a
 * config save, with the legacy `operatingHours` projection), one
 * `ClosureOutcome` per affected reservation, the cancels and moves
 * (`closure-apply.ts`, with their reservation events) and the audit row.
 *
 * Not in this file, by design (#7523, #7524): sending the guest notices and
 * enqueueing the refund jobs. These functions decide that work and return it
 * (`ClosurePostCommit`, `ReopenNotice`); the verbs in `closure-verbs.ts` run it
 * after the commit, and are what callers use (#11329). A cancelled booking's
 * deposit stays `held` and its outcome `refund: pending` for the CLOSURE_REFUND
 * job; no Stripe call is made here.
 */

type StoreClient = Pick<PrismaClient, "$transaction">;
type Db = StoreDb &
  Pick<PrismaClient, "closureOutcome" | "reservationEvent" | "reservationHold" | "$executeRaw">;

/** Rule kinds `POST /closures` saves (and `DELETE` reopens); Tonight has its own endpoints. */
const CLOSURE_RULE_KINDS: ReadonlySet<string> = new Set(["closure", "special_hours"]);

/** The one kind the Tonight API sends through the closure path: a close-early. */
export const TONIGHT_RULE_KINDS: ReadonlySet<string> = new Set(["tonight"]);

export interface ClosureCaller {
  /** Owner, manager or platform admin. Anyone else is a Host. */
  isManager: boolean;
  actorId: string;
  /** Display name snapshotted on the audit row; absent or `null` when the token has none. */
  actorName?: string | null;
  /** `"agent"` when the agent made the call with the staff member's token (#12050). */
  actedVia?: ActedVia | null;
}

/**
 * One `strands_booking` issue per stranded booking, so the issue count is the true count. Only the
 * first `STRANDED_ISSUE_DETAIL_MAX` carry the booking. `message` never names the guest: the agent
 * hands it to a model.
 */
function strandedIssues(stranded: readonly StrandedReservation[], message: string): RefusalIssue[] {
  // The database returns bookings in no order; the soonest are the ones to name, the same ones on a retry.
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

/**
 * The work a saved closure owes once its transaction commits (`closure-effects.ts` runs it): SSE
 * and reminder re-timing for its cancels and moves, refund jobs, guest notices. Decided here, from
 * what the save stores on its audit row, so a fresh save, its replay and a retried post-commit
 * step do the same work. Internal to this service: never part of an HTTP answer.
 */
export interface ClosurePostCommit {
  venueId: string;
  ruleId: string;
  /** Outcomes carried in from the series this save replaced: that save told and refunded them. */
  carried: string[];
  /** The save cancelled a booking, so its deposits may be owed back. */
  refunds: boolean;
  /** Guests an edit gave their date back to and chose to tell (#8413), on the removed closure. */
  givenBack: GivenBackGuests | null;
}

/** The reopen notice a reopen owes once it commits (#7523), to the guests the closure cancelled. */
export interface ReopenNotice {
  venueId: string;
  ruleId: string;
  /** A one-date reopen: only the guests on this date. */
  date?: string;
}

/** A saved closure's answer and the work it owes after commit; `null` when it owes none. */
interface Saved {
  result: ClosureResult;
  postCommit: ClosurePostCommit | null;
}

export type CreateClosureOutcome =
  | ({ kind: "saved" } & Saved)
  | Extract<
      AvailabilityRefusal,
      {
        kind:
          | "not_found"
          | "forbidden"
          | "too_long"
          | "version_conflict"
          | "key_reused"
          | "closure_exists"
          | "invalid"
          | "decision_required"
          | "invalid_decision"
          | "move_unavailable";
      }
    >;

type Refusal = Exclude<CreateClosureOutcome, { kind: "saved" }>;

/** What the audit row's `inverse` carries beyond the undo data: the replay key. */
interface ClosureMeta {
  ruleId: string;
  idempotencyKey: string;
  version: number;
  /** Counts for the History drawer, which words the entry itself. Absent on older rows. */
  outcome?: AvailabilityChangeOutcome;
  /** Set on every item of a batch save: what the whole batch was, so a reused key can be told apart. */
  batch?: BatchShape;
  /** A series edit's old rule outcomes that moved onto this rule, for Undo to return. */
  carried?: CarriedOutcomes;
  /**
   * An edit that gave dates back and told the guests the closure cancelled on them that the date is
   * open again (#8413): the outcomes on the removed closure the reopen notice was requested for.
   * Absent when none were told, so Undo is offered only when no guest was.
   */
  givenBack?: GivenBackGuests;
  /** What the save decided, per action: `outcome` merges the two keeps. Absent on older rows. */
  counts?: Record<ClosureAction, number>;
}

/** A batch's identity under its Idempotency-Key: how many items, and which rules, in order. */
interface BatchShape {
  count: number;
  ruleIds: string[];
}

/** Field-wise, so the order jsonb stores object keys in cannot make a replay look different. */
function sameBatch(stored: BatchShape | undefined, now: BatchShape): boolean {
  return (
    stored !== undefined &&
    stored.count === now.count &&
    Array.isArray(stored.ruleIds) &&
    stored.ruleIds.length === now.ruleIds.length &&
    stored.ruleIds.every((id, i) => id === now.ruleIds[i])
  );
}

/**
 * A Host may only make the emergency whole-venue close for the current
 * service day (ADR-029), and only with the grant.
 */
export async function mayCloseFor(
  db: StoreDb,
  venueId: string,
  caller: Pick<ClosureCaller, "isManager">,
  rule: DateRule,
  now: Date
): Promise<boolean | null> {
  const venue = await db.venue.findUnique({
    where: { id: venueId },
    select: { hostEmergencyClose: true },
  });
  if (!venue) return null;
  if (caller.isManager) return true;
  // Tonight changes are a Host's own job, so only the emergency close needs the grant.
  if (rule.kind !== "tonight" && !venue.hostEmergencyClose) return false;
  const state = await loadConfigState(db, venueId, now);
  if (!state) return null;
  const snapshot = { timezone: state.timezone, config: state.effective };
  const serviceDate = currentServiceDate(snapshot, now);
  if (rule.kind !== "tonight") return isHostEmergencyClose(rule, serviceDate);
  if (rule.startsOn !== serviceDate) return false;
  // A Tonight change that leaves nothing bookable on its targets is the emergency close in effect.
  if (venue.hostEmergencyClose) return true;
  // Only active tables seat guests, so an inactive one cannot keep the night open.
  const tables = await db.table.findMany({
    where: { venueId, isActive: true },
    select: { id: true },
  });
  return !isEmergencyTonightClose(
    snapshot,
    rule,
    now,
    tables.map((t) => t.id)
  );
}

/** Read-only form of the same limits, for the impact preview: `null` for an unknown venue. */
export function mayClose(
  venueId: string,
  isManager: boolean,
  rule: DateRule,
  now: Date,
  client: StoreClient = prisma
): Promise<boolean | null> {
  return inVenueTransaction(client, venueId, async (tx) => {
    return mayCloseFor(tx, venueId, { isManager }, rule, now);
  });
}

async function findReplay(
  db: Pick<PrismaClient, "availabilityChange">,
  venueId: string,
  key: string
): Promise<{ id: string; actorId: string; closure: ClosureMeta } | null> {
  const change = await db.availabilityChange.findFirst({
    where: {
      venueId,
      kind: "closure",
      inverse: { path: ["closure", "idempotencyKey"], equals: key },
    },
    select: { id: true, actorId: true, inverse: true },
  });
  const closure = (change?.inverse as { closure?: ClosureMeta } | null | undefined)?.closure;
  return change && closure ? { id: change.id, actorId: change.actorId, closure } : null;
}

/**
 * A saved closure's answer and its post-commit work, from what its audit row stores. A fresh save
 * and its replay both build them here, so they answer and owe the same.
 */
function savedOf(
  venueId: string,
  closure: Pick<ClosureMeta, "ruleId" | "version" | "carried" | "givenBack">,
  changeId: string,
  counts: Record<ClosureAction, number>
): Saved {
  const { ruleId, givenBack } = closure;
  const result: ClosureResult = {
    ruleId,
    version: closure.version,
    changeId,
    outcomes: counts,
    ...(givenBack ? { givenBackNotified: givenBack.outcomeIds.length } : {}),
  };
  // With no outcome of its own and no guest given a date back, there is nothing to publish,
  // refund or tell: the outcomes it carried in were decided by the save it replaced.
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

/** What a saved closure answers a replay with and still owes, from its audit row. */
async function storedSave(
  tx: Pick<PrismaClient, "closureOutcome">,
  venueId: string,
  replay: { id: string; closure: ClosureMeta }
): Promise<Saved> {
  const { closure } = replay;
  // What the save decided, as stored with it: the rule's rows can since have moved to a later
  // growth, and the ones it carried in were never its own.
  const rows = closure.counts
    ? []
    : await tx.closureOutcome.findMany({
        where: {
          venueId,
          dateRuleId: closure.ruleId,
          id: { notIn: closure.carried?.outcomeIds ?? [] },
        },
        select: { action: true },
      });
  const counts = closure.counts ?? countActions(rows.map((r) => r.action));
  return savedOf(venueId, closure, replay.id, counts);
}

interface Plan {
  rows: Prisma.ClosureOutcomeCreateManyInput[];
  counts: Record<ClosureAction, number>;
  notifiedGuests: boolean;
  /** Each reservation's start when the impact was computed, for the apply step's CAS. */
  starts: ReadonlyMap<string, Date>;
}

/** One outcome row per affected reservation, from its group's decision. */
function planOutcomes(
  venueId: string,
  actorId: string,
  state: ConfigState,
  rule: DateRule,
  alongside: ClosureAlongside | undefined,
  impact: ClosureImpact,
  actions: ReadonlyMap<string, { action: ClosureAction }>,
  now: Date
): Plan | Refusal {
  const after = { timezone: state.timezone, config: withClosure(state.effective, rule, alongside) };
  const rows: Prisma.ClosureOutcomeCreateManyInput[] = [];
  const stuck: string[] = [];
  const starts = new Map<string, Date>();
  for (const group of impact.groups) {
    const action = actions.get(group.groupKey)!.action; // checkDecisions answered every group
    for (const r of group.reservations) {
      const target = action === "move" ? moveTarget(after, group.date, r, now) : null;
      if (action === "move" && !target) stuck.push(r.id);
      starts.set(r.id, new Date(r.startTime));
      rows.push({
        venueId,
        dateRuleId: rule.id,
        reservationId: r.id,
        action,
        movedTo: target?.startTime ?? null,
        refund: action === "cancel" && r.deposit ? "pending" : "none",
        // `r.deposit` is what the cancel still owes (closure-impact-store), kept so the notice
        // promises the same amount before and after the refund job runs.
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

const isRefusal = (p: Plan | Refusal): p is Refusal => "kind" in p;

function describe(rule: DateRule, counts: Record<ClosureAction, number>): string {
  const span =
    rule.endsOn && rule.endsOn !== rule.startsOn
      ? `${rule.startsOn} to ${rule.endsOn}`
      : rule.startsOn;
  const kept = counts.keep_notify + counts.keep_silent;
  const what = rule.kind === "tonight" ? "Closing early" : "Closure saved for";
  return `${what} ${span}: ${counts.cancel} cancelled, ${counts.move} moved, ${kept} kept`;
}

async function guard(
  tx: Db,
  input: { venueId: string; caller: ClosureCaller; rule: DateRule; now: Date }
): Promise<void> {
  const allowed = await mayCloseFor(tx, input.venueId, input.caller, input.rule, input.now);
  if (allowed === null) throw new Refused({ kind: "not_found" });
  if (!allowed) throw new Refused({ kind: "forbidden" });
}

type CommitInput = {
  venueId: string;
  caller: ClosureCaller;
  body: CreateClosureBody;
  key: string;
  now: Date;
  ruleKinds: ReadonlySet<string>;
  batch?: BatchShape;
};

/**
 * A known key answers with the stored result and changes nothing, even after
 * the rule was reopened. It is authorised against the original save, not
 * today's date: a Manager always, a Host only for a closure they made.
 */
async function replayOf(tx: Db, input: CommitInput): Promise<Saved | null> {
  const { venueId, caller, body, key } = input;
  const replay = await findReplay(tx, venueId, key);
  if (!replay) return null;
  if (replay.closure.ruleId !== body.rule.id) throw new Refused({ kind: "key_reused" });
  if (!caller.isManager && replay.actorId !== caller.actorId) {
    throw new Refused({ kind: "forbidden" });
  }
  return storedSave(tx, venueId, replay);
}

/**
 * A series edit's `alongside` is a Manager's, and is limited to shortening or removing the one
 * series it replaces and moving that series' skips (`closure-alongside.ts`). As a second guard it
 * must strand no booking by itself: the draft rule's dates are decided in Step 2, anything else
 * the rows change is not.
 */
async function refuseBadAlongside(tx: Db, input: CommitInput, state: ConfigState): Promise<void> {
  const { body, caller, venueId, now } = input;
  const { alongside, rule } = body;
  if (!alongside) return;
  if (!caller.isManager) throw new Refused({ kind: "forbidden" });
  const issue = checkAlongside(state.stored.dateRules, rule, alongside);
  if (issue) throw new Refused({ kind: "invalid", issues: [issue] });
  // The version matched, yet the series is not the one this edit was built from: answer as a stale
  // version, so the Manager gets the same recovery and the winner's change is named.
  if (seriesChangedSinceRead(state.stored.dateRules, rule, alongside)) {
    // After this transaction's own bump, which rolls back: answer against the version it matched.
    throw new Refused(await refuseSeriesChanged(tx, venueId, body.expectedVersion));
  }
  const today = civilDateIn(now, state.timezone);
  const stranded = findStrandedReservations(
    { timezone: state.timezone, config: state.effective },
    { timezone: state.timezone, config: withAlongside(state.effective, alongside) },
    await futureBookings(tx, venueId, today, now)
  );
  if (stranded.length > 0) {
    throw new Refused({
      kind: "invalid",
      issues: strandedIssues(
        stranded,
        "The rows replaced beside the closure would leave this booking without service."
      ),
    });
  }
}

/** Refuses what cannot become a clean closure before anything is written. */
async function preflight(tx: Db, input: CommitInput): Promise<void> {
  const { venueId, caller, body, now } = input;
  const { rule } = body;
  await guard(tx, { venueId, caller, rule, now });
  if (!input.ruleKinds.has(rule.kind)) {
    throw new Refused({
      kind: "invalid",
      issues: [
        {
          path: "rule.kind",
          code: "unsupported_kind",
          message: "A closure is saved as a closure or special hours.",
        },
      ],
    });
  }
  // The same rule id again, under a new key or version, is a second save of a
  // closure that already has its outcomes, not a new one.
  const existing = await tx.closureOutcome.count({ where: { venueId, dateRuleId: rule.id } });
  if (existing > 0) throw new Refused({ kind: "closure_exists" });
}

/** What the save decided from the state it locked: the outcomes and the config they come with. */
interface Decided {
  plan: Plan;
  next: AvailabilityConfig;
}

/** Refuses what the locked state cannot take, then plans one outcome per affected reservation. */
async function decide(tx: Db, input: CommitInput, state: ConfigState): Promise<Decided> {
  const { venueId, caller, body, now } = input;
  const { rule } = body;
  // A day with no bookings leaves no outcome rows, so the stored rule is the
  // other witness that this id was already saved.
  if (state.stored.dateRules.some((r) => r.id === rule.id)) {
    throw new Refused({ kind: "closure_exists" });
  }
  await refuseBadAlongside(tx, input, state);
  const found = await impactInTransaction(tx, venueId, state, rule, now, body.alongside);
  if (found.kind !== "ok") throw new Refused(found);
  const checked = checkDecisions(found.impact, body.decisions);
  if (checked.kind === "decision-required") {
    throw new Refused({ kind: "decision_required", groupKeys: checked.groupKeys });
  }
  if (checked.kind === "invalid-decision") {
    throw new Refused({ kind: "invalid_decision", groupKeys: checked.groupKeys });
  }
  const plan = planOutcomes(
    venueId,
    caller.actorId,
    state,
    rule,
    body.alongside,
    found.impact,
    checked.actions,
    now
  );
  if (isRefusal(plan)) throw new Refused(plan);
  return { plan, next: withClosure(state.effective, rule, body.alongside) };
}

/** What the audit row's `inverse` and `notifiedGuests` carry beyond the undo data. */
async function closureAudit(
  tx: Db,
  input: CommitInput,
  state: ConfigState,
  plan: Plan,
  version: number
): Promise<{ meta: ClosureMeta; notifiedGuests: boolean }> {
  const { venueId, body, key, now } = input;
  const { rule } = body;
  // A series that grows is saved under a new id: what the old one did follows it (#7984).
  const [replaced] = body.alongside?.remove ?? [];
  const deciding = plan.rows.map((r) => r.reservationId);
  const replacedRule = state.stored.dateRules.find((r) => r.id === replaced);
  // An edited closure keeps what it did to each guest on the dates it still closes; the dates it
  // gave back keep theirs on the removed closure, as a reopen of those dates would.
  const today = civilDateIn(now, state.timezone);
  // Guests the edit gave their date back to, when the Manager chose to tell them (as a reopen does).
  const givenBack =
    body.tellGivenBackGuests && replacedRule && isPlainClosure(replacedRule)
      ? await givenBackGuests(tx, {
          venueId,
          stored: state.stored.dateRules,
          replaced: replacedRule,
          next: rule,
          today,
          now,
        })
      : null;
  const carried = !replaced
    ? null
    : replacedRule && isPlainClosure(replacedRule)
      ? await carryByDate(tx, venueId, replaced, [rule], deciding)
      : await carryOutcomes(tx, venueId, replaced, rule.id, deciding);
  const meta: ClosureMeta = {
    ruleId: rule.id,
    idempotencyKey: key,
    version,
    outcome: {
      cancelled: plan.counts.cancel,
      moved: plan.counts.move,
      kept: plan.counts.keep_notify + plan.counts.keep_silent,
      closeEarly: rule.kind === "tonight",
      startsOn: rule.startsOn,
      endsOn: rule.endsOn ?? null,
    },
    ...(input.batch ? { batch: input.batch } : {}),
    ...(carried ? { carried } : {}),
    ...(givenBack ? { givenBack } : {}),
    counts: plan.counts,
  };
  return { meta, notifiedGuests: plan.notifiedGuests || givenBack !== null };
}

/** Writes the outcome rows, then the cancels and moves they decide. */
async function applyOutcomes(
  tx: Db,
  venueId: string,
  actorId: string,
  plan: Plan,
  snapshot: AvailabilitySnapshot,
  via: ActedVia | null | undefined,
  now: Date
): Promise<void> {
  if (plan.rows.length > 0) await tx.closureOutcome.createMany({ data: plan.rows });
  const applied = await applyTransitions(
    tx,
    venueId,
    actorId,
    snapshot,
    plan.rows.map((r) => ({
      reservationId: r.reservationId,
      action: r.action,
      movedTo: r.movedTo as Date | null,
      expectedStartTime: plan.starts.get(r.reservationId) as Date,
    })),
    via,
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
}

async function commit(tx: Db, input: CommitInput): Promise<Saved> {
  const { venueId, caller, body, now } = input;
  const { rule } = body;
  const replayed = await replayOf(tx, input);
  if (replayed) return replayed;
  await preflight(tx, input);
  let audited: Awaited<ReturnType<typeof closureAudit>> | undefined;
  let counts: Plan["counts"] | undefined;
  const saved = await commitSave(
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
      const { plan, next } = await decide(tx, input, state);
      counts = plan.counts;
      return {
        next,
        // The save never validated the config; the rows it adds are all this command answers for.
        validate: "touched",
        // Decided above, with the Manager's answer for every booking the closure touches.
        stranded: "caller",
        kind: "closure",
        summary: describe(rule, plan.counts),
        detail: closureDetail(rule, plan.counts),
        prepare: async () => {
          audited = await closureAudit(tx, input, state, plan, committedVersion);
          return {
            inverseMeta: { closure: audited.meta },
            notifiedGuests: audited.notifiedGuests,
          };
        },
        afterChange: () =>
          applyOutcomes(
            tx,
            venueId,
            caller.actorId,
            plan,
            { timezone: state.timezone, config: next },
            caller.actedVia,
            now
          ),
      };
    }
  );
  // `commitSave` runs `prepare` and the plan's `resolve` on every save it does not refuse.
  return savedOf(venueId, audited!.meta, saved.changeId, counts!);
}

export async function createClosure(
  input: {
    venueId: string;
    caller: ClosureCaller;
    body: CreateClosureBody;
    idempotencyKey: string;
    now: Date;
    /** Rule kinds this call may save; the Tonight API widens it to `tonight`. */
    ruleKinds?: ReadonlySet<string>;
  },
  client: StoreClient = prisma
): Promise<CreateClosureOutcome> {
  const { venueId, caller, body, idempotencyKey: key, now } = input;
  const ruleKinds = input.ruleKinds ?? CLOSURE_RULE_KINDS;
  try {
    const saved = await inVenueTransaction(client, venueId, async (tx) => {
      if (isV2ReadEnabled() && hasV2WriteDelegates(tx) && ruleKinds.has(body.rule.kind)) {
        const target = v1RuleToClosureTargetV2(body.rule);
        if (target) {
          let alongsideV2: ReturnType<typeof v1AlongsideToV2> | undefined;
          if (body.alongside) {
            const stateV2 = await loadConfigStateV2(tx, venueId, now);
            if (!stateV2) throw new Refused({ kind: "not_found" });
            alongsideV2 = v1AlongsideToV2(body.alongside, stateV2.stored);
          }
          if (!body.alongside || alongsideV2) {
            return commitV2(tx, {
              venueId,
              caller,
              body: {
                expectedVersion: body.expectedVersion,
                target,
                ...(alongsideV2 ? { alongside: alongsideV2 } : {}),
                decisions: body.decisions,
                ...(body.tellGivenBackGuests !== undefined
                  ? { tellGivenBackGuests: body.tellGivenBackGuests }
                  : {}),
              },
              key,
              now,
            });
          }
        }
      }
      return commit(tx, { venueId, caller, body, key, now, ruleKinds });
    });
    return { kind: "saved", ...saved };
  } catch (error) {
    if (error instanceof Refused) return error.outcome as CreateClosureOutcome;
    throw error;
  }
}

export type CreateClosuresOutcome =
  | { kind: "saved"; result: ClosuresResult; postCommit: ClosurePostCommit[] }
  | Exclude<CreateClosureOutcome, { kind: "saved" }>;

/**
 * Several closures in one transaction (ux.md F6, "Add special date"). Each item commits exactly
 * as `createClosure` would, in order, from the version the one before it left, so a booking's
 * outcome, its notice and its refund stay keyed to its own rule. Any refusal rolls back every
 * item: no booking is cancelled for one date while another date fails. Item `i` replays under
 * `<key>#i`. Manager only; a Host's emergency close is a single `createClosure`. `postCommit`
 * holds each item's owed work, in order, leaving out the items that owe none.
 */
export async function createClosures(
  input: {
    venueId: string;
    caller: ClosureCaller;
    body: CreateClosuresBody;
    idempotencyKey: string;
    now: Date;
  },
  client: StoreClient = prisma
): Promise<CreateClosuresOutcome> {
  const { venueId, caller, body, idempotencyKey: key, now } = input;
  if (!caller.isManager) return { kind: "forbidden" };
  if (isV2ReadEnabled()) {
    const converted = body.items.map((item) => ({
      target: v1RuleToClosureTargetV2(item.rule),
      decisions: item.decisions,
    }));
    const canRouteV2 =
      converted.every((c) => c.target !== null) &&
      body.items.every((item) => CLOSURE_RULE_KINDS.has(item.rule.kind));
    if (canRouteV2) {
      const probed = await inVenueTransaction(client, venueId, async (tx) =>
        hasV2WriteDelegates(tx)
      );
      if (probed) {
        return createClosuresV2(
          {
            venueId,
            caller,
            body: {
              expectedVersion: body.expectedVersion,
              items: converted.map((c) => ({ target: c.target!, decisions: c.decisions })),
            },
            idempotencyKey: key,
            now,
          },
          client
        );
      }
    }
  }
  try {
    const saved = await inVenueTransaction(client, venueId, async (tx) => {
      const items: Saved[] = [];
      const batch: BatchShape = {
        count: body.items.length,
        ruleIds: body.items.map((i) => i.rule.id),
      };
      // A key already used for a batch answers only to that same batch: never a subset of it,
      // and never a longer one whose appended items would commit beside the replayed ones.
      const first = await findReplay(tx, venueId, `${key}#0`);
      if (first && !sameBatch(first.closure.batch, batch)) {
        throw new Refused({ kind: "key_reused" });
      }
      let expectedVersion = body.expectedVersion;
      for (const [i, item] of body.items.entries()) {
        const committed = await commit(tx, {
          venueId,
          caller,
          body: { expectedVersion, rule: item.rule, decisions: item.decisions },
          key: `${key}#${i}`,
          now,
          ruleKinds: CLOSURE_RULE_KINDS,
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

// ── Reopen ──────────────────────────────────────────────────────────────────

/** A Host may only reopen a closure they made themselves (the actor on its audit row). */
async function requireAuthor(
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

export type ReopenOutcome =
  | { kind: "reopened"; result: ReopenResult; notice: ReopenNotice | null }
  | { kind: "not_found" }
  | { kind: "forbidden" }
  | Extract<Refusal, { kind: "invalid" | "version_conflict" }>;

/**
 * Removing a one-date edit hands its date back to the series, which can close a day the edit kept
 * open. Refuses, changing nothing, when that would leave a booking without service.
 */
async function refuseStrandingReopen(
  tx: Db,
  venueId: string,
  state: ConfigState,
  next: ConfigState["stored"],
  now: Date
): Promise<void> {
  const removed = new Set(state.stored.dateRules.map((r) => r.id));
  for (const r of next.dateRules) removed.delete(r.id);
  // The dates a one-date reopen keeps closed are new rules, which the effective config lacks.
  const added = next.dateRules.filter((r) => !state.stored.dateRules.some((s) => s.id === r.id));
  const after = {
    ...state.effective,
    dateRules: [...state.effective.dateRules.filter((r) => !removed.has(r.id)), ...added],
  };
  const stranded = findStrandedReservations(
    { timezone: state.timezone, config: state.effective },
    { timezone: state.timezone, config: after },
    await futureBookings(tx, venueId, civilDateIn(now, state.timezone), now)
  );
  if (stranded.length === 0) return;
  throw new Refused({
    kind: "invalid",
    issues: strandedIssues(stranded, "Removing this would leave this booking without service."),
  });
}

const refuseReopen = (code: string, path: string, message: string) =>
  new Refused({ kind: "invalid", issues: [{ path, code, message }] });

/**
 * The rules that keep a range's other dates closed when `date` of it is reopened. A Manager's, and
 * built only from the range the caller saw (`seen` was compared first, under the venue lock).
 */
function splitFor(
  input: { caller: ClosureCaller; seen?: ReopenSeen | undefined },
  rule: DateRule,
  date: string,
  stored: readonly DateRule[]
): DateRule[] {
  if (!input.caller.isManager) throw new Refused({ kind: "forbidden" });
  if (!input.seen) {
    throw refuseReopen(
      "seen_required",
      "seen",
      "Reopening one date needs the closure as you saw it."
    );
  }
  if (stored.some((r) => r.seriesId === rule.id)) {
    throw refuseReopen("has_edits", "date", "This closure has edited dates; reopen all of it.");
  }
  const split = rangeAround(rule, date, randomUUID);
  if (split.kind === "invalid") throw refuseReopen("invalid_date", "date", split.message);
  return split.parts;
}

/** Cancelled guests of the rule whose booking has not started: the ones a reopen notice reaches. */
function upcomingCancelled(db: Db, venueId: string, ruleId: string, now: Date): Promise<number> {
  return db.closureOutcome.count({
    where: {
      venueId,
      dateRuleId: ruleId,
      action: "cancel",
      reservation: { startTime: { gt: now } },
    },
  });
}

type ReopenInput = {
  venueId: string;
  ruleId: string;
  caller: ClosureCaller;
  tellCancelledGuests: boolean;
  now: Date;
  seen?: ReopenSeen | undefined;
  /** Reopen only this date of a bounded range; the range's other dates stay closed. */
  date?: string | undefined;
};

/** What the reopen answers once the save is through; read by `reopenClosure` after `commitSave`. */
interface Reopened {
  notice: ReopenNotice | null;
  notified: number;
  stillClosed: ReopenResult["stillClosed"];
}

/**
 * Refuses a reopen that is not this caller's, or built from a stale view of the rule, and answers
 * the config it leaves: the rule and its children removed, the dates a one-date reopen keeps
 * closed added back as new rules.
 */
async function reopenedConfig(
  db: Db,
  input: ReopenInput,
  state: ConfigState,
  version: number
): Promise<{ rule: DateRule; keep: DateRule[]; next: ConfigState["stored"] }> {
  const { venueId, ruleId, caller, now } = input;
  const rule = state.stored.dateRules.find((r) => r.id === ruleId);
  if (!rule || !CLOSURE_RULE_KINDS.has(rule.kind)) throw new Refused({ kind: "not_found" });
  await guard(db, { venueId, caller, rule, now });
  if (!caller.isManager) await requireAuthor(db, venueId, ruleId, caller.actorId);
  if (input.seen && ruleChangedSinceSeen(state.stored.dateRules, ruleId, input.seen)) {
    // The venue is on the version before this transaction's own bump, which is rolled back.
    throw new Refused(await refuseSeriesChanged(db, venueId, version - 1));
  }
  const keep = input.date ? splitFor(input, rule, input.date, state.stored.dateRules) : [];
  const next = {
    ...state.stored,
    // Reopening a series also removes its skips and one-date edits (#7685).
    dateRules: [
      ...state.stored.dateRules.filter((r) => r.id !== ruleId && r.seriesId !== ruleId),
      ...keep,
    ],
  };
  return { rule, keep, next };
}

/**
 * Removes the rule (a soft delete through the same writer, with its inverse),
 * so the slots return. Guests the closure cancelled stay cancelled. Whether
 * to tell them is recorded on the audit row for the reopen notice (#7523).
 *
 * There is no venue-wide `expectedVersion` (#8121): an unrelated save since the caller's read must
 * not stop a reopen, and a Host ending a closure in service cannot be refused for one. What
 * matters is whether THIS rule changed: a teammate who extended it, or added a skip or one-date
 * edit, would lose that work to a reopen from the older view (the rule and its children are
 * deleted together), and a reopen that told guests cannot be undone. So a caller may send `seen`,
 * the rule and its children as it read them, and a difference is refused as a version conflict,
 * under the venue lock, changing nothing. A caller that sends none (an older client)
 * reopens the rule as it is now. The venue lock is taken before the state is read either way, so
 * the diff and the inverse are exact against the current state.
 *
 * The save validates only the rows the reopen creates (`validate: "touched"`): a venue already
 * holding some other invalid rule must still be able to reopen.
 */
export async function reopenClosure(
  input: ReopenInput,
  client: StoreClient = prisma
): Promise<ReopenOutcome> {
  const { venueId, caller, now } = input;
  if (isV2ReadEnabled()) {
    const seenV2 = input.seen ? v1SeenToTargetV2(input.seen) : undefined;
    if (!input.seen || seenV2) {
      const hasV2 = await inVenueTransaction(client, venueId, async (tx) =>
        hasV2WriteDelegates(tx)
      );
      if (hasV2) {
        return reopenClosureV2(
          {
            venueId,
            ruleId: input.ruleId,
            caller,
            tellCancelledGuests: input.tellCancelledGuests,
            now,
            ...(seenV2 ? { seen: seenV2 } : {}),
            ...(input.date ? { date: input.date } : {}),
          },
          client
        );
      }
    }
  }
  return inAvailabilityTransaction<ReopenOutcome>(client, venueId, async (tx) => {
    const db = tx as unknown as Db;
    let after: Reopened | undefined;
    // Take the venue row first, as `commit` does: an in-flight booking holds it FOR SHARE, so
    // this waits for that commit and the stranded scan below sees the booking (book-slot.ts).
    // A refusal rolls the bump back with the rest of the transaction.
    const saved = await commitSave(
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
        const { rule, keep, next } = await reopenedConfig(db, input, state, committedVersion);
        // What is reopened: the one date, or the whole rule.
        const reopened = input.date ? { ...rule, startsOn: input.date, endsOn: input.date } : rule;
        const today = civilDateIn(now, state.timezone);
        const stillClosed = stillClosedAfterReopen(state.stored.dateRules, reopened, today);
        await refuseStrandingReopen(db, venueId, state, next, now);
        return {
          next,
          validate: "touched",
          // Scanned above, against the config a one-date reopen leaves.
          stranded: "caller",
          kind: "reopen",
          summary: `Closure reopened (${reopened.startsOn})`,
          detail: reopenedDetail(reopened),
          prepare: async () => {
            // Each guest follows their date to the rule that still closes it; the reopened date's stay.
            const carried = await carryByDate(db, venueId, input.ruleId, keep);
            // With every date still closed by another closure there is nothing to rebook, so nobody
            // is told to (#8006). Only guests whose booking has not started get the notice
            // (`listNotifiable`); the audit row, Undo and the caller's count agree with who it reaches.
            const notice: ReopenNotice | null =
              input.tellCancelledGuests && !stillClosed.everyDate
                ? { venueId, ruleId: input.ruleId, ...(input.date ? { date: input.date } : {}) }
                : null;
            const notified = notice ? await upcomingCancelled(db, venueId, input.ruleId, now) : 0;
            after = { notice, notified, stillClosed };
            return {
              // Undo returns the guests this moved (offered only when the reopen told none).
              ...(carried ? { inverseMeta: { closure: { carried } } } : {}),
              notifiedGuests: notified > 0,
              // A one-date reopen links to its day in History, not to the range it was cut from.
              ...(input.date ? { range: { from: input.date, to: input.date } } : {}),
            };
          },
        };
      }
    );
    // `commitSave` runs `prepare` on every save it does not refuse.
    const { notice, notified, stillClosed } = after!;
    return {
      kind: "reopened" as const,
      result: { version: saved.version, changeId: saved.changeId, notified, stillClosed },
      notice,
    };
  });
}
