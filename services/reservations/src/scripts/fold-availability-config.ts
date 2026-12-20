import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AssertResolvedDayEqualityOptions, EqualityMismatch } from "@mbe/availability";
import type { PrismaClient } from "../generated/prisma/index.js";
import { db } from "../services/database.js";
import { getAllVenueIds } from "../services/lapsed-guest-cron.js";
import { foldVenue, type FoldVenueOutcome } from "../services/availability-fold-migration.js";

/**
 * Folds V1 venue availability config into V2 tables (ADR-041 Stage 3, #12837).
 *
 *   node --conditions production dist/scripts/fold-availability-config.js              # dry-run (default)
 *   node --conditions production dist/scripts/fold-availability-config.js --apply      # writes & verifies
 *   pnpm --dir services/reservations db:fold-availability [--apply] [--force] [--venue <id>]
 *
 * Dry-run by default: folds in memory, runs 368-day `compareResolvedDays`, logs
 * per-venue JSON, and writes nothing.
 *
 * Apply mode (`--apply`): processes one venue per `inVenueTransaction` (ADR-026
 * RLS), inserts V2 rows, backfills `ClosureOutcome.{dateExceptionId, availabilityBlockId}`,
 * re-reads persisted V2 rows through `loadAvailabilitySnapshotV2`, runs
 * `assertResolvedDayEquality` across the 368-day horizon INSIDE the transaction
 * before commit, and rolls back automatically on any mismatch.
 *
 * Exit code is 1 if any venue mismatches or errors.
 */

export interface FoldMigrationSummary {
  apply: boolean;
  force: boolean;
  venues: number;
  counts: Record<string, number>;
  mismatches: { venueId: string; mismatches: EqualityMismatch[] }[];
  unreadable: { venueId: string; reason: string; detail: string }[];
  errors: { venueId: string; message: string }[];
}

export interface RunFoldMigrationOptions {
  apply: boolean;
  force?: boolean;
  venueId?: string;
  now?: Date;
  pipelineSampleMode?: AssertResolvedDayEqualityOptions["pipelineSampleMode"];
}

type Log = (line: string) => void;

export async function runFoldMigration(
  prisma: PrismaClient,
  options: RunFoldMigrationOptions,
  log: Log
): Promise<FoldMigrationSummary> {
  const venueIds = options.venueId ? [options.venueId] : await getAllVenueIds(prisma);
  const counts: Record<string, number> = {};
  const mismatches: FoldMigrationSummary["mismatches"] = [];
  const unreadable: FoldMigrationSummary["unreadable"] = [];
  const errors: FoldMigrationSummary["errors"] = [];

  for (const venueId of venueIds) {
    try {
      const outcome: FoldVenueOutcome = await foldVenue(prisma, venueId, {
        apply: options.apply,
        force: options.force,
        now: options.now,
        pipelineSampleMode: options.pipelineSampleMode,
      });
      counts[outcome.outcome] = (counts[outcome.outcome] ?? 0) + 1;
      if (outcome.outcome === "mismatch") {
        mismatches.push({ venueId, mismatches: outcome.mismatches });
      } else if (outcome.outcome === "unreadable") {
        unreadable.push({ venueId, reason: outcome.reason, detail: outcome.detail });
      }
      log(JSON.stringify(outcome));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push({ venueId, message });
      log(JSON.stringify({ venueId, outcome: "error", message }));
    }
  }

  return {
    apply: options.apply,
    force: options.force ?? false,
    venues: venueIds.length,
    counts,
    mismatches,
    unreadable,
    errors,
  };
}

function parseVenueArg(argv: readonly string[]): string | undefined {
  const idx = argv.indexOf("--venue");
  if (idx >= 0 && idx + 1 < argv.length) return argv[idx + 1];
  return undefined;
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const force = process.argv.includes("--force");
  const venueId = parseVenueArg(process.argv);
  const prisma = db.prisma as unknown as PrismaClient;
  try {
    const summary = await runFoldMigration(prisma, { apply, force, venueId }, (line) =>
      process.stdout.write(`${line}\n`)
    );
    process.stdout.write(`${JSON.stringify({ summary })}\n`);
    process.exitCode = summary.errors.length > 0 || summary.mismatches.length > 0 ? 1 : 0;
  } finally {
    await prisma.$disconnect();
  }
}

const entry = process.argv[1];
if (entry && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(entry)) {
  void main();
}
