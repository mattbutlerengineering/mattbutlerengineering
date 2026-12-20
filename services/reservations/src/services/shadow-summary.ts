import { serviceLog } from "./service-log.js";

/**
 * Shadow-mode comparison counts (ADR-037 #10476/#10608, ADR-041 #12838, #12769).
 * The mismatch log alone cannot tell "never ran" from "ran and agreed", so each
 * caller reports how many comparisons it made at most once a minute while there
 * was traffic — both to stdout (`availability_pipeline_shadow_summary`) and to
 * the durable `availability_shadow_rollups` PostgreSQL table via an atomic
 * daily upsert.
 */
export type ShadowPipeline = "pipeline_v1" | "config_v2";

export type ShadowCaller = "assert_bookable" | "availability_trace" | "list_day" | "snapshot_v2";

export interface ShadowRollupDelta {
  /** UTC calendar day (YYYY-MM-DD). */
  day: string;
  pipeline: ShadowPipeline;
  caller: ShadowCaller;
  compared: number;
  mismatched: number;
}

export type ShadowRollupPersister = (delta: ShadowRollupDelta) => Promise<void>;

export interface ShadowRollupDb {
  $executeRaw(query: TemplateStringsArray, ...values: unknown[]): Promise<number>;
}

const FLUSH_MS = 60_000;

interface Counts {
  pipeline: ShadowPipeline;
  caller: ShadowCaller;
  compared: number;
  mismatched: number;
  timer: ReturnType<typeof setTimeout> | null;
}

const counts = new Map<string, Counts>();

/**
 * Defaults to null so importing this module or running unit tests without a
 * database never opens a connection. `app.ts` wires the Prisma-backed persister
 * at startup via {@link setShadowRollupPersister}.
 */
let persister: ShadowRollupPersister | null = null;

/** Wires (or clears) the durable rollup persister. */
export function setShadowRollupPersister(next: ShadowRollupPersister | null): void {
  persister = next;
}

/**
 * Atomic per-day upsert into `availability_shadow_rollups` so concurrent pods
 * accumulate exact totals without lost updates.
 */
export function createPrismaShadowRollupPersister(client: ShadowRollupDb): ShadowRollupPersister {
  return async ({ day, pipeline, caller, compared, mismatched }) => {
    await client.$executeRaw`
      INSERT INTO "availability_shadow_rollups" ("day", "pipeline", "caller", "compared", "mismatched", "updated_at")
      VALUES (${day}, ${pipeline}, ${caller}, ${compared}, ${mismatched}, CURRENT_TIMESTAMP)
      ON CONFLICT ("day", "pipeline", "caller")
      DO UPDATE SET
        "compared" = "availability_shadow_rollups"."compared" + EXCLUDED."compared",
        "mismatched" = "availability_shadow_rollups"."mismatched" + EXCLUDED."mismatched",
        "updated_at" = CURRENT_TIMESTAMP
    `;
  };
}

function defaultPipelineFor(caller: ShadowCaller): ShadowPipeline {
  return caller === "snapshot_v2" ? "config_v2" : "pipeline_v1";
}

function flush(c: Counts): Promise<void> {
  if (c.timer) {
    clearTimeout(c.timer);
    c.timer = null;
  }
  if (c.compared === 0 && c.mismatched === 0) return Promise.resolve();

  const { pipeline, caller, compared, mismatched } = c;
  c.compared = 0;
  c.mismatched = 0;

  serviceLog().info(
    { pipeline, caller, compared, mismatched },
    "availability_pipeline_shadow_summary"
  );

  const activePersister = persister;
  if (!activePersister) return Promise.resolve();

  const day = new Date().toISOString().slice(0, 10);
  return Promise.resolve()
    .then(() => activePersister({ day, pipeline, caller, compared, mismatched }))
    .catch((err: unknown) => {
      serviceLog().warn(
        {
          pipeline,
          caller,
          day,
          compared,
          mismatched,
          message: err instanceof Error ? err.message : String(err),
        },
        "availability_shadow_rollup_persist_failed"
      );
    });
}

export function shadowTally(
  caller: ShadowCaller,
  pipeline: ShadowPipeline = defaultPipelineFor(caller)
) {
  const key = `${pipeline}:${caller}`;
  let c = counts.get(key);
  if (!c) {
    c = { pipeline, caller, compared: 0, mismatched: 0, timer: null };
    counts.set(key, c);
  }
  const entry = c;
  const arm = () => {
    if (entry.timer) return;
    entry.timer = setTimeout(() => {
      void flush(entry);
    }, FLUSH_MS);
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

/** Flush every pending shadow tally immediately (used on graceful shutdown and in tests). */
export async function flushShadowTallies(): Promise<void> {
  const pending: Promise<void>[] = [];
  for (const c of counts.values()) {
    pending.push(flush(c));
  }
  await Promise.all(pending);
}

/** Test helper: forget every count and pending flush. */
export function resetShadowTallies() {
  for (const c of counts.values()) if (c.timer) clearTimeout(c.timer);
  counts.clear();
}
