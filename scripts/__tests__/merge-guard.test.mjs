import { describe, expect, it } from "vitest";
import { decideMerge, evaluateMergeGuard } from "../merge-guard.mjs";

const SHA = "a".repeat(40);
const OTHER_SHA = "b".repeat(40);
const GREEN = { state: "green", reason: "CI Gate succeeded" };

describe("decideMerge", () => {
  it("allows green CI Gate on the current head with a tier label", () => {
    const d = decideMerge({
      gate: GREEN,
      labels: ["tier:trivial"],
      headSha: SHA,
      gateSha: SHA,
    });
    expect(d.allow).toBe(true);
  });

  it("allows a blocking tier label too: any tier:* means classified", () => {
    const d = decideMerge({ gate: GREEN, labels: ["tier:sensitive"], headSha: SHA, gateSha: SHA });
    expect(d.allow).toBe(true);
  });

  it.each(["gate-missing", "gate-unattributed", "failed", "pending", "unknown"])(
    "refuses when the gate state is %s",
    (state) => {
      const d = decideMerge({
        gate: { state, reason: "x" },
        labels: ["tier:trivial"],
        headSha: SHA,
        gateSha: SHA,
      });
      expect(d.allow).toBe(false);
      expect(d.reason).toContain(state);
    }
  );

  it("refuses when no tier:* label is present", () => {
    const d = decideMerge({ gate: GREEN, labels: ["has-pr"], headSha: SHA, gateSha: SHA });
    expect(d.allow).toBe(false);
    expect(d.reason).toMatch(/tier/);
  });

  it("refuses when the gate was evaluated on a different SHA than the head", () => {
    const d = decideMerge({
      gate: GREEN,
      labels: ["tier:trivial"],
      headSha: SHA,
      gateSha: OTHER_SHA,
    });
    expect(d.allow).toBe(false);
    expect(d.reason).toMatch(/head/);
  });

  it("refuses when either SHA is missing", () => {
    expect(decideMerge({ gate: GREEN, labels: ["tier:trivial"], headSha: SHA }).allow).toBe(false);
    expect(decideMerge({ gate: GREEN, labels: ["tier:trivial"], gateSha: SHA }).allow).toBe(false);
  });

  it("refuses on missing or malformed input rather than throwing", () => {
    expect(decideMerge({}).allow).toBe(false);
    expect(decideMerge({ gate: null, labels: null }).allow).toBe(false);
  });
});

describe("evaluateMergeGuard", () => {
  const view = (rollup, labels, head = SHA) => ({
    viewPr: () => ({ statusCheckRollup: rollup, headRefOid: head, labels }),
    fetchCheckRuns: () => [],
    fetchCommitMessages: () => [],
  });

  it("allows a green rollup with a tier label", async () => {
    const rollup = [{ name: "CI Gate", status: "COMPLETED", conclusion: "SUCCESS" }];
    expect((await evaluateMergeGuard("1", view(rollup, ["tier:trivial"]))).allow).toBe(true);
  });

  it("refuses an empty rollup as gate-missing", async () => {
    const d = await evaluateMergeGuard("1", view([], ["tier:trivial"]));
    expect(d.allow).toBe(false);
    expect(d.reason).toContain("gate-missing");
  });

  it("refuses when --sha is not the current head", async () => {
    const rollup = [{ name: "CI Gate", status: "COMPLETED", conclusion: "SUCCESS" }];
    const d = await evaluateMergeGuard("1", view(rollup, ["tier:trivial"]), {
      expectedSha: OTHER_SHA,
    });
    expect(d.allow).toBe(false);
  });
});
