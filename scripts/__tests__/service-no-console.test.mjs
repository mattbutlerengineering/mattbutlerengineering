import { describe, expect, it } from "vitest";
import { dirname, join, resolve } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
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

// eslint is a dependency of @mbe/config, not of scripts/.
const { ESLint } = createRequire(join(ROOT, "packages/config/package.json"))("eslint");

// `--print-config <file>` is `calculateConfigForFile(<file>)` behind a CLI
// boot, and this file inspects four files per package: booting the CLI 16
// times cost 8.9 s of every `Test (Node 22, rest)` leg, against 0.5 s for four
// in-process resolvers (#10009). One resolver per package, because flat-config
// discovery is keyed on `cwd`; no per-file result is memoized, so every file is
// still resolved against that package's own config. (The config file itself is
// read once per process either way — Node's ESM cache pinned it for the CLI
// boots too — so this caches a resolver, not an answer.)
const resolvers = new Map();
function resolverFor(pkg) {
  if (!resolvers.has(pkg)) resolvers.set(pkg, new ESLint({ cwd: join(ROOT, pkg) }));
  return resolvers.get(pkg);
}

async function noConsoleFor(pkg, relativeFile) {
  const config = await resolverFor(pkg).calculateConfigForFile(relativeFile);
  return config.rules["no-console"];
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
