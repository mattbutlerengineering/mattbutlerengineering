import { describe, test, expect } from "vitest";
import { AUTOMATION_BRANCH_PREFIX, AUTOMATION_LABEL, hasLabel } from "../lib/automation-pr.mjs";

/**
 * `lib/automation-pr.mjs` is the one place `rescue-automation-prs.mjs` and
 * `approve-automation-runs.mjs` both import `hasLabel` from (#3982, to avoid
 * a circular import between them) — a wrong match here either strands a
 * real automation PR unrescued or lets `approvePendingRuns` act on one that
 * never carried the label.
 */
describe("automation-pr", () => {
  test("AUTOMATION_BRANCH_PREFIX and AUTOMATION_LABEL are the values every caller keys on", () => {
    expect(AUTOMATION_BRANCH_PREFIX).toBe("automation/");
    expect(AUTOMATION_LABEL).toBe("auto-merge");
  });

  describe("hasLabel", () => {
    test("matches the object-array shape the GitHub API returns", () => {
      expect(hasLabel({ labels: [{ name: "auto-merge" }] }, "auto-merge")).toBe(true);
    });

    test("matches the plain-string-array shape some fixtures use", () => {
      expect(hasLabel({ labels: ["auto-merge"] }, "auto-merge")).toBe(true);
    });

    test("does not match a different label", () => {
      expect(hasLabel({ labels: [{ name: "needs-review" }] }, "auto-merge")).toBe(false);
    });

    test("does not match on substring — a label name is exact", () => {
      expect(hasLabel({ labels: [{ name: "auto-merge-candidate" }] }, "auto-merge")).toBe(false);
    });

    test("returns false for an empty labels array", () => {
      expect(hasLabel({ labels: [] }, "auto-merge")).toBe(false);
    });

    test("returns false when labels is missing entirely", () => {
      expect(hasLabel({}, "auto-merge")).toBe(false);
    });

    test("returns false when pr itself is null or undefined", () => {
      expect(hasLabel(null, "auto-merge")).toBe(false);
      expect(hasLabel(undefined, "auto-merge")).toBe(false);
    });
  });
});
