import { describe, it, expect } from "vitest";
import { extractWiredHookScripts, findUndocumentedHooks } from "../check-hooks-documented.mjs";

/**
 * `.claude/settings.json` wires hooks directly; `.claude/hooks/post-edit.sh`
 * dispatches a further set on every Edit/Write/MultiEdit. A script named in
 * either place but never mentioned in a backtick-wrapped instruction-file
 * reference is invisible to anyone reading CLAUDE.md/gotchas.md to learn what
 * actually runs — the class fixed by #13760.
 */
describe("extractWiredHookScripts", () => {
  it("extracts a hook script referenced in a settings.json command string", () => {
    const settings = '"command": "bash \\"$CLAUDE_PROJECT_DIR/.claude/hooks/pre-bash-guard.sh\\""';
    expect(extractWiredHookScripts(settings, "")).toEqual(["pre-bash-guard.sh"]);
  });

  it("extracts a hook script dispatched from post-edit.sh", () => {
    const postEdit = 'bash "$PROJECT_DIR/.claude/hooks/check-changeset.sh" "$FILE"';
    expect(extractWiredHookScripts("", postEdit)).toEqual(["check-changeset.sh"]);
  });

  it("dedupes a script referenced from both files and sorts the result", () => {
    const settings = ".claude/hooks/verify-push-sha.sh";
    const postEdit = ".claude/hooks/check-changeset.sh .claude/hooks/verify-push-sha.sh";
    expect(extractWiredHookScripts(settings, postEdit)).toEqual([
      "check-changeset.sh",
      "verify-push-sha.sh",
    ]);
  });
});

describe("findUndocumentedHooks", () => {
  it("flags a wired hook missing from the docs and not baselined", () => {
    const findings = findUndocumentedHooks({
      scripts: ["pre-bash-guard.sh"],
      docsContent: "no mention of that hook here",
      baseline: [],
    });
    expect(findings).toEqual(["pre-bash-guard.sh"]);
  });

  it("does not flag a hook the docs mention in backticks", () => {
    const findings = findUndocumentedHooks({
      scripts: ["pre-bash-guard.sh"],
      docsContent: "the `pre-bash-guard.sh` hook blocks on ...",
      baseline: [],
    });
    expect(findings).toEqual([]);
  });

  it("flags a hook named in plain prose between two separate code spans", () => {
    const findings = findUndocumentedHooks({
      scripts: ["new-hook.sh"],
      docsContent: "`foo` new-hook.sh `bar`",
      baseline: [],
    });
    expect(findings).toEqual(["new-hook.sh"]);
  });

  it("does not flag a baselined hook even when undocumented", () => {
    const findings = findUndocumentedHooks({
      scripts: ["hook-input.mjs"],
      docsContent: "no mention of that hook here",
      baseline: ["hook-input.mjs"],
    });
    expect(findings).toEqual([]);
  });
});
