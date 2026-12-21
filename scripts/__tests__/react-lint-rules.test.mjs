// #12058 / ADR-060: React hooks and jsx-a11y rules are errors, not warnings.
// Existing violations live in per-app eslint-suppressions.json (bulk
// suppressions, counts only shrink); a new violation fails lint.
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import config from "../../packages/config/eslint/react.js";
import { withTurboProbeLock } from "../lib/turbo-probe-lock.mjs";
import { resolveWorkspaceBin } from "../lib/workspace-bin.mjs";

const severity = (value) => {
  const level = Array.isArray(value) ? value[0] : value;
  return { 0: "off", 1: "warn", 2: "error" }[level] ?? level;
};

// Later config objects win, matching flat-config resolution for non-test sources.
const effectiveRules = config
  .filter((c) => !c.files)
  .reduce((acc, c) => ({ ...acc, ...(c.rules ?? {}) }), {});

const HOOK_RULES = [
  "react-hooks/set-state-in-effect",
  "react-hooks/purity",
  "react-hooks/component-hook-factories",
];

describe("react lint rule levels (ADR-060)", () => {
  it.each(HOOK_RULES)("%s is an error", (rule) => {
    expect(severity(effectiveRules[rule])).toBe("error");
  });

  it("every jsx-a11y recommended rule that is on stays an error (not warn, off or removed)", () => {
    // The plugin is a dependency of @mbe/config, not of the repo root.
    const configDir = join(import.meta.dirname, "../../packages/config");
    const jsxA11y = createRequire(join(configDir, "package.json"))("eslint-plugin-jsx-a11y");
    const recommended = Object.entries(jsxA11y.flatConfigs.recommended.rules).filter(
      ([, v]) => severity(v) === "error"
    );
    expect(recommended.length).toBeGreaterThan(0);
    for (const [rule] of recommended) {
      expect(severity(effectiveRules[rule]), rule).toBe("error");
    }
  });

  it("ADR-060 exists and the config links to it", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(
      join(import.meta.dirname, "../../packages/config/eslint/react.js"),
      "utf8"
    );
    expect(src).toContain("ADR-060");
  });
});

describe("a new violation fails lint in a real app", () => {
  const cwd = join(import.meta.dirname, "../../apps/hospitality");
  // eslint is a dependency of the app, not of the repo root.
  const { ESLint } = createRequire(join(cwd, "package.json"))("eslint");
  const effect = (n) => `useEffect(() => { setN(${n}); }, []);`;
  const source = (effects) => `import { useEffect, useState } from "react";
export function Fixture() {
  const [n, setN] = useState(0);
  ${effects}
  return <div>{n}</div>;
}
`;
  const errorsFor = async (filePath, text) => {
    const [result] = await new ESLint({ cwd }).lintText(text, { filePath: join(cwd, filePath) });
    return result.messages.filter(
      (m) => m.ruleId === "react-hooks/set-state-in-effect" && m.severity === 2
    );
  };

  it("flags setState in an effect at a fresh path", async () => {
    expect(await errorsFor("src/__react-rule-fixture__.tsx", source(effect(1)))).toHaveLength(1);
  }, 60000);

  // Under the turbo probe lock for the whole window the fixture exists: `rel`
  // lives in `apps/hospitality/src`, which `scripts/turbo.json` hashes through
  // `$TURBO_ROOT$/apps/**` and which turbo also folds into `@mbe/hospitality#test`.
  // See the sibling note in `typescript-lint-rules.test.mjs` (#12229).
  it("flags a violation beyond the recorded count in a suppressed file", () => {
    // The Node API does not apply bulk suppressions; the CLI does, from a real file.
    const dir = mkdtempSync(join(tmpdir(), "react-rule-"));
    const rel = "src/__react-rule-suppressed__.tsx";
    const relExceeded = "src/__react-rule-exceeded__.tsx";
    const file = join(cwd, rel);
    const exceededFile = join(cwd, relExceeded);
    const suppressions = join(dir, "eslint-suppressions.json");
    withTurboProbeLock(() => {
      try {
        // Lint both states (at-count and exceeded) in one ESLint CLI startup
        // instead of paying cold startup twice while holding the probe lock.
        writeFileSync(file, source(effect(1)));
        writeFileSync(exceededFile, source(effect(1) + effect(2)));
        writeFileSync(
          suppressions,
          JSON.stringify({
            [rel]: { "react-hooks/set-state-in-effect": { count: 1 } },
            [relExceeded]: { "react-hooks/set-state-in-effect": { count: 1 } },
          })
        );

        const result = spawnSync(
          resolveWorkspaceBin("eslint", cwd),
          [rel, relExceeded, "--suppressions-location", suppressions, "-f", "json"],
          { cwd, encoding: "utf8" }
        );
        const reports = JSON.parse(result.stdout);
        const errorCountFor = (targetPath) => {
          const entry = reports.find((r) => r.filePath === targetPath);
          if (!entry) throw new Error(`ESLint returned no report for ${targetPath}`);
          return entry.messages.filter((m) => m.severity === 2).length;
        };

        expect(errorCountFor(file)).toBe(0);
        // ESLint reports every violation of the rule once the count is exceeded.
        expect(errorCountFor(exceededFile)).toBeGreaterThan(0);
      } finally {
        rmSync(file, { force: true });
        rmSync(exceededFile, { force: true });
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }, 120000);
});
