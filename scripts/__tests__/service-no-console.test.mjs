import { describe, expect, it } from "vitest";
import { dirname, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Service logging goes through the shared logger only (ADR-062, #12087).
 * `no-console` must stay `error`, with no `allow` list, for every non-test
 * source file of the three services and `packages/service-bootstrap`.
 *
 * Resolves each package's own flat config (the one `pnpm lint` uses) and
 * inspects the computed rule for a representative source and test file, so a
 * downgraded rule, a re-added `allow`, or a shrunken glob fails here.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PACKAGES = [
  "services/agent",
  "services/reservations",
  "services/users",
  "packages/service-bootstrap",
];

// eslint is a dependency of @mbe/config, not of scripts/: run its CLI.
const ESLINT_BIN = join(ROOT, "packages/config/node_modules/eslint/bin/eslint.js");

async function noConsoleFor(pkg, relativeFile) {
  const cwd = join(ROOT, pkg);
  const out = execFileSync(process.execPath, [ESLINT_BIN, "--print-config", relativeFile], {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(out).rules["no-console"];
}

describe("service no-console pin (ADR-062)", () => {
  for (const pkg of PACKAGES) {
    it(`${pkg}: no-console is a bare error for nested source files`, async () => {
      for (const file of ["src/pin-fixture.ts", "src/routes/nested/pin-fixture.ts"]) {
        const rule = await noConsoleFor(pkg, file);
        // Severity error and no real console method allowed.
        expect(rule, `${pkg}/${file}`).toEqual([2, { allow: ["__none__"] }]);
      }
    });

    it(`${pkg}: carries no no-console suppressions (every call moved to the logger)`, () => {
      const file = join(ROOT, pkg, "eslint-suppressions.json");
      // Other rules (e.g. ADR-068 promise debt) may be suppressed; no-console may not.
      if (!existsSync(file)) return;
      const entries = Object.values(JSON.parse(readFileSync(file, "utf8")));
      expect(
        entries.filter((rules) => "no-console" in rules),
        pkg
      ).toEqual([]);
    });

    it(`${pkg}: test files may still use console`, async () => {
      for (const file of ["src/pin-fixture.test.ts", "src/routes/pin-fixture.spec.ts"]) {
        const rule = await noConsoleFor(pkg, file);
        expect(rule, `${pkg}/${file}`).not.toEqual([2, { allow: ["__none__"] }]);
      }
    });
  }
});
