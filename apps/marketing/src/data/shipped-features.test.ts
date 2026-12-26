import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect } from "vitest";
import { SHIPPED_FEATURES, findShippedSummary } from "./shipped-features.js";
import {
  isShippedFeaturesSnapshot,
  selectShippedFeatures,
  summarizeFeature,
} from "./shipped-features-model.js";
import { loadShippedStory } from "./shipped-story.js";

const PR = {
  number: 10,
  title: "feat: thing",
  mergedAt: "2026-10-10T10:00:00.000Z",
  mergeCommit: "abc123",
  reviewVerdict: "pass",
  ciGate: "success",
} as const;

const FEATURE = {
  slug: "alpha",
  title: "Alpha",
  trackingIssue: 100,
  proposalIssue: 90,
  proposalEvidence: "evidence",
  proposedAt: "2026-10-01T00:00:00.000Z",
  firstMergedAt: "2026-10-05T00:00:00.000Z",
  lastMergedAt: "2026-10-10T00:00:00.000Z",
  wallClockHours: 120,
  liveUrl: "/alpha",
  children: [{ issue: 101, title: "Part 1", prs: [PR] }],
};

const snapshot = (features: unknown[]) => ({ generatedAt: "2026-10-16T00:00:00.000Z", features });

describe("isShippedFeaturesSnapshot", () => {
  it("accepts a well-formed snapshot and the empty seed", () => {
    expect(isShippedFeaturesSnapshot(snapshot([FEATURE]))).toBe(true);
    expect(isShippedFeaturesSnapshot(snapshot([]))).toBe(true);
  });

  it("accepts null optional fields", () => {
    const f = {
      ...FEATURE,
      proposalIssue: null,
      proposalEvidence: null,
      proposedAt: null,
      liveUrl: null,
    };
    expect(isShippedFeaturesSnapshot(snapshot([f]))).toBe(true);
  });

  it("rejects non-objects and a missing features array", () => {
    for (const value of [null, undefined, 42, "x", [snapshot([])]]) {
      expect(isShippedFeaturesSnapshot(value)).toBe(false);
    }
    expect(isShippedFeaturesSnapshot({ generatedAt: "2026-10-16T00:00:00.000Z" })).toBe(false);
  });

  it("rejects an unparseable generatedAt", () => {
    expect(isShippedFeaturesSnapshot({ generatedAt: "soon", features: [] })).toBe(false);
  });

  it("rejects a feature without a slug", () => {
    expect(isShippedFeaturesSnapshot(snapshot([{ ...FEATURE, slug: undefined }]))).toBe(false);
  });

  it("rejects non-integer issue numbers", () => {
    expect(isShippedFeaturesSnapshot(snapshot([{ ...FEATURE, trackingIssue: 1.5 }]))).toBe(false);
    expect(isShippedFeaturesSnapshot(snapshot([{ ...FEATURE, proposalIssue: "9" }]))).toBe(false);
    expect(
      isShippedFeaturesSnapshot(
        snapshot([{ ...FEATURE, children: [{ issue: 1.5, title: "x", prs: [] }] }])
      )
    ).toBe(false);
    expect(
      isShippedFeaturesSnapshot(
        snapshot([
          {
            ...FEATURE,
            children: [{ issue: 1, title: "x", prs: [{ ...PR, number: 2.5 }] }],
          },
        ])
      )
    ).toBe(false);
  });

  it("rejects unparseable dates", () => {
    expect(isShippedFeaturesSnapshot(snapshot([{ ...FEATURE, lastMergedAt: "nope" }]))).toBe(false);
    expect(isShippedFeaturesSnapshot(snapshot([{ ...FEATURE, proposedAt: "nope" }]))).toBe(false);
    expect(
      isShippedFeaturesSnapshot(
        snapshot([
          {
            ...FEATURE,
            children: [{ issue: 1, title: "x", prs: [{ ...PR, mergedAt: "nope" }] }],
          },
        ])
      )
    ).toBe(false);
  });

  it("rejects a liveUrl that is not a site-relative path", () => {
    for (const liveUrl of ["https://example.com/x", "alpha", "//evil.com", 5]) {
      expect(isShippedFeaturesSnapshot(snapshot([{ ...FEATURE, liveUrl }]))).toBe(false);
    }
  });

  it("rejects unknown review verdicts and ci gate values", () => {
    const withPr = (pr: object) => ({
      ...FEATURE,
      children: [{ issue: 1, title: "x", prs: [pr] }],
    });
    expect(isShippedFeaturesSnapshot(snapshot([withPr({ ...PR, reviewVerdict: "maybe" })]))).toBe(
      false
    );
    expect(isShippedFeaturesSnapshot(snapshot([withPr({ ...PR, ciGate: "pending" })]))).toBe(false);
    expect(
      isShippedFeaturesSnapshot(snapshot([withPr({ ...PR, reviewVerdict: null, ciGate: null })]))
    ).toBe(true);
  });
});

describe("selectShippedFeatures", () => {
  it("returns [] for malformed input", () => {
    expect(selectShippedFeatures(null)).toEqual([]);
    expect(selectShippedFeatures({ features: [{ slug: 1 }] })).toEqual([]);
  });

  it("sorts newest-first by lastMergedAt, ties broken by trackingIssue desc", () => {
    const a = { ...FEATURE, slug: "a", trackingIssue: 1, lastMergedAt: "2026-10-01T00:00:00.000Z" };
    const b = { ...FEATURE, slug: "b", trackingIssue: 2, lastMergedAt: "2026-10-09T00:00:00.000Z" };
    const c = { ...FEATURE, slug: "c", trackingIssue: 3, lastMergedAt: "2026-10-09T00:00:00.000Z" };
    expect(selectShippedFeatures(snapshot([a, b, c])).map((f) => f.slug)).toEqual(["c", "b", "a"]);
  });

  it("does not mutate its input", () => {
    const features = [
      { ...FEATURE, slug: "a", lastMergedAt: "2026-10-01T00:00:00.000Z" },
      { ...FEATURE, slug: "b", lastMergedAt: "2026-10-09T00:00:00.000Z" },
    ];
    selectShippedFeatures(snapshot(features));
    expect(features.map((f) => f.slug)).toEqual(["a", "b"]);
  });
});

describe("a missing slug", () => {
  it("has no summary and no story", async () => {
    expect(findShippedSummary("missing")).toBeUndefined();
    await expect(loadShippedStory("missing")).rejects.toThrow(/missing/);
    await expect(loadShippedStory("toString")).rejects.toThrow(/toString/);
  });
});

describe("selectShippedFeatures HTML entities", () => {
  it("decodes GitHub-escaped titles once so story pages render plain text", () => {
    const escaped = {
      ...FEATURE,
      title: "Catalog &amp; forms",
      children: [
        {
          issue: 101,
          title: "form &amp; composite input catalogs",
          prs: [{ ...PR, title: "feat: catalog &amp; forms" }],
        },
      ],
    };
    const [feature] = selectShippedFeatures(snapshot([escaped]));
    expect(feature?.title).toBe("Catalog & forms");
    expect(feature?.children[0]?.title).toBe("form & composite input catalogs");
    expect(feature?.children[0]?.prs[0]?.title).toBe("feat: catalog & forms");
  });

  it("does not double-decode titles that are already plain text", () => {
    const plain = {
      ...FEATURE,
      title: "Catalog & forms",
      children: [
        {
          issue: 101,
          title: "keep &amp;amp; as a single escape after one decode",
          prs: [{ ...PR, title: "feat: catalog & forms" }],
        },
      ],
    };
    const [feature] = selectShippedFeatures(snapshot([plain]));
    expect(feature?.title).toBe("Catalog & forms");
    expect(feature?.children[0]?.title).toBe("keep &amp; as a single escape after one decode");
    expect(feature?.children[0]?.prs[0]?.title).toBe("feat: catalog & forms");
  });
});

describe("committed snapshot", () => {
  const raw: unknown = JSON.parse(
    readFileSync(resolve(__dirname, "./shipped-features.json"), "utf8")
  );

  it("passes the guard", () => {
    expect(isShippedFeaturesSnapshot(raw)).toBe(true);
  });

  it("is what SHIPPED_FEATURES exposes", () => {
    expect(SHIPPED_FEATURES).toEqual(selectShippedFeatures(raw).map(summarizeFeature));
  });

  it("exposes decoded child titles for the rialto catalog widening story", async () => {
    const feature = await loadShippedStory("rialto-catalog-widening-9524");
    const first = feature.children.find((child) => child.issue === 9516);
    expect(first?.title).toContain("form & composite");
    expect(first?.title).not.toContain("&amp;");
    for (const child of feature.children) {
      expect(child.title).not.toMatch(/&(?:amp|lt|gt|quot|#39|#x27);/);
    }
  });

  it("stores decoded titles in the committed snapshot JSON", () => {
    const snapshot = raw as {
      features: Array<{
        title: string;
        children: Array<{ title: string; prs: Array<{ title: string }> }>;
      }>;
    };
    for (const feature of snapshot.features) {
      expect(feature.title).not.toMatch(/&(?:amp|lt|gt|quot|#39|#x27);/);
      for (const child of feature.children) {
        expect(child.title).not.toMatch(/&(?:amp|lt|gt|quot|#39|#x27);/);
        for (const pr of child.prs) {
          expect(pr.title).not.toMatch(/&(?:amp|lt|gt|quot|#39|#x27);/);
        }
      }
    }
  });
});

describe("module source", () => {
  it("never fetches at runtime", () => {
    for (const file of ["shipped-features.ts", "shipped-story.ts", "shipped-features.json"]) {
      const src = readFileSync(resolve(__dirname, file), "utf8");
      expect(src).not.toMatch(/fetch\(/);
      expect(src).not.toMatch(/api\.github\.com/);
    }
  });
});
