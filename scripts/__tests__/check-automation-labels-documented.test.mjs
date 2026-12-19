import { describe, it, expect } from "vitest";
import {
  extractLabelLiterals,
  findUndocumentedAutomationLabels,
} from "../check-automation-labels-documented.mjs";

/**
 * claude-md-sync.yml applies the `claude-md-sync` label, but
 * docs/claude-reference.md's label tables never got a row for it — the
 * class of drift this check now catches.
 */
describe("extractLabelLiterals", () => {
  it("extracts a single --label literal", () => {
    expect(extractLabelLiterals('--label "claude-md-sync"')).toEqual(["claude-md-sync"]);
  });

  it("splits a comma-joined --label literal into separate labels", () => {
    expect(extractLabelLiterals('--label "ci-fix,blocking"')).toEqual(["blocking", "ci-fix"]);
  });

  it("skips a shell-variable label reference", () => {
    expect(extractLabelLiterals('--label "$LABEL"')).toEqual([]);
  });

  it("dedupes repeated literals across multiple calls", () => {
    expect(extractLabelLiterals('--label "ci-fix"\n--label "ci-fix"')).toEqual(["ci-fix"]);
  });
});

describe("findUndocumentedAutomationLabels", () => {
  it("flags a label missing from the docs and not baselined", () => {
    const findings = findUndocumentedAutomationLabels({
      labels: ["claude-md-sync"],
      docsContent: "no mention of that label here",
      baseline: [],
    });
    expect(findings).toEqual(["claude-md-sync"]);
  });

  it("does not flag a label the docs mention in backticks", () => {
    const findings = findUndocumentedAutomationLabels({
      labels: ["claude-md-sync"],
      docsContent: "| `claude-md-sync` | ... |",
      baseline: [],
    });
    expect(findings).toEqual([]);
  });

  it("does not flag a baselined label even when undocumented", () => {
    const findings = findUndocumentedAutomationLabels({
      labels: ["ai-audit"],
      docsContent: "no mention of that label here",
      baseline: ["ai-audit"],
    });
    expect(findings).toEqual([]);
  });
});
