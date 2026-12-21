/**
 * Shapes for the venue knowledge retrieval benchmark (#12947, ADR-052).
 * Evaluates Recall@5 and MRR against `venue-knowledge.ts` (Postgres `tsvector` + `ILIKE`
 * in live mode, lexical + trigram overlap in offline fixture mode) and tracks
 * vocabulary-mismatch misses to inform whether Neon `pgvector` HNSW + RRF is justified.
 */
import { z } from "zod";
import {
  VENUE_KNOWLEDGE_AUDIENCES,
  VENUE_KNOWLEDGE_CATEGORIES,
} from "../../src/services/venue-knowledge.js";

export const retrievalCorpusEntrySchema = z.object({
  id: z.string().min(1),
  venueId: z.string().min(1),
  audience: z.enum(VENUE_KNOWLEDGE_AUDIENCES),
  category: z.enum(VENUE_KNOWLEDGE_CATEGORIES),
  title: z.string().min(1),
  content: z.string().min(1),
  pinned: z.boolean().default(false),
});
export type RetrievalCorpusEntry = z.infer<typeof retrievalCorpusEntrySchema>;

export const retrievalCaseKindSchema = z.enum([
  "lexical",
  "typo",
  "vocabulary_mismatch",
  "guest_note",
]);
export type RetrievalCaseKind = z.infer<typeof retrievalCaseKindSchema>;

export const retrievalCaseSchema = z.object({
  id: z.string().min(1),
  synthetic: z.literal(true, { error: "retrieval eval case must be marked synthetic: true" }),
  kind: retrievalCaseKindSchema,
  venueId: z.string().min(1),
  audience: z.enum(VENUE_KNOWLEDGE_AUDIENCES).optional(),
  category: z.enum(VENUE_KNOWLEDGE_CATEGORIES).optional(),
  query: z.string().min(1),
  expectedIds: z.array(z.string().min(1)),
  forbiddenIds: z.array(z.string().min(1)).default([]),
  notes: z.string(),
});
export type RetrievalEvalCase = z.infer<typeof retrievalCaseSchema>;

export interface RetrievalCaseScore {
  readonly id: string;
  readonly kind: RetrievalCaseKind;
  readonly query: string;
  readonly expectedIds: readonly string[];
  readonly retrievedIds: readonly string[];
  readonly rank: number | null;
  readonly hitAt5: boolean;
  readonly reciprocalRank: number;
  readonly leakedForbidden: readonly string[];
  readonly notes: string;
}

export interface VocabularyMismatchMiss {
  readonly id: string;
  readonly query: string;
  readonly kind: RetrievalCaseKind;
  readonly expectedIds: readonly string[];
  readonly retrievedIds: readonly string[];
  readonly notes: string;
}

export interface RetrievalSummary {
  readonly cases: number;
  readonly hitsAt5: number;
  readonly recallAt5: number;
  readonly mrr: number;
  readonly lexicalRecallAt5: number;
  readonly typoRecallAt5: number;
  readonly vocabularyMismatchRecallAt5: number;
  readonly vocabularyMismatchMisses: readonly VocabularyMismatchMiss[];
  readonly isolationFailures: number;
  readonly corpusBytes: number;
  readonly corpusThresholdBytes: number;
  readonly corpusExceedsAdr052Bar: boolean;
  readonly adr052Recommendation: string;
}
