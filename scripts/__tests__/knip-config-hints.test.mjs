import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * `pnpm check:knip` exits 0 on a knip "configuration hint" (a stale
 * `knip.jsonc` entry, e.g. an `ignoreDependencies` item knip now resolves as
 * used) — only real findings fail the step. A stale entry then sits
 * unnoticed until some later, unrelated fire happens to re-run knip by hand
 * and spot it (#9079, #10153, #10178, #10203, #11534, #13389: the same class,
 * each fixed without a mechanism to stop the next one). `--treat-config-hints
 * -as-errors` makes a hint fail the command, closing the class.
 */
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

describe("knip configuration hints fail the check", () => {
  it("check:knip passes --treat-config-hints-as-errors", () => {
    const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
    expect(pkg.scripts["check:knip"]).toContain("--treat-config-hints-as-errors");
  });

  it("knip.jsonc has no stale entries for knip's own hints to flag", () => {
    // Hints only: `check:knip` fails on findings such as an unused file, and here one
    // can be a fixture that a test in another worker has on disk (#15080).
    const result = spawnSync(
      join(repoRoot, "node_modules", ".bin", "knip"),
      ["--no-exit-code", "--no-progress"],
      { cwd: repoRoot, encoding: "utf8" }
    );

    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(result.stderr).not.toMatch(/Configuration hints/);
  });
});
