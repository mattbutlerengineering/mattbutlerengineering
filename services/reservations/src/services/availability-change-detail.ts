import {
  AvailabilityChangeDetailSchema,
  type AvailabilityChangeDetail,
  type ClosureAction,
  type TonightChange,
} from "@mbe/types";

/**
 * The stable code and data of an audit row (`availability_changes.summary_detail`), written beside
 * its English `summary`. The server never words them in another language: a client maps the code
 * to its own catalog and falls back to `summary` for a row with none (docs/features/localization).
 */

/** A saved closure, or a close-early (a `tonight` change saved through the closure command). */
export function closureDetail(
  target: { startsOn: string; endsOn?: string | null; source?: string | null },
  counts: Record<ClosureAction, number>
): AvailabilityChangeDetail {
  return {
    code: target.source === "tonight" ? "close_early_saved" : "closure_saved",
    startsOn: target.startsOn,
    endsOn: target.endsOn ?? null,
    cancelled: counts.cancel,
    moved: counts.move,
    kept: counts.keep_notify + counts.keep_silent,
  };
}

/** A reopened closure, with its own first and last day: a one-day reopen is not open-ended. */
export const reopenedDetail = (target: {
  startsOn: string;
  endsOn?: string | null;
}): AvailabilityChangeDetail => ({
  code: "closure_reopened",
  startsOn: target.startsOn,
  endsOn: target.endsOn ?? null,
});

export function tonightDetail(change: TonightChange): AvailabilityChangeDetail {
  switch (change.type) {
    case "pause_online":
      return { code: "tonight_pause_online" };
    case "close_early":
      return { code: "tonight_close_early" };
    case "stop_window":
      return { code: "tonight_stop_window" };
    case "block_tables":
      return { code: "tonight_block_tables", tables: change.tableIds.length };
    case "pacing":
      return { code: "tonight_pacing", covers: change.covers };
  }
}

export const tonightEndedDetail = (): AvailabilityChangeDetail => ({ code: "tonight_ended" });

/** Reads a stored detail; `null` for a row written before details, or one that is not shaped like one. */
export function readDetail(value: unknown): AvailabilityChangeDetail | null {
  const parsed = AvailabilityChangeDetailSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * A revert's detail: the reverted change's, marked. `null` when that change has none, so the
 * revert too is shown as its English `Reverted: …` summary rather than a half-worded sentence.
 */
export function revertedDetail(original: unknown): AvailabilityChangeDetail | null {
  const detail = readDetail(original);
  return detail ? { ...detail, reverted: true } : null;
}
