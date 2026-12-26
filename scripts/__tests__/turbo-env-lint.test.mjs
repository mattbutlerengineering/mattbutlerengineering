import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { resolveWorkspaceBin } from "../lib/workspace-bin.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const RULE_ID = "turbo/no-undeclared-env-vars";

function printConfig(filename = "scripts/__turbo-env-lint-probe__.mjs") {
  const result = spawnSync(resolveWorkspaceBin("eslint", ROOT), ["--print-config", filename], {
    cwd: ROOT,
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  expect(result.status).toBe(0);
  return JSON.parse(result.stdout);
}

function lintSnippet(code, filename = "scripts/__turbo-env-lint-probe__.mjs") {
  const result = spawnSync(
    resolveWorkspaceBin("eslint", ROOT),
    ["--stdin", "--stdin-filename", filename, "--format", "json"],
    {
      cwd: ROOT,
      input: code,
      encoding: "utf8",
    }
  );
  if (result.error) throw result.error;
  const parsed = JSON.parse(result.stdout);
  return {
    status: result.status,
    messages: parsed[0]?.messages ?? [],
  };
}

/**
 * ADR-077 rule 8 / #13725: root eslint.config.js enforces
 * `turbo/no-undeclared-env-vars` at `"error"` with an exact anchored allowlist
 * for pre-existing standalone CLI env reads so new undeclared reads fail lint
 * without widening turbo.json globalEnv/globalPassThroughEnv.
 */
describe("turbo/no-undeclared-env-vars enforcement", () => {
  it("configures turbo/no-undeclared-env-vars at error severity with exact anchored allowList", () => {
    const config = printConfig();
    const setting = config.rules?.[RULE_ID];
    expect(Array.isArray(setting)).toBe(true);
    // ESLint normalizes rule severity to numeric 2 ("error") in --print-config.
    expect(setting[0]).toBe(2);
    const allowList = setting[1]?.allowList ?? [];
    expect(allowList.length).toBeGreaterThan(0);
    for (const pattern of allowList) {
      expect(pattern).toMatch(/^\^[A-Za-z0-9_]+\$$/);
    }
    expect(allowList).toEqual([...allowList].sort());
  });

  it("fails ESLint with severity 2 on an undeclared env read", { timeout: 60_000 }, () => {
    const { status, messages } = lintSnippet(
      "export const probe = process.env.UNDECLARED_TURBO_PROBE_VAR;\n"
    );
    expect(status).toBe(1);
    const hits = messages.filter((m) => m.ruleId === RULE_ID);
    expect(hits).toHaveLength(1);
    expect(hits[0].severity).toBe(2);
    expect(hits[0].message).toContain("UNDECLARED_TURBO_PROBE_VAR");
  });

  it("fails ESLint on partial matches of allowlisted names", { timeout: 60_000 }, () => {
    const { status, messages } = lintSnippet("export const probe = process.env.HOME_EXTRA;\n");
    expect(status).toBe(1);
    const hits = messages.filter((m) => m.ruleId === RULE_ID);
    expect(hits).toHaveLength(1);
    expect(hits[0].severity).toBe(2);
  });

  it("passes ESLint cleanly on declared and allowlisted env reads", { timeout: 60_000 }, () => {
    const { status, messages } = lintSnippet(
      "export const declared = process.env.CI;\nexport const cli = process.env.GH_TOKEN;\n"
    );
    expect(status).toBe(0);
    expect(messages.filter((m) => m.ruleId === RULE_ID)).toHaveLength(0);
  });
});
