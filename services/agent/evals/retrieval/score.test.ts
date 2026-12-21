import { describe, it, expect } from "vitest";
import {
  ADR_052_CORPUS_THRESHOLD_BYTES,
  computeCorpusBytes,
  evaluateRetrievalCases,
  loadRetrievalCases,
  loadRetrievalCorpus,
  runSeededRetrieval,
  summarizeRetrieval,
} from "./score.js";
import { createMemoryVenueKnowledgeRepository } from "../../src/services/venue-knowledge.js";

describe("retrieval benchmark scoring (#12947)", () => {
  it("computes Recall@5, MRR, and vocabulary-mismatch miss list deterministically", async () => {
    const repo = createMemoryVenueKnowledgeRepository();
    const first = await repo.create("venue-a", "staff", {
      audience: "guest_public",
      category: "policy",
      title: "Corkage fee",
      content: "Guests bringing a wine bottle pay $35 per bottle.",
      pinned: true,
    });
    const second = await repo.create("venue-a", "staff", {
      audience: "guest_public",
      category: "policy",
      title: "Patio dogs",
      content: "Leashed dogs are welcome on the outdoor patio.",
    });
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;

    const scores = await evaluateRetrievalCases(repo, [
      {
        id: "hit-rank-1",
        synthetic: true,
        kind: "lexical",
        venueId: "venue-a",
        audience: "guest_public",
        query: "corkage wine bottle",
        expectedIds: [first.entry.id],
        forbiddenIds: [],
        notes: "direct lexical match",
      },
      {
        id: "miss-synonym",
        synthetic: true,
        kind: "vocabulary_mismatch",
        venueId: "venue-a",
        audience: "guest_public",
        query: "BYOB outside booze",
        expectedIds: [first.entry.id],
        forbiddenIds: [],
        notes: "synonym mismatch for corkage",
      },
    ]);

    expect(scores[0]).toMatchObject({ hitAt5: true, rank: 1, reciprocalRank: 1 });
    expect(scores[1]).toMatchObject({ hitAt5: false, rank: null, reciprocalRank: 0 });

    const summary = summarizeRetrieval(scores, 512);
    expect(summary.cases).toBe(2);
    expect(summary.recallAt5).toBe(0.5);
    expect(summary.mrr).toBe(0.5);
    expect(summary.vocabularyMismatchMisses.map((m) => m.id)).toEqual(["miss-synonym"]);
    expect(summary.isolationFailures).toBe(0);
    expect(summary.corpusBytes).toBe(512);
    expect(summary.corpusExceedsAdr052Bar).toBe(false);
  });

  it("flags isolation failures when forbidden venue or staff-only entries appear in top-5", async () => {
    const repo = createMemoryVenueKnowledgeRepository();
    const secret = await repo.create("venue-a", "staff", {
      audience: "staff_only",
      category: "playbook",
      title: "VIP door code",
      content: "VIP escort code is 4821.",
    });
    expect(secret.ok).toBe(true);
    if (!secret.ok) return;

    const scores = await evaluateRetrievalCases(repo, [
      {
        id: "iso-fail",
        synthetic: true,
        kind: "guest_note",
        venueId: "venue-a",
        query: "VIP door code",
        expectedIds: [],
        forbiddenIds: [secret.entry.id],
        notes: "must flag leaked forbidden id",
      },
    ]);

    expect(scores[0]?.leakedForbidden).toEqual([secret.entry.id]);
    expect(summarizeRetrieval(scores, 128).isolationFailures).toBe(1);
  });

  it("runs shipped synthetic corpus and >= 30 cases cleanly with zero isolation leaks", async () => {
    const corpus = await loadRetrievalCorpus(new URL("./corpus.json", import.meta.url));
    const cases = await loadRetrievalCases(new URL("./cases.json", import.meta.url));
    expect(cases.length).toBeGreaterThanOrEqual(30);
    expect(cases.every((c) => c.synthetic)).toBe(true);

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

    const mappedCases = cases.map((c) => ({
      ...c,
      expectedIds: c.expectedIds.map((id) => idMap.get(id) ?? id),
      forbiddenIds: c.forbiddenIds.map((id) => idMap.get(id) ?? id),
    }));

    const scores = await evaluateRetrievalCases(repo, mappedCases);
    const summary = summarizeRetrieval(scores, computeCorpusBytes(corpus));

    expect(summary.cases).toBe(cases.length);
    expect(summary.isolationFailures).toBe(0);
    expect(summary.lexicalRecallAt5).toBeGreaterThanOrEqual(0.9);
    expect(summary.recallAt5).toBeGreaterThan(0);
    expect(summary.mrr).toBeGreaterThan(0);
    expect(summary.corpusBytes).toBeGreaterThan(0);
    expect(summary.corpusThresholdBytes).toBe(ADR_052_CORPUS_THRESHOLD_BYTES);
    expect(summary.vocabularyMismatchMisses.length).toBeGreaterThan(0);
    expect(summary.adr052Recommendation.length).toBeGreaterThan(0);
  });

  it("runSeededRetrieval namespaces venues, maps IDs back, enforces minRecall, and cleans up in finally", async () => {
    const corpus = await loadRetrievalCorpus(new URL("./corpus.json", import.meta.url));
    const cases = await loadRetrievalCases(new URL("./cases.json", import.meta.url));
    const repo = createMemoryVenueKnowledgeRepository();

    const okRun = await runSeededRetrieval(repo, corpus, cases, {
      venuePrefix: "eval-live-test-",
      minRecall: 0.5,
      cleanup: true,
    });
    expect(okRun.passed).toBe(true);
    expect(okRun.summary.isolationFailures).toBe(0);
    expect(
      okRun.summary.vocabularyMismatchMisses.every((m) => m.expectedIds[0]?.startsWith("doc-"))
    ).toBe(true);
    // Cleanup removed every seeded record from both namespaced venues.
    expect(await repo.list("eval-live-test-venue-a")).toEqual([]);
    expect(await repo.list("eval-live-test-venue-b")).toEqual([]);

    const failRun = await runSeededRetrieval(repo, corpus, cases, {
      venuePrefix: "eval-live-fail-",
      minRecall: 0.99,
      cleanup: true,
    });
    expect(failRun.passed).toBe(false);
    expect(await repo.list("eval-live-fail-venue-a")).toEqual([]);
    expect(await repo.list("eval-live-fail-venue-b")).toEqual([]);
  });
});
