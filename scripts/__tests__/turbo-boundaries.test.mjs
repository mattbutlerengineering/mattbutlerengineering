import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { resolveWorkspaceBin } from "../lib/workspace-bin.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

/**
 * ADR-077 rule 8 / #13725: `turbo boundaries` must stay clean. A new import
 * that leaves its package, or a package that is not a declared dependency,
 * fails here unless it carries an explicit `// @boundaries-ignore` comment
 * (the tracked allowlist of pre-existing cases pending extraction).
 */
describe("turbo boundaries", () => {
  it("reports no undeclared cross-package imports", { timeout: 120_000 }, () => {
    const r = spawnSync(resolveWorkspaceBin("turbo", ROOT), ["boundaries"], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, TURBO_TELEMETRY_DISABLED: "1" },
    });
    expect(r.stdout + r.stderr).toMatch(/no issues found/);
    expect(r.status).toBe(0);
  });
});
