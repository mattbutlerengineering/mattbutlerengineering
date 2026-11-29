/**
 * Shadow-mode comparison counts (ADR-037, #10608). The mismatch log alone cannot
 * tell "never ran" from "ran and agreed", so each caller also reports how many
 * comparisons it made, at most once a minute and only while there was traffic.
 */
export type ShadowCaller = "assert_bookable" | "availability_trace" | "list_day";

const FLUSH_MS = 60_000;

interface Counts {
  compared: number;
  mismatched: number;
  timer: ReturnType<typeof setTimeout> | null;
}

const counts = new Map<ShadowCaller, Counts>();

function flush(caller: ShadowCaller, c: Counts) {
  c.timer = null;
  if (c.compared === 0) return;
  console.info(
    JSON.stringify({
      level: "info",
      msg: "availability_pipeline_shadow_summary",
      caller,
      compared: c.compared,
      mismatched: c.mismatched,
    })
  );
  c.compared = 0;
  c.mismatched = 0;
}

export function shadowTally(caller: ShadowCaller) {
  let c = counts.get(caller);
  if (!c) {
    c = { compared: 0, mismatched: 0, timer: null };
    counts.set(caller, c);
  }
  const entry = c;
  const arm = () => {
    if (entry.timer) return;
    entry.timer = setTimeout(() => flush(caller, entry), FLUSH_MS);
    entry.timer.unref?.();
  };
  return {
    compared() {
      entry.compared += 1;
      arm();
    },
    mismatched() {
      entry.mismatched += 1;
      arm();
    },
  };
}

/** Test helper: forget every count and pending flush. */
export function resetShadowTallies() {
  for (const c of counts.values()) if (c.timer) clearTimeout(c.timer);
  counts.clear();
}
