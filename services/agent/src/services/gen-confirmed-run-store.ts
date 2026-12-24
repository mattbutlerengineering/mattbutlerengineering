import type { ConfirmedRunStore, StoredRun } from "../lib/gen-confirmed-run-types.js";
import { prisma } from "./database.js";

/**
 * Postgres-backed record of confirmed chat writes (#11508). Postgres so a restart,
 * deploy or second instance still finds what an earlier process confirmed.
 */

/** Records older than this are ignored on claim and swept on write. */
const RETENTION_HOURS = 24;

/** Upper bound on retries when a conflicting row vanishes before SELECT. */
const MAX_CLAIM_ATTEMPTS = 5;

interface Row {
  readonly input: string;
  readonly settled: boolean;
  readonly outcome: unknown;
}

export const prismaConfirmedRunStore: ConfirmedRunStore = {
  async claim(key, input) {
    for (let attempt = 0; attempt < MAX_CLAIM_ATTEMPTS; attempt++) {
      // An expired record is forgotten first, so its action can run again.
      await prisma.$executeRaw`
        DELETE FROM gen_confirmed_runs
        WHERE created_at <= now() - make_interval(hours => ${RETENTION_HOURS}::int)`;
      const inserted = await prisma.$executeRaw`
        INSERT INTO gen_confirmed_runs (key, input) VALUES (${key}, ${input})
        ON CONFLICT (key) DO NOTHING`;
      if (inserted === 1) return { claimed: true };
      const rows = await prisma.$queryRaw<Row[]>`
        SELECT input, settled, outcome FROM gen_confirmed_runs WHERE key = ${key}`;
      const row = rows[0];
      if (row) {
        const run: StoredRun = { input: row.input, settled: row.settled, outcome: row.outcome };
        return { claimed: false, run };
      }
      // Released between the insert and the read: retry as a fresh claim.
    }
    throw new Error(
      `Failed to claim confirmed run key "${key}" after ${MAX_CLAIM_ATTEMPTS} attempts`
    );
  },
  async finish(key, outcome) {
    await prisma.$executeRaw`
      UPDATE gen_confirmed_runs
      SET settled = true, outcome = ${JSON.stringify(outcome ?? null)}::jsonb
      WHERE key = ${key}`;
  },
  async release(key) {
    await prisma.$executeRaw`DELETE FROM gen_confirmed_runs WHERE key = ${key}`;
  },
};
