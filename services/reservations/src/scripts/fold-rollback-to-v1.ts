import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AssertResolvedDayEqualityOptions, EqualityMismatch } from "@mbe/availability";
import type { PrismaClient } from "../generated/prisma/index.js";
import { db } from "../services/database.js";
import { getAllVenueIds } from "../services/lapsed-guest-cron.js";
import {
  rollbackVenueToV1,
  type RollbackVenueOutcome,
} from "../services/availability-fold-migration.js";

/**
 * Emergency pre-Stage-7 reverse-projection helper (ADR-041 §5.4, #12837).
 *
 * Projects V2 folded availability tables back into V1 layered tables per venue
 * inside a venue-scoped RLS transaction, asserting 368-day equality in reverse
 * before commit.
 *
 *   node --conditions production dist/scripts/fold-rollback-to-v1.js            # dry-run (default)
 *   node --conditions production dist/scripts/fold-rollback-to-v1.js --apply    # writes & verifies
 *   pnpm --dir services/reservations db:fold-rollback-to-v1 [--apply] [--venue <id>]
 *
 * Exit code is 1 if any venue mismatches or errors.
 */

export interface FoldRollbackSummary {
  apply: boolean;
  venues: number;
  counts: Record<string, number>;
  mismatches: { venueId: string; mismatches: EqualityMismatch[] }[];
  errors: { venueId: string; message: string }[];
}

export interface RunFoldRollbackOptions {
  apply: boolean;
  venueId?: string;
  now?: Date;
  pipelineSampleMode?: AssertResolvedDayEqualityOptions["pipelineSampleMode"];
}

type Log = (line: string) => void;

export async function runFoldRollback(
  prisma: PrismaClient,
  options: RunFoldRollbackOptions,
  log: Log
): Promise<FoldRollbackSummary> {
  const venueIds = options.venueId ? [options.venueId] : await getAllVenueIds(prisma);
  const counts: Record<string, number> = {};
  const mismatches: FoldRollbackSummary["mismatches"] = [];
  const errors: FoldRollbackSummary["errors"] = [];

  for (const venueId of venueIds) {
    try {
      const outcome: RollbackVenueOutcome = await rollbackVenueToV1(prisma, venueId, {
        apply: options.apply,
        now: options.now,
        pipelineSampleMode: options.pipelineSampleMode,
      });
      counts[outcome.outcome] = (counts[outcome.outcome] ?? 0) + 1;
      if (outcome.outcome === "mismatch") {
        mismatches.push({ venueId, mismatches: outcome.mismatches });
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
    venues: venueIds.length,
    counts,
    mismatches,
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
  const venueId = parseVenueArg(process.argv);
  const prisma = db.prisma as unknown as PrismaClient;
  try {
    const summary = await runFoldRollback(prisma, { apply, venueId }, (line) =>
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
