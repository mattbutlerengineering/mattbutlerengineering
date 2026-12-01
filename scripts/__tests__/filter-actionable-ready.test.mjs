import { describe, it, expect } from "vitest";
import { nonActionableReason, filterActionableReady } from "../filter-actionable-ready.mjs";

const makeIssue = (overrides = {}) => ({
  number: 1,
  title: "some ready issue",
  body: "",
  labels: [],
  ...overrides,
});

describe("nonActionableReason", () => {
  it("returns null for a plain claimable issue", () => {
    expect(nonActionableReason(makeIssue())).toBeNull();
  });

  it("flags a `tracking`-labeled issue", () => {
    expect(nonActionableReason(makeIssue({ labels: [{ name: "tracking" }] }))).toMatch(/tracking/);
  });

  it("flags a `deferred`-labeled issue", () => {
    expect(nonActionableReason(makeIssue({ labels: ["deferred"] }))).toMatch(/deferred/);
  });

  it("flags an issue whose body says it needs the Owner's go", () => {
    const body = "Not started; needs the Owner's go before it is labelled `ready`.";
    expect(nonActionableReason(makeIssue({ body }))).toMatch(/precondition/);
  });

  it("is case-insensitive on the precondition phrase", () => {
    const body = "NOT STARTED; NEEDS THE OWNER'S GO before anything happens.";
    expect(nonActionableReason(makeIssue({ body }))).toMatch(/precondition/);
  });

  it("does not flag an unrelated mention of the word owner", () => {
    const body = "The venue owner asked for a dark-mode toggle.";
    expect(nonActionableReason(makeIssue({ body }))).toBeNull();
  });

  it("does not flag a generic 'not started; needs X' body with no Owner-gating precondition", () => {
    const body = "Not started; needs QA sign-off before we can ship.";
    expect(nonActionableReason(makeIssue({ body }))).toBeNull();
  });
});

describe("filterActionableReady", () => {
  it("splits issues into actionable and skipped, each skip carrying a reason", () => {
    const actionableIssue = makeIssue({ number: 1 });
    const trackingIssue = makeIssue({ number: 2, labels: [{ name: "tracking" }] });
    const deferredPrecondition = makeIssue({
      number: 3,
      body: "Not started; needs the Owner's go before it is labelled `ready`.",
    });

    const result = filterActionableReady([actionableIssue, trackingIssue, deferredPrecondition]);

    expect(result.actionable).toEqual([actionableIssue]);
    expect(result.skipped).toEqual([
      { issue: trackingIssue, reason: "carries 'tracking' label" },
      { issue: deferredPrecondition, reason: "body states an unmet precondition" },
    ]);
  });

  it("returns an empty actionable list and no skips for no input", () => {
    expect(filterActionableReady([])).toEqual({ actionable: [], skipped: [] });
    expect(filterActionableReady(undefined)).toEqual({ actionable: [], skipped: [] });
  });
});
