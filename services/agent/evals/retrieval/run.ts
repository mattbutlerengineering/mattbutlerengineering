/**
 * Venue knowledge retrieval benchmark runner (#12947, ADR-052).
 *
 *   pnpm --dir services/agent eval:retrieval            offline deterministic fixture (CI)
 *   pnpm --dir services/agent eval:retrieval --live     run against live Postgres via Prisma
 *
 * Measures Recall@5 and MRR for the lexical/trigram scorer mirroring `tsvector` + `pg_trgm`,
 * verifies cross-venue and `guest_public`/`staff_only` isolation, and prints the
 * vocabulary-mismatch miss list + ADR-052 evidence summary for enabling pgvector HNSW + RRF.
 */
import {
  createMemoryVenueKnowledgeRepository,
  prismaVenueKnowledgeRepository,
} from "../../src/services/venue-knowledge.js";
import {
  computeCorpusBytes,
  evaluateRetrievalCases,
  loadRetrievalCases,
  loadRetrievalCorpus,
  summarizeRetrieval,
} from "./score.js";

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
  const corpusBytes = computeCorpusBytes(corpus);

  if (live) {
    if (!process.env.DATABASE_URL?.trim()) {
      throw new Error("--live requires DATABASE_URL to query Postgres tsvector directly");
    }
    const scores = await evaluateRetrievalCases(prismaVenueKnowledgeRepository, cases);
    const summary = summarizeRetrieval(scores, corpusBytes);
    console.info(JSON.stringify({ mode: "live", summary }, null, 2));
    if (summary.cases === 0 || summary.isolationFailures > 0) process.exitCode = 1;
    return;
  }

  const repo = createMemoryVenueKnowledgeRepository();
  const idMap = new Map<string, string>();
  for (const doc of corpus) {
    const created = await repo.create(doc.venueId, "eval-seed", {
      audience: doc.audience,
      category: doc.category,
      title: doc.title,
      content: doc.content,
      pinned: doc.pinned,
    });
    if (!created.ok) throw new Error(`failed to seed ${doc.id}: ${created.error}`);
    idMap.set(doc.id, created.entry.id);
  }

  const reverseIdMap = new Map<string, string>();
  for (const [fixtureId, runtimeId] of idMap) reverseIdMap.set(runtimeId, fixtureId);

  const mappedCases = cases.map((c) => ({
    ...c,
    expectedIds: c.expectedIds.map((id) => idMap.get(id) ?? id),
    forbiddenIds: c.forbiddenIds.map((id) => idMap.get(id) ?? id),
  }));

  const rawScores = await evaluateRetrievalCases(repo, mappedCases);
  const scores = rawScores.map((s) => ({
    ...s,
    expectedIds: s.expectedIds.map((id) => reverseIdMap.get(id) ?? id),
    retrievedIds: s.retrievedIds.map((id) => reverseIdMap.get(id) ?? id),
    leakedForbidden: s.leakedForbidden.map((id) => reverseIdMap.get(id) ?? id),
  }));

  const summary = summarizeRetrieval(scores, corpusBytes);
  console.info(JSON.stringify({ mode: "fixture", summary }, null, 2));

  const minRecallRaw = argValue("--min-recall");
  const minRecall = minRecallRaw === undefined ? undefined : parseMinRecall(minRecallRaw);
  const failedRecall = minRecall !== undefined && summary.recallAt5 < minRecall;
  if (summary.cases === 0 || summary.isolationFailures > 0 || failedRecall) {
    process.exitCode = 1;
  }
}

await main();
