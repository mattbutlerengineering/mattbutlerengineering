import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { VenueKnowledgeRepository } from "../../src/services/venue-knowledge.js";
import {
  retrievalCaseSchema,
  retrievalCorpusEntrySchema,
  type RetrievalCaseScore,
  type RetrievalCorpusEntry,
  type RetrievalEvalCase,
  type RetrievalSummary,
  type VocabularyMismatchMiss,
} from "./types.js";

/** ADR-052 evidence bar: consider pgvector HNSW + RRF once corpus >50 KB or semantic misses warrant it. */
export const ADR_052_CORPUS_THRESHOLD_BYTES = 50 * 1024;
const TOP_K = 5;

export async function loadRetrievalCorpus(
  file: URL | string
): Promise<readonly RetrievalCorpusEntry[]> {
  const raw = JSON.parse(await readFile(file, "utf8")) as unknown;
  const parsed = z.array(retrievalCorpusEntrySchema).parse(raw);
  const seen = new Set<string>();
  for (const entry of parsed) {
    if (seen.has(entry.id)) throw new Error(`duplicate retrieval corpus id ${entry.id}`);
    seen.add(entry.id);
  }
  return parsed;
}

export async function loadRetrievalCases(
  file: URL | string
): Promise<readonly RetrievalEvalCase[]> {
  const raw = JSON.parse(await readFile(file, "utf8")) as unknown;
  const parsed = z.array(retrievalCaseSchema).parse(raw);
  const seen = new Set<string>();
  for (const item of parsed) {
    if (seen.has(item.id)) throw new Error(`duplicate retrieval eval case id ${item.id}`);
    seen.add(item.id);
  }
  return parsed;
}

export function computeCorpusBytes(corpus: readonly RetrievalCorpusEntry[]): number {
  return corpus.reduce(
    (sum, entry) => sum + Buffer.byteLength(`${entry.title}\n${entry.content}`, "utf8"),
    0
  );
}

export async function evaluateRetrievalCases(
  repo: VenueKnowledgeRepository,
  cases: readonly RetrievalEvalCase[]
): Promise<readonly RetrievalCaseScore[]> {
  const scores: RetrievalCaseScore[] = [];
  for (const c of cases) {
    const hits = await repo.search(c.venueId, c.query, {
      audience: c.audience,
      category: c.category,
      limit: TOP_K,
    });
    const retrievedIds = hits.map((h) => h.id);
    const leakedForbidden = c.forbiddenIds.filter((id) => retrievedIds.includes(id));

    if (c.expectedIds.length === 0) {
      scores.push({
        id: c.id,
        kind: c.kind,
        query: c.query,
        expectedIds: c.expectedIds,
        retrievedIds,
        rank: null,
        hitAt5: leakedForbidden.length === 0,
        reciprocalRank: leakedForbidden.length === 0 ? 1 : 0,
        leakedForbidden,
        notes: c.notes,
      });
      continue;
    }

    const firstRankIndex = retrievedIds.findIndex((id) => c.expectedIds.includes(id));
    const rank = firstRankIndex >= 0 ? firstRankIndex + 1 : null;
    const hitAt5 = rank !== null && leakedForbidden.length === 0;
    const reciprocalRank = rank === null ? 0 : 1 / rank;

    scores.push({
      id: c.id,
      kind: c.kind,
      query: c.query,
      expectedIds: c.expectedIds,
      retrievedIds,
      rank,
      hitAt5,
      reciprocalRank,
      leakedForbidden,
      notes: c.notes,
    });
  }
  return scores;
}

function recallFor(scores: readonly RetrievalCaseScore[]): number {
  if (scores.length === 0) return 0;
  return scores.filter((s) => s.hitAt5).length / scores.length;
}

export function summarizeRetrieval(
  scores: readonly RetrievalCaseScore[],
  corpusBytes: number
): RetrievalSummary {
  const positive = scores.filter((s) => s.expectedIds.length > 0);
  const hitsAt5 = positive.filter((s) => s.hitAt5).length;
  const recallAt5 = positive.length === 0 ? 0 : hitsAt5 / positive.length;
  const mrr =
    positive.length === 0
      ? 0
      : positive.reduce((sum, s) => sum + s.reciprocalRank, 0) / positive.length;

  const lexicalScores = positive.filter((s) => s.kind === "lexical");
  const typoScores = positive.filter((s) => s.kind === "typo");
  const mismatchScores = positive.filter((s) => s.kind === "vocabulary_mismatch");

  const vocabularyMismatchMisses: VocabularyMismatchMiss[] = mismatchScores
    .filter((s) => !s.hitAt5)
    .map((s) => ({
      id: s.id,
      query: s.query,
      kind: s.kind,
      expectedIds: s.expectedIds,
      retrievedIds: s.retrievedIds,
      notes: s.notes,
    }));

  const isolationFailures = scores.filter((s) => s.leakedForbidden.length > 0).length;
  const corpusExceedsAdr052Bar = corpusBytes > ADR_052_CORPUS_THRESHOLD_BYTES;
  const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

  const adr052Recommendation = corpusExceedsAdr052Bar
    ? `Corpus (${corpusBytes} B) exceeds ${ADR_052_CORPUS_THRESHOLD_BYTES} B threshold with ${vocabularyMismatchMisses.length}/${mismatchScores.length} vocabulary-mismatch misses — evaluate Neon pgvector HNSW + RRF.`
    : vocabularyMismatchMisses.length > 0
      ? `Corpus (${corpusBytes} B) is below ${ADR_052_CORPUS_THRESHOLD_BYTES} B; keep tsvector + pg_trgm for now, and track ${vocabularyMismatchMisses.length}/${mismatchScores.length} vocabulary-mismatch misses (Recall@5 ${pct(recallAt5)}) as the ADR-052 trigger for pgvector HNSW + RRF.`
      : `Corpus (${corpusBytes} B) is below ${ADR_052_CORPUS_THRESHOLD_BYTES} B with 0 vocabulary-mismatch misses — tsvector + pg_trgm suffices.`;

  return {
    cases: scores.length,
    hitsAt5,
    recallAt5,
    mrr,
    lexicalRecallAt5: recallFor(lexicalScores),
    typoRecallAt5: recallFor(typoScores),
    vocabularyMismatchRecallAt5: recallFor(mismatchScores),
    vocabularyMismatchMisses,
    isolationFailures,
    corpusBytes,
    corpusThresholdBytes: ADR_052_CORPUS_THRESHOLD_BYTES,
    corpusExceedsAdr052Bar,
    adr052Recommendation,
  };
}
