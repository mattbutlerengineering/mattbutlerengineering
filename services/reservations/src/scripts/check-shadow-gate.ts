import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { PrismaClient } from "../generated/prisma/index.js";
import { db } from "../services/database.js";
import type { ShadowPipeline } from "../services/shadow-summary.js";

/**
 * Read-only CLI check for durable PostgreSQL availability shadow-summary rollups
 * (#12769, ADR-037 #10476, ADR-041 #12838).
 *
 *   node --conditions production dist/scripts/check-shadow-gate.js
 *   node --conditions production dist/scripts/check-shadow-gate.js --pipeline config_v2
 *   pnpm --dir services/reservations db:check-shadow-gate [--pipeline pipeline_v1|config_v2] [--days N] [--as-of YYYY-MM-DD]
 *
 * Prints `{ pipeline, windowDays, sinceDay, asOfDay, pass, callers: [{ caller, compared, mismatched, daysObserved, pass }] }`
 * and exits 0 iff every required caller has `compared > 0 && mismatched === 0`
 * (and no caller in the pipeline has mismatches).
 */

const VALID_PIPELINES: readonly ShadowPipeline[] = ["pipeline_v1", "config_v2"];

const DEFAULT_WINDOW_DAYS: Record<ShadowPipeline, number> = {
  pipeline_v1: 14,
  config_v2: 2,
};

const REQUIRED_CALLERS: Record<ShadowPipeline, readonly string[]> = {
  pipeline_v1: ["assert_bookable", "availability_trace", "list_day"],
  config_v2: ["snapshot_v2"],
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86_400_000;

export interface ShadowRollupRow {
  day: string;
  pipeline: string;
  caller: string;
  compared: number;
  mismatched: number;
}

export interface CheckShadowGateOptions {
  pipeline: ShadowPipeline;
  days: number;
  asOfDay: string;
}

export interface ShadowGateCallerResult {
  caller: string;
  compared: number;
  mismatched: number;
  daysObserved: number;
  pass: boolean;
}

export interface ShadowGateReport {
  pipeline: ShadowPipeline;
  windowDays: number;
  sinceDay: string;
  asOfDay: string;
  pass: boolean;
  callers: ShadowGateCallerResult[];
}

export interface ShadowRollupQueryDb {
  availabilityShadowRollup: {
    findMany(args: {
      where: { pipeline: string; day: { gte: string; lte: string } };
      orderBy: Array<{ day?: "asc" | "desc"; caller?: "asc" | "desc" }>;
    }): Promise<ShadowRollupRow[]>;
  };
}

function parseIsoUtcDay(value: string, label: string): number {
  if (!ISO_DATE_RE.test(value)) {
    throw new Error(`Invalid ${label}: expected YYYY-MM-DD, got "${value}"`);
  }
  const [y = 0, m = 0, d = 0] = value.split("-").map(Number);
  const ms = Date.UTC(y, m - 1, d);
  if (new Date(ms).toISOString().slice(0, 10) !== value) {
    throw new Error(`Invalid ${label}: "${value}" is not a valid calendar date`);
  }
  return ms;
}

/** Inclusive start UTC date (`YYYY-MM-DD`) of a `days`-day window ending on `asOfDay`. */
export function computeSinceDay(asOfDay: string, days: number): string {
  if (!Number.isInteger(days) || days < 1) {
    throw new Error(`Invalid --days: expected positive integer, got ${days}`);
  }
  const endMs = parseIsoUtcDay(asOfDay, "--as-of");
  return new Date(endMs - (days - 1) * MS_PER_DAY).toISOString().slice(0, 10);
}

function flagValue(argv: readonly string[], flag: string): string | undefined {
  const idx = argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < argv.length) return argv[idx + 1];
  return undefined;
}

export function parseArgs(
  argv: readonly string[],
  defaultAsOfDay: string = new Date().toISOString().slice(0, 10)
): CheckShadowGateOptions {
  const rawPipeline = flagValue(argv, "--pipeline") ?? "pipeline_v1";
  if (!VALID_PIPELINES.includes(rawPipeline as ShadowPipeline)) {
    throw new Error(
      `Invalid --pipeline "${rawPipeline}". Expected one of: ${VALID_PIPELINES.join(", ")}`
    );
  }
  const pipeline = rawPipeline as ShadowPipeline;

  const rawDays = flagValue(argv, "--days");
  const days = rawDays === undefined ? DEFAULT_WINDOW_DAYS[pipeline] : Number(rawDays);
  if (!Number.isInteger(days) || days < 1) {
    throw new Error(`Invalid --days "${rawDays ?? days}": expected a positive integer`);
  }

  const asOfDay = flagValue(argv, "--as-of") ?? defaultAsOfDay;
  parseIsoUtcDay(asOfDay, "--as-of");

  return { pipeline, days, asOfDay };
}

/**
 * Pure aggregation matching `docs/runbooks/log-drain.md`:
 * every required caller must appear with summed `compared > 0` and `mismatched === 0`.
 */
export function evaluateShadowGate(
  rows: readonly ShadowRollupRow[],
  options: CheckShadowGateOptions
): ShadowGateReport {
  const sinceDay = computeSinceDay(options.asOfDay, options.days);
  const byCaller = new Map<
    string,
    { compared: number; mismatched: number; observedDays: Set<string> }
  >();

  for (const required of REQUIRED_CALLERS[options.pipeline]) {
    byCaller.set(required, { compared: 0, mismatched: 0, observedDays: new Set() });
  }

  for (const row of rows) {
    if (row.pipeline !== options.pipeline) continue;
    if (row.day < sinceDay || row.day > options.asOfDay) continue;

    let bucket = byCaller.get(row.caller);
    if (!bucket) {
      bucket = { compared: 0, mismatched: 0, observedDays: new Set() };
      byCaller.set(row.caller, bucket);
    }
    bucket.compared += row.compared;
    bucket.mismatched += row.mismatched;
    if (row.compared > 0) bucket.observedDays.add(row.day);
  }

  const callers: ShadowGateCallerResult[] = [...byCaller.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([caller, totals]) => ({
      caller,
      compared: totals.compared,
      mismatched: totals.mismatched,
      daysObserved: totals.observedDays.size,
      pass: totals.compared > 0 && totals.mismatched === 0,
    }));

  return {
    pipeline: options.pipeline,
    windowDays: options.days,
    sinceDay,
    asOfDay: options.asOfDay,
    pass: callers.every((c) => c.pass),
    callers,
  };
}

export async function runCheckShadowGate(
  prisma: ShadowRollupQueryDb,
  options: CheckShadowGateOptions
): Promise<ShadowGateReport> {
  const sinceDay = computeSinceDay(options.asOfDay, options.days);
  const rows = await prisma.availabilityShadowRollup.findMany({
    where: {
      pipeline: options.pipeline,
      day: { gte: sinceDay, lte: options.asOfDay },
    },
    orderBy: [{ day: "asc" }, { caller: "asc" }],
  });
  return evaluateShadowGate(rows, options);
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const prisma = db.prisma as unknown as PrismaClient;
  try {
    const report = await runCheckShadowGate(prisma, options);
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    process.exitCode = report.pass ? 0 : 1;
  } finally {
    await prisma.$disconnect();
  }
}

const entry = process.argv[1];
if (entry && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(entry)) {
  void main();
}
