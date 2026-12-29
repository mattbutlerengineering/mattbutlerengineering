import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { TFunction } from "i18next";
import { caseSummary, eventWord, waitlistWord } from "./evidence-words.js";
import { makeRecoveryCase } from "./recovery-fixtures.js";

const t = ((key: string) => key) as unknown as TFunction;

/** The kinds the API records, read from its source: an app may not import a service. */
const kindsSource = readFileSync(
  new URL(
    "../../../../../services/reservations/src/services/reservation-events.ts",
    import.meta.url
  ),
  "utf-8"
);
const [, kindList = ""] = /RESERVATION_EVENT_KINDS = \[([^\]]*)\]/.exec(kindsSource) ?? [];
const kinds = [...kindList.matchAll(/"(\w+)"/g)].map(([, kind]) => kind!);

describe("evidence words", () => {
  it("has a word for every event kind the API records", () => {
    expect(kinds).toContain("no_show");
    expect(kinds.filter((kind) => !eventWord(kind, t).includes("."))).toEqual([]);
  });

  it("keeps an unknown value readable, including one that names an object method", () => {
    expect(eventWord("table_swapped", t)).toBe("table swapped");
    expect(waitlistWord("constructor", t)).toBe("constructor");
  });
});

describe("caseSummary", () => {
  const summaryOf = (
    summary: string,
    feedback: { rating: number; tags?: string[]; comment?: string } | null
  ) => {
    const base = makeRecoveryCase();
    return caseSummary(
      {
        ...base,
        summary,
        evidenceSnapshot: {
          ...base.evidenceSnapshot,
          feedback: feedback && {
            id: "fb_1",
            submittedAt: "2026-11-20T22:00:00Z",
            rating: feedback.rating,
            tags: feedback.tags ?? [],
            comment: feedback.comment ?? null,
          },
        },
      },
      t
    );
  };

  it("replaces the English line the API writes for feedback with what the guest said", () => {
    expect(summaryOf("1-star feedback: Cold soup", { rating: 1, comment: " Cold soup " })).toBe(
      "Cold soup"
    );
    expect(summaryOf("2-star feedback (food, noise)", { rating: 2, tags: ["food", "noise"] })).toBe(
      "publicFeedback.tags.food, noise"
    );
    expect(summaryOf("2-star feedback", { rating: 2 })).toBe("recovery.noComment");
  });

  it("cuts a long comment to a title; the case shows it whole further down", () => {
    const title = summaryOf("1-star feedback: x", {
      rating: 1,
      comment: "Cold soup. ".repeat(180),
    });
    expect(title.length).toBeLessThanOrEqual(141);
    expect(title).toMatch(/^Cold soup\. .*…$/);
  });

  it("never cuts an emoji in half", () => {
    const comment = `${"a".repeat(139)}😡 and more`;
    expect(summaryOf("1-star feedback: x", { rating: 1, comment })).toBe(`${"a".repeat(139)}😡…`);
  });

  it("keeps a summary a person wrote", () => {
    expect(summaryOf("Called to complain about the wait", null)).toBe(
      "Called to complain about the wait"
    );
    expect(summaryOf("Allergy mix-up", { rating: 1, comment: "Bad" })).toBe("Allergy mix-up");
  });
});
