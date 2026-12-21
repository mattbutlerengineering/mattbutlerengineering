/**
 * Venue knowledge retrieval benchmark runner (#12947, ADR-052).
 *
 *   pnpm --dir services/agent eval:retrieval            offline deterministic fixture (CI)
 *   pnpm --dir services/agent eval:retrieval --live     run against live Postgres via Prisma
 *
 * Measures Recall@5 and MRR against `venue-knowledge.ts` (Postgres `tsvector` + `ILIKE` in
 * live mode, lexical + trigram overlap in offline fixture mode), verifies cross-venue and
 * `guest_public`/`staff_only` isolation, and prints the vocabulary-mismatch miss list plus
 * the ADR-052 evidence summary for enabling pgvector HNSW + RRF.
 */
import { randomUUID } from "node:crypto";
import {
  createMemoryVenueKnowledgeRepository,
  prismaVenueKnowledgeRepository,
} from "../../src/services/venue-knowledge.js";
import { loadRetrievalCases, loadRetrievalCorpus, runSeededRetrieval } from "./score.js";

function argValue(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function parseMinRecall(raw: string): number {
  const value = Number(raw);
  if (raw.trim() === "" || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(`--min-recall must be a number from 0 to 1, got "${raw}"`);
  }
  return value;
}

async function main(): Promise<void> {
  const corpus = await loadRetrievalCorpus(new URL("./corpus.json", import.meta.url));
  const cases = await loadRetrievalCases(new URL("./cases.json", import.meta.url));
  const live = process.argv.includes("--live");
  const minRecallRaw = argValue("--min-recall");
  const minRecall = minRecallRaw === undefined ? undefined : parseMinRecall(minRecallRaw);

  if (live && !process.env.DATABASE_URL?.trim()) {
    throw new Error("--live requires DATABASE_URL to query Postgres tsvector directly");
  }

  const repo = live ? prismaVenueKnowledgeRepository : createMemoryVenueKnowledgeRepository();
  const result = await runSeededRetrieval(repo, corpus, cases, {
    venuePrefix: live ? `eval-retrieval-${randomUUID().slice(0, 8)}-` : "",
    minRecall,
    cleanup: live,
  });

  console.info(
    JSON.stringify(
      { mode: live ? "live" : "fixture", passed: result.passed, summary: result.summary },
      null,
      2
    )
  );
  if (!result.passed) process.exitCode = 1;
}

await main();
