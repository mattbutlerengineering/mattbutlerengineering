import { describe, it, expect } from "vitest";
import { resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCRIPTS_CONFIG = resolve(__dirname, "../vitest.config.mjs");

/**
 * #10788: the @mbe/scripts suite is independent static/repo-audit checks, so
 * per-file isolation is pure startup overhead. Scored via the mbe-dev-speed
 * ledger (first post-merge CI run is decisive; revert if flat or worse).
 */
describe("scripts/vitest.config.mjs isolation", () => {
  it("disables per-file isolation", async () => {
    const mod = await import(pathToFileURL(SCRIPTS_CONFIG).href);
    expect(mod.default.test.isolate).toBe(false);
  });
});
