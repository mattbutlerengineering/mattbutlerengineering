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

  it("flags an issue whose `## Done when` section asks to decompose (#10620 shape)", () => {
    const body = [
      "## Goal",
      "A manager can change the floor plan by talking to the AI chat.",
      "",
      "## Done when",
      "Decompose after the open decisions are answered. Suggested slices: (a) chat edits, (b) image upload.",
    ].join("\n");
    expect(nonActionableReason(makeIssue({ body }))).toMatch(/decompos/i);
  });

  it("flags a `## Done when` section containing decompose even without after/once/first", () => {
    const body = "## Done when\nDecompose into independently shippable child issues.";
    expect(nonActionableReason(makeIssue({ body }))).toMatch(/decompos/i);
  });

  it("flags a `### Done when` heading and inline `## Done when:` containing decompose", () => {
    expect(
      nonActionableReason(makeIssue({ body: "### Done when\r\nDecompose into 3 PRs.\r\n" }))
    ).toMatch(/decompos/i);
    expect(
      nonActionableReason(makeIssue({ body: "## Done when: Decompose into slices." }))
    ).toMatch(/decompos/i);
  });

  it("flags a decompose prerequisite phrase outside `## Done when` (after / once / first)", () => {
    expect(
      nonActionableReason(makeIssue({ body: "Decompose once the API contract is settled." }))
    ).toMatch(/decompos/i);
    expect(
      nonActionableReason(makeIssue({ body: "Run `/decompose` first before claiming." }))
    ).toMatch(/decompos/i);
    expect(
      nonActionableReason(makeIssue({ body: "DECOMPOSE THIS EPIC AFTER THE RFC LANDS." }))
    ).toMatch(/decompos/i);
  });

  it("flags an issue with an `## Open questions before any build` heading (#12760 shape)", () => {
    const body = [
      "## Proposal",
      "Build a suggested-table engine and surface it in the host stand.",
      "",
      "## Open questions before any build",
      "",
      "- How does table assignment work today?",
      "- What does `proposal-engine.ts` already do?",
    ].join("\n");
    expect(nonActionableReason(makeIssue({ body }))).toMatch(/open questions before any build/i);
  });

  it("matches `Open questions before any build` across heading levels and casing", () => {
    expect(
      nonActionableReason(makeIssue({ body: "### OPEN QUESTIONS BEFORE ANY BUILD\r\n- Q1" }))
    ).toMatch(/open questions before any build/i);
    expect(
      nonActionableReason(makeIssue({ body: "# Open Questions Before Any Build\n- Q1" }))
    ).toMatch(/open questions before any build/i);
  });

  it("does not flag casual mentions of decompose outside a prerequisite or `## Done when`", () => {
    const body = [
      "## Summary",
      "Refactor the booking handler to decompose the 400-line function into smaller pure helpers.",
      "",
      "## Done when",
      "All unit tests pass and typecheck is green.",
      "",
      "## Notes",
      "Decompose the validator module into schema + formatter.",
    ].join("\n");
    expect(nonActionableReason(makeIssue({ body }))).toBeNull();
  });

  it("does not flag a normal settled `## Open questions` heading", () => {
    const body = [
      "## Scope",
      "Add keyboard shortcuts to the timeline.",
      "",
      "## Open questions",
      "All settled in review comments — proceed with the table above.",
    ].join("\n");
    expect(nonActionableReason(makeIssue({ body }))).toBeNull();
  });

  it("does not flag prose merely mentioning 'open questions before any build' without a heading", () => {
    const body =
      "Ensure the linter checks whether an issue has an 'open questions before any build' heading.";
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
    const undecomposedProposal = makeIssue({
      number: 4,
      body: "## Done when\nDecompose after the open decisions are answered.",
    });
    const openQuestionsProposal = makeIssue({
      number: 5,
      body: "## Open questions before any build\n- Which slice first?",
    });

    const result = filterActionableReady([
      actionableIssue,
      trackingIssue,
      deferredPrecondition,
      undecomposedProposal,
      openQuestionsProposal,
    ]);

    expect(result.actionable).toEqual([actionableIssue]);
    expect(result.skipped).toEqual([
      { issue: trackingIssue, reason: "carries 'tracking' label" },
      { issue: deferredPrecondition, reason: "body states an unmet precondition" },
      { issue: undecomposedProposal, reason: "body requires decomposition before implementation" },
      { issue: openQuestionsProposal, reason: "body has open questions before any build" },
    ]);
  });

  it("returns an empty actionable list and no skips for no input", () => {
    expect(filterActionableReady([])).toEqual({ actionable: [], skipped: [] });
    expect(filterActionableReady(undefined)).toEqual({ actionable: [], skipped: [] });
  });
});
