/**
 * Pins .github/workflows/codeql.yml (#10210): CodeQL advanced setup analyses
 * pull requests plus a weekly run on main, never every push, with the languages
 * default setup analysed (actions, javascript-typescript, python).
 */

import { describe, expect, it } from "vitest";
import { ALL_LANGUAGES } from "../codeql-language-scope.mjs";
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
    expect(ALL_LANGUAGES).toEqual(["actions", "javascript-typescript", "python"]);
  });

  // #10009: the matrix is the languages the diff can have changed the alerts
  // of. The literal in the expression is the fallback a scope job that wrote
  // no output falls back to, so it must stay the full set.
  it("takes its matrix from the scope job, falling back to every language", () => {
    const matrix = workflow.jobs.analyze.strategy.matrix.language;
    expect(matrix).toContain("needs.scope.outputs.languages");
    for (const language of ALL_LANGUAGES) expect(matrix).toContain(`"${language}"`);
    expect(workflow.jobs.analyze.needs).toEqual(["scope"]);
  });

  // #10009: GitHub Actions' default shell is `bash -e {0}`, and `set -uo
  // pipefail` does not clear errexit. An unguarded mapper call would fail the
  // `scope` job, which SKIPS `analyze` -- red, with zero analyses, the exact
  // opposite of widening. `ci.yml`'s dependency-sync scope step guards the
  // same call with `|| SCOPE=all`.
  it("cannot let the mapper's own failure skip the analysis", () => {
    const step = workflow.jobs.scope.steps.find((s) => s.id === "scope");
    // The guard must follow the redirect: `|| true >> "$GITHUB_OUTPUT"`
    // appends nothing, which leaves `languages` empty on every run and kills
    // the scoping silently while a looser assertion still passes.
    expect(step.run).toMatch(
      /codeql-language-scope\.mjs(?:[^\n]*\\\n)*[^\n]*>> "\$GITHUB_OUTPUT" \|\| true/
    );
    expect(workflow.jobs.analyze.if).toBe("${{ !cancelled() }}");
  });

  it("gives the scope job read-only permissions", () => {
    expect(workflow.jobs.scope.permissions).toEqual({
      contents: "read",
      "pull-requests": "read",
    });
  });

  it("grants only the permissions CodeQL needs", () => {
    expect(workflow.jobs.analyze.permissions).toEqual({
      "security-events": "write",
      contents: "read",
      actions: "read",
    });
  });
});
