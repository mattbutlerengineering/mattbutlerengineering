import type { ClosureAction, ClosureDecision, ClosureImpact, ClosureImpactGroup } from "@mbe/types";

/**
 * The shared decision half of the closure command, pure
 * (architecture.md § Closure command): check the Manager's choices against the
 * impact groups and count actions.
 */

export type DecisionCheck =
  | { kind: "ok"; actions: ReadonlyMap<string, ClosureDecision> }
  | { kind: "decision-required"; groupKeys: string[] }
  | { kind: "invalid-decision"; groupKeys: string[] };

/**
 * Whether the group now holds other bookings than the ones the decision was made on (a guest
 * booked, or a booking moved, between the preview and the save). A decision that names no
 * bookings (an older client) is never stale.
 */
function membershipChanged(group: ClosureImpactGroup, decision: ClosureDecision): boolean {
  if (decision.reservationIds === undefined) return false;
  const seen = new Set(decision.reservationIds);
  return seen.size !== group.reservations.length || group.reservations.some((r) => !seen.has(r.id));
}

/**
 * Every group needs exactly one decision. `move` is only for a shortened
 * group; `keep_silent` needs the acknowledgement. A decision naming no group
 * (or one twice) is invalid rather than ignored, so a stale client is told.
 */
export function checkDecisions(
  impact: ClosureImpact,
  decisions: readonly ClosureDecision[]
): DecisionCheck {
  const groups = new Map(impact.groups.map((g) => [g.groupKey, g]));
  const seen = new Set<string>();
  const invalid: string[] = [];
  const vanished: string[] = [];
  for (const d of decisions) {
    const group = groups.get(d.groupKey);
    // A group the Manager saw (the decision names its bookings) that is gone now is stale, not
    // invalid: every booking in it was cancelled or moved since the preview.
    if (!group && d.reservationIds !== undefined && !seen.has(d.groupKey)) {
      vanished.push(d.groupKey);
      seen.add(d.groupKey);
      continue;
    }
    const bad =
      !group || seen.has(d.groupKey) || (d.action === "move" && group.kind !== "shortened");
    if (bad) invalid.push(d.groupKey);
    seen.add(d.groupKey);
  }
  if (invalid.length > 0) return { kind: "invalid-decision", groupKeys: invalid };

  const answered = new Map(decisions.map((d) => [d.groupKey, d]));
  const missing = impact.groups
    .map((g) => g.groupKey)
    .filter((key) => {
      const d = answered.get(key);
      return (
        !d ||
        (d.action === "keep_silent" && d.acknowledged !== true) ||
        membershipChanged(groups.get(key)!, d)
      );
    });
  const stale = [...missing, ...vanished];
  return stale.length > 0
    ? { kind: "decision-required", groupKeys: stale }
    : { kind: "ok", actions: answered };
}

export function countActions(actions: readonly ClosureAction[]): Record<ClosureAction, number> {
  const counts = { cancel: 0, move: 0, keep_notify: 0, keep_silent: 0 };
  for (const a of actions) counts[a] += 1;
  return counts;
}
