import { describe, it, expect, vi, afterEach } from "vitest";
import { resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCRIPTS_CONFIG = resolve(__dirname, "../vitest.config.mjs");

/**
 * The config reads `process.env.CI` when it is imported, so each case imports it under a
 * distinct query string: an ESM module is cached by its full URL, and `vi.resetModules()`
 * does not clear the host's own module registry for a file read this way.
 */
async function reporterWith(ci, tag) {
  if (ci === undefined) vi.stubEnv("CI", undefined);
  else vi.stubEnv("CI", ci);
  const mod = await import(`${pathToFileURL(SCRIPTS_CONFIG).href}?reporter-case=${tag}`);
  return mod.default.test.coverage.reporter;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

/**
 * #10009: the html coverage report is a browsable site of one page per covered source
 * file, and CI reads none of it — `ci.yml`'s coverage artifact upload, its codecov upload
 * and both of its coverage thresholds name `coverage/coverage-final.json` only. Writing it
 * anyway cost 8.7s of this suite's 127.3s cold coverage run (measured per setting with
 * `turbo --force --summarize`).
 */
describe("scripts/vitest.config.mjs coverage reporter", () => {
  it("drops the html report under CI, where nothing reads it", async () => {
    expect(await reporterWith("true", "ci")).toEqual(["text", "json"]);
  });

  it("keeps the html report off CI, where a developer browses it", async () => {
    expect(await reporterWith(undefined, "local")).toEqual(["text", "json", "html"]);
  });

  it("always writes the json report both consumers read", async () => {
    expect(await reporterWith("true", "ci-json")).toContain("json");
    expect(await reporterWith(undefined, "local-json")).toContain("json");
  });
});
