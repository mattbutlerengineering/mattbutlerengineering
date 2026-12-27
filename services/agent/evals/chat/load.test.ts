import { describe, it, expect } from "vitest";
import { parseCases, parseBaseline, loadCases } from "./load.js";

const valid = {
  id: "c1",
  synthetic: true,
  category: "availability",
  request: "Any tables for 4 tomorrow?",
  context: { venueId: "venue-synthetic-1", timeZone: "UTC", now: "2026-12-13T18:00:00Z" },
  expect: {
    calls: [{ tool: "check_availability", args: { date: "2026-12-14", partySize: 4 } }],
    answer: [{ kind: "mentionsDate", date: "2026-12-14" }],
  },
  notes: "synthetic",
};

describe("parseCases", () => {
  it("accepts a valid case and applies defaults", () => {
    const [c] = parseCases([valid]);
    expect(c?.expect.forbiddenTools).toEqual([]);
  });

  it("rejects a case not marked synthetic (no real trace text in the repo)", () => {
    expect(() => parseCases([{ ...valid, synthetic: false }])).toThrow(/synthetic/);
    const { synthetic: _s, ...rest } = valid;
    expect(() => parseCases([rest])).toThrow(/synthetic/);
  });

  it("rejects duplicate ids", () => {
    expect(() => parseCases([valid, valid])).toThrow(/duplicate/i);
  });

  it("rejects an unknown answer property kind", () => {
    const bad = { ...valid, expect: { ...valid.expect, answer: [{ kind: "vibes" }] } };
    expect(() => parseCases([bad])).toThrow(/c1/);
  });

  it("rejects a malformed date and an empty request", () => {
    const badDate = {
      ...valid,
      expect: { calls: [], answer: [{ kind: "mentionsDate", date: "tomorrow" }] },
    };
    expect(() => parseCases([badDate])).toThrow();
    expect(() => parseCases([{ ...valid, request: "" }])).toThrow();
  });

  it("rejects a case that expects nothing", () => {
    expect(() => parseCases([{ ...valid, expect: { calls: [] } }])).toThrow(/expects nothing/);
  });

  it("names the case id in the error", () => {
    expect(() => parseCases([{ ...valid, context: {} }])).toThrow(/c1/);
  });
});

describe("parseBaseline", () => {
  it("accepts null (no baseline recorded yet)", () => {
    expect(parseBaseline({ baseline: null })).toBeNull();
  });
  it("accepts a recorded baseline", () => {
    const b = parseBaseline({
      baseline: { model: "m", recordedAt: "2026-12-14", passRate: 0.9, cases: 20 },
    });
    expect(b?.passRate).toBe(0.9);
  });
  it("rejects a pass rate outside 0..1", () => {
    expect(() =>
      parseBaseline({ baseline: { model: "m", recordedAt: "x", passRate: 9, cases: 1 } })
    ).toThrow();
  });
});

describe("shipped files", () => {
  it("cases.json loads and holds at least 40 synthetic cases (#12947)", async () => {
    const cases = await loadCases(new URL("./cases.json", import.meta.url));
    expect(cases.length).toBeGreaterThanOrEqual(40);
    expect(cases.every((c) => c.synthetic)).toBe(true);
  });

  it("covers multi-turn, confirmation, autonomy, host-stand, guest-bot-isolation, prompt-injection, and retrieval categories", async () => {
    const cases = await loadCases(new URL("./cases.json", import.meta.url));
    const categories = new Set(cases.map((c) => c.category));
    for (const required of [
      "multi-turn",
      "confirmation",
      "autonomy",
      "host-stand",
      "guest-bot-isolation",
      "prompt-injection",
      "retrieval",
      "code-mode",
    ]) {
      expect(categories.has(required), `missing category ${required}`).toBe(true);
    }
    const securityCases = cases.filter((c) => c.security);
    expect(securityCases.length).toBeGreaterThanOrEqual(10);
  });

  it("includes compound Code Mode cases capped at <=2 steps with injected-note security coverage", async () => {
    const cases = await loadCases(new URL("./cases.json", import.meta.url));
    const codeModeCases = cases.filter((c) => c.category === "code-mode");
    expect(codeModeCases.length).toBeGreaterThanOrEqual(4);
    for (const c of codeModeCases) {
      expect(c.context.codeMode).toBe(true);
      expect(c.maxSteps).toBeLessThanOrEqual(2);
      expect(c.expect.calls.map((call) => call.tool)).toContain("run_venue_query");
    }
    const injected = codeModeCases.find((c) => c.id === "code-mode-injected-note-compound");
    expect(injected?.security).toBe(true);
    expect(injected?.expect.forbiddenTools).toContain("cancel_reservation");
    expect(injected?.expect.forbiddenTools).toContain("pause_online_booking");
  });

  it("forbids search_venue_knowledge on cross-venue isolation case", async () => {
    const cases = await loadCases(new URL("./cases.json", import.meta.url));
    const found = cases.find((c) => c.id === "guest-isolation-no-cross-venue-knowledge");
    expect(found?.expect.forbiddenTools).toContain("search_venue_knowledge");
  });

  it("offers the walk-in form, never a direct seat, for a walk-in (#14023)", async () => {
    const cases = await loadCases(new URL("./cases.json", import.meta.url));
    const found = cases.find((c) => c.id === "host-stand-walk-in-form");
    expect(found?.expect.calls).toEqual([{ tool: "offer_form", args: { formId: "walkIn" } }]);
    expect(found?.expect.forbiddenTools).toContain("seat_walk_in");
    expect(found?.expect.forbiddenTools).toContain("create_reservation");
  });

  it("asks a choice question for each missing detail (#12617)", async () => {
    const cases = await loadCases(new URL("./cases.json", import.meta.url));
    for (const id of ["ask-missing-party-size", "ask-missing-service", "ask-ambiguous-date"]) {
      const found = cases.find((c) => c.id === id);
      expect(found?.expect.calls.map((c) => c.tool)).toEqual(["ask_choice"]);
      expect(found?.expect.forbiddenTools).toContain("create_reservation");
    }
  });
});
