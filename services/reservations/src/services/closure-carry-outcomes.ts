import { Prisma, type PrismaClient } from "../generated/prisma/index.js";
import { outcomeOwnerWhere, type ClosureOwnerKind } from "./closure-outcome-link.js";

/**
 * A series edit that grows the series saves it under a new rule id and removes the old one beside
 * it. The old rule's outcomes (the guests it cancelled, their notices, the call list, the refunds
 * still to retry) follow the series to its new id instead.
 *
 * Carried outcomes are not new: the save's own post-commit work (notices, refunds, SSE) and its
 * replay answer leave them out (`ClosurePostCommit.carried`). The ids moved are recorded in the
 * change's `closure` meta, so Undo of that change (offered only when it told no guest) puts each
 * one back.
 */

type Db = Pick<PrismaClient, "closureOutcome" | "$executeRaw">;

/** Rows per statement: well under the driver's bind-parameter limit. */
const CHUNK = 5_000;

/** What a growth edit moved, as stored on its audit row. */
export interface CarriedOutcomes {
  from: string;
  /** Which FK column owns `from` (ADR-041). */
  fromKind: ClosureOwnerKind;
  outcomeIds: string[];
}

/**
 * Re-keys outcomes to `ruleId` without touching `updated_at`: the refund sweeper judges a pending
 * refund by how long ago its row last changed, and a move is not a change to the refund.
 */
export async function rekey(
  tx: Pick<Db, "$executeRaw">,
  ids: readonly string[],
  ruleId: string,
  kind: ClosureOwnerKind
) {
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    if (kind === "exception") {
      await tx.$executeRaw`UPDATE closure_outcomes SET date_exception_id = ${ruleId}, availability_block_id = NULL WHERE id IN (${Prisma.join(chunk)})`;
    } else {
      await tx.$executeRaw`UPDATE closure_outcomes SET availability_block_id = ${ruleId}, date_exception_id = NULL WHERE id IN (${Prisma.join(chunk)})`;
    }
  }
}

/**
 * Moves the outcomes of `from` onto `to`, except those of a booking the edit is about to give its
 * own outcome (`deciding`): there is one outcome per booking and target. Returns what moved, or
 * `null` when nothing did. `staying` outcomes keep their closure, as in `carryByDate`.
 */
export async function carryOutcomes(
  tx: Db,
  venueId: string,
  from: string,
  to: string,
  deciding: readonly string[],
  kinds: { fromKind: ClosureOwnerKind; toKind?: ClosureOwnerKind },
  staying: readonly string[] = []
): Promise<CarriedOutcomes | null> {
  const fromKind = kinds.fromKind;
  const toKind = kinds.toKind ?? fromKind;
  const moving = await tx.closureOutcome.findMany({
    where: { ...outcomeOwnerWhere(venueId, from), reservationId: { notIn: [...deciding] } },
    select: { id: true },
  });
  const outcomeIds = moving.map((o) => o.id).filter((id) => !staying.includes(id));
  if (outcomeIds.length === 0) return null;
  await rekey(tx, outcomeIds, to, toKind);
  return { from, fromKind, outcomeIds };
}

const carriedOf = (inverse: unknown): CarriedOutcomes | undefined =>
  (inverse as { closure?: { carried?: CarriedOutcomes } } | null)?.closure?.carried;

/** Undo of a growth: the outcomes it moved go back to the exception/block they came from. */
export async function returnCarriedOutcomes(tx: Db, inverse: unknown): Promise<void> {
  const carried = carriedOf(inverse);
  if (carried) await rekey(tx, carried.outcomeIds, carried.from, carried.fromKind);
}
