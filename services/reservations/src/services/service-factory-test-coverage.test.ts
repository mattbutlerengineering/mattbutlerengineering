import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Fitness guard (mbe-hourly-fix): `sweep-timer.ts` and
 * `availability-snapshot-shared.ts` each shipped a `create*` factory with
 * non-trivial runtime logic (an overlap guard, a concurrency limiter) and no
 * test anywhere, direct or indirect. Mirrors `route-test-coverage.test.ts`'s
 * guard for route plugins: a future `create*` factory that skips its test
 * now fails the ordinary `test` job instead of sitting unnoticed.
 */
const servicesDir = dirname(fileURLToPath(import.meta.url));

const FACTORY_EXPORT_RE = /^export function create[A-Z]\w*\(/m;

function factoryFiles(): string[] {
  return readdirSync(servicesDir)
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
    .filter((name) => FACTORY_EXPORT_RE.test(readFileSync(join(servicesDir, name), "utf8")));
}

describe("every create* factory file has a matching test file", () => {
  it.each(factoryFiles())("%s has a sibling .test.ts", (file) => {
    const testFile = join(servicesDir, file.replace(/\.ts$/, ".test.ts"));
    expect(existsSync(testFile), `expected ${file.replace(/\.ts$/, ".test.ts")} to exist`).toBe(
      true
    );
  });
});
