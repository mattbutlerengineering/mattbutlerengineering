/**
 * Pins `scripts/codeql-language-scope.mjs` (#10009): the mapper that decides
 * which CodeQL languages a pull request's diff can have changed the alerts of.
 *
 * Narrowing wrongly would drop a language out of the analysis, so every case
 * the mapper cannot account for widens to the full set.
 */

import { describe, expect, it } from "vitest";
import { ALL_LANGUAGES, languagesForChangedFiles } from "../codeql-language-scope.mjs";

const pr = { event: "pull_request" };

describe("ALL_LANGUAGES", () => {
  it("is the set default setup analysed (#10210)", () => {
    expect(ALL_LANGUAGES).toEqual(["actions", "javascript-typescript", "python"]);
  });
});

describe("languagesForChangedFiles", () => {
  it("narrows a TypeScript-only diff to javascript-typescript", () => {
    const { languages } = languagesForChangedFiles(
      ["apps/hospitality/src/pages/Availability.tsx", "docs/adr/ADR-036.md"],
      pr
    );
    expect(languages).toEqual(["javascript-typescript"]);
  });

  it("keeps javascript-typescript even when the diff holds no JavaScript", () => {
    const { languages } = languagesForChangedFiles(["README.md"], pr);
    expect(languages).toEqual(["javascript-typescript"]);
  });

  it("adds python for a .py path", () => {
    const { languages } = languagesForChangedFiles(["tools/factory/gates.py"], pr);
    expect(languages).toEqual(["javascript-typescript", "python"]);
  });

  it.each(["tools/factory/pyproject.toml", "requirements-dev.txt", "plugins/acmm/conftest.py"])(
    "adds python for the packaging path %s",
    (file) => {
      expect(languagesForChangedFiles([file], pr).languages).toContain("python");
    }
  );

  it("adds actions for a workflow path", () => {
    const { languages } = languagesForChangedFiles([".github/workflows/ci.yml"], pr);
    expect(languages).toEqual(["actions", "javascript-typescript"]);
  });

  it("adds actions for a composite action at any depth", () => {
    expect(
      languagesForChangedFiles([".github/actions/setup-workspace/action.yml"], pr).languages
    ).toContain("actions");
    expect(languagesForChangedFiles(["tools/cli/action.yaml"], pr).languages).toContain("actions");
  });

  it("returns the languages in ALL_LANGUAGES order", () => {
    const { languages } = languagesForChangedFiles(
      ["tools/factory/cli.py", ".github/workflows/ci.yml", "apps/gen/src/main.tsx"],
      pr
    );
    expect(languages).toEqual(ALL_LANGUAGES);
  });

  it("widens when the event is not a pull request", () => {
    const { languages, reason } = languagesForChangedFiles(["README.md"], { event: "schedule" });
    expect(languages).toEqual(ALL_LANGUAGES);
    expect(reason).toMatch(/schedule/);
  });

  it.each([[[]], [null], [undefined], [[" ", ""]]])("widens on the empty file list %j", (files) => {
    expect(languagesForChangedFiles(files, pr).languages).toEqual(ALL_LANGUAGES);
  });

  it("widens when the file list is shorter than the pull request's own count", () => {
    const { languages, reason } = languagesForChangedFiles(["apps/gen/src/main.tsx"], {
      ...pr,
      expectedCount: 2,
    });
    expect(languages).toEqual(ALL_LANGUAGES);
    expect(reason).toMatch(/1 of 2/);
  });

  it("accepts a file list that matches the pull request's own count", () => {
    expect(
      languagesForChangedFiles(["apps/gen/src/main.tsx"], { ...pr, expectedCount: 1 }).languages
    ).toEqual(["javascript-typescript"]);
  });

  // `git diff --name-only` and some API consumers quote a path holding a
  // non-ASCII byte (`"apps/a/src/caf\303\251.tsx"`); such a path cannot be
  // classified, so it is an unaccounted case (#10631).
  it.each(['"tools/factory/caf\\303\\251.py"', "apps/a/src/caf\\303\\251.tsx"])(
    "widens on the quoted or escaped path %s",
    (file) => {
      const { languages, reason } = languagesForChangedFiles([file], pr);
      expect(languages).toEqual(ALL_LANGUAGES);
      expect(reason).toMatch(/quoted or escaped/);
    }
  );

  it.each([
    ".github/workflows/codeql.yml",
    ".github/codeql/codeql-config.yml",
    "scripts/codeql-language-scope.mjs",
  ])("widens when the analysis's own configuration changes: %s", (file) => {
    expect(languagesForChangedFiles([file], pr).languages).toEqual(ALL_LANGUAGES);
  });
});
