import type { FastifyBaseLogger } from "fastify";
import type { ReservationTransitions } from "../transitions/index.js";
import type { loadClosureChanges } from "./closure-changes.js";
import type { ClosurePostCommit, ReopenNotice } from "./closure-command.js";
import type { ClosureNoticeService } from "./closure-notice-service.js";
import type { ClosureRefunds } from "./closure-refund.js";

/**
 * Runs the work a saved closure or reopen owes after its transaction commits, exactly as the
 * commit decided it (`ClosurePostCommit`, `ReopenNotice`), through injected ports. The save is
 * already committed, so a queue outage must not turn the answer into an error: each step logs its
 * own failure and never blocks the next. Refund outcomes stay `refund: pending` for
 * `closureRefunds.retry`; guests with no confirmed delivery are on the call list; the outcome
 * sweeper re-enqueues what was lost (#7681).
 */

export interface ClosureEffectPorts {
  /** The committed cancels and moves of one rule. */
  loadChanges: typeof loadClosureChanges;
  transitions: Pick<ReservationTransitions, "settleClosure">;
  refunds: Pick<ClosureRefunds, "enqueue">;
  notices: Pick<ClosureNoticeService, "enqueueForClosure" | "enqueueForReopen">;
}

/** The caller's logger, so a failed step carries the request that saved. */
export type ClosureEffectLog = Pick<FastifyBaseLogger, "error">;

type NoticeEnqueue = ClosureEffectPorts["notices"]["enqueueForClosure"];

async function enqueueNotices(
  enqueue: NoticeEnqueue,
  input: Omit<Parameters<NoticeEnqueue>[0], "now">,
  log: ClosureEffectLog,
  failure = "closure notices were not enqueued"
): Promise<void> {
  try {
    await enqueue({ ...input, now: new Date() });
  } catch (error) {
    log.error({ err: error, ...input }, failure);
  }
}

/**
 * Publishes the closure's cancels and moves exactly as the normal cancel and staff-move paths do
 * (`reservation:cancelled` / `reservation:updated`, reminders cancelled or re-timed), from the
 * committed rows, so nothing fires for a refused or rolled-back save. A replay re-publishes
 * current state, which is idempotent for clients and reminders.
 */
async function publishClosureChanges(
  ports: ClosureEffectPorts,
  log: ClosureEffectLog,
  plan: ClosurePostCommit
): Promise<void> {
  const { venueId, ruleId, carried } = plan;
  try {
    await ports.transitions.settleClosure(
      venueId,
      await ports.loadChanges(venueId, ruleId, carried)
    );
  } catch (err) {
    log.error({ err, venueId, ruleId }, "closure SSE events were not published");
  }
}

/** A saved closure: events and reminders, then refund jobs, then guest notices. */
export async function settleClosureSave(
  ports: ClosureEffectPorts,
  log: ClosureEffectLog,
  plan: ClosurePostCommit
): Promise<void> {
  const { venueId, ruleId, carried, givenBack } = plan;
  await publishClosureChanges(ports, log, plan);
  if (plan.refunds) {
    try {
      await ports.refunds.enqueue(venueId, ruleId, carried);
    } catch (err) {
      log.error({ err, venueId, ruleId }, "Failed to enqueue closure refund jobs");
    }
  }
  const { notices } = ports;
  await enqueueNotices(notices.enqueueForClosure, { venueId, ruleId, carried }, log);
  // An edit that gave dates back and chose to tell the guests there: the reopen notice, through
  // the same path a reopen uses, to the guests on the removed closure the save recorded.
  if (givenBack) {
    await enqueueNotices(
      notices.enqueueForReopen,
      { venueId, ruleId: givenBack.ruleId, only: givenBack.outcomeIds, date: givenBack.from },
      log,
      "given-back reopen notices were not enqueued"
    );
  }
}

/** A reopen: the "we've reopened" notice to the guests the closure cancelled. */
export async function settleReopen(
  ports: ClosureEffectPorts,
  log: ClosureEffectLog,
  notice: ReopenNotice
): Promise<void> {
  await enqueueNotices(ports.notices.enqueueForReopen, notice, log);
}
