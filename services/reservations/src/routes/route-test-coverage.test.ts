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
const LOCAL_IMPORT_RE = /from\s+["']\.\/([a-zA-Z0-9._-]+)\.js["']/g;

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

/**
 * Same fitness guard, one hop out (mbe-hourly-fix, #replayed-contact-test-gap):
 * `replayed-contact.ts` shipped alongside `public-reservations.ts` and
 * `public-holds.ts` (#15066) with no `.test.ts`, even though every route
 * plugin file above gets one. A route plugin's own same-directory helper is
 * on the same critical path as the plugin that imports it, so it needs the
 * same guard: a future helper that skips its test now fails the ordinary
 * `test` job instead of sitting unnoticed.
 */
function routeImportedHelperFiles(): string[] {
  const plugins = new Set(routePluginFiles());
  const helpers = new Set<string>();
  for (const plugin of plugins) {
    const content = readFileSync(join(routesDir, plugin), "utf8");
    for (const match of content.matchAll(LOCAL_IMPORT_RE)) {
      const helper = `${match[1]}.ts`;
      if (!plugins.has(helper) && existsSync(join(routesDir, helper))) {
        helpers.add(helper);
      }
    }
  }
  return [...helpers];
}

describe("every route plugin's own helper file has a matching test file", () => {
  it.each(routeImportedHelperFiles())("%s has a sibling .test.ts", (file) => {
    const testFile = join(routesDir, file.replace(/\.ts$/, ".test.ts"));
    expect(existsSync(testFile), `expected ${file.replace(/\.ts$/, ".test.ts")} to exist`).toBe(
      true
    );
  });
});
