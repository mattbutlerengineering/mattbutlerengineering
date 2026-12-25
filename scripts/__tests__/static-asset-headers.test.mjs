/**
 * Workers static assets read response headers from a `_headers` file in the
 * asset directory. Wrangler only warns on `[[headers]]` in wrangler.toml and
 * drops it (#11687), so the direct workers.dev hosts served hashed assets with
 * `max-age=0`. The public domain is unaffected: the edge router sets its own.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
// @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
import topology from "../../infrastructure/worker/routes-config.json" with { type: "json" };

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const appsDir = resolve(root, "apps");
const { hashedAssets } = topology.cacheClasses["static-site"];

const wranglerApps = readdirSync(appsDir).filter((app) =>
  existsSync(resolve(appsDir, app, "wrangler.toml"))
);

describe("static asset cache headers (#11687)", () => {
  it.each(wranglerApps)("apps/%s/wrangler.toml has no [[headers]] block", (app) => {
    const toml = readFileSync(resolve(appsDir, app, "wrangler.toml"), "utf8");

    expect(toml).not.toMatch(/^\s*\[\[?headers[.\]]/m);
  });

  // Vite copies public/ into dist/, the asset directory of both Workers.
  it.each(["marketing", "rialto-web"])(
    "apps/%s marks hashed assets immutable in public/_headers",
    (app) => {
      const file = resolve(appsDir, app, "public/_headers");
      const rules = existsSync(file) ? readFileSync(file, "utf8") : "";

      expect(rules).toContain(`/assets/*\n  Cache-Control: ${hashedAssets}\n`);
    }
  );
});
