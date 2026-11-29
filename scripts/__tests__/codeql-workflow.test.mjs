/**
 * Pins .github/workflows/codeql.yml (#10210): CodeQL advanced setup analyses
 * pull requests plus a weekly run on main, never every push, with the languages
 * default setup analysed (actions, javascript-typescript, python).
 */

import { describe, expect, it } from "vitest";
import { loadWorkflow } from "../lib/workflow.mjs";

const workflow = loadWorkflow("codeql.yml");

describe("codeql.yml", () => {
  it("has no push trigger", () => {
    expect(workflow.on.push).toBeUndefined();
  });

  it("runs on pull requests to main and on a weekly schedule", () => {
    expect(workflow.on.pull_request.branches).toEqual(["main"]);
    expect(workflow.on.schedule).toHaveLength(1);
    expect(workflow.on.schedule[0].cron).toMatch(/^\d+ \d+ \* \* \d$/);
  });

  it("analyses the languages default setup analysed", () => {
    expect(workflow.jobs.analyze.strategy.matrix.language).toEqual([
      "actions",
      "javascript-typescript",
      "python",
    ]);
  });

  it("grants only the permissions CodeQL needs", () => {
    expect(workflow.jobs.analyze.permissions).toEqual({
      "security-events": "write",
      contents: "read",
      actions: "read",
    });
  });
});
