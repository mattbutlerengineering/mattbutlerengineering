import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Fitness guard (mbe-hourly-fix, #time-waitlist-test-gap): `time-waitlist.ts`
 * shipped (ADR-042, #10480) as the only route plugin in this directory with
 * no `.test.ts`, while every sibling route — including its own public
 * counterpart `public-time-waitlist.ts` — got one. A future route plugin
 * file that skips its test now fails the ordinary `test` job instead of
 * sitting unnoticed.
 */
const routesDir = dirname(fileURLToPath(import.meta.url));

const PLUGIN_EXPORT_RE = /export\s+const\s+\w+\s*:\s*FastifyPluginAsync\b/;

function routePluginFiles(): string[] {
  return readdirSync(routesDir)
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
    .filter((name) => PLUGIN_EXPORT_RE.test(readFileSync(join(routesDir, name), "utf8")));
}

describe("every route plugin file has a matching test file", () => {
  it.each(routePluginFiles())("%s has a sibling .test.ts", (file) => {
    const testFile = join(routesDir, file.replace(/\.ts$/, ".test.ts"));
    expect(existsSync(testFile), `expected ${file.replace(/\.ts$/, ".test.ts")} to exist`).toBe(
      true
    );
  });
});
