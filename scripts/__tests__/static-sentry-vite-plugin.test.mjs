import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");

/**
 * All four Vite apps keep sentryVitePlugin strictly for deterministic debug-ID
 * injection inside Vite's bundle pipeline (ADR-077). Upload and `dist/**\/*.map`
 * deletion run post-build in `scripts/upload-sentry-sourcemaps.mjs` so
 * `vite build` produces an identical `dist/` tree whether `SENTRY_AUTH_TOKEN`
 * is set or unset.
 */
const VITE_APPS = ["gen", "marketing", "hospitality", "rialto-web"];

function sentryPluginCall(source) {
  const start = source.indexOf("sentryVitePlugin({");
  if (start === -1) return null;
  const open = source.indexOf("(", start);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "(") depth += 1;
    if (source[i] === ")") depth -= 1;
    if (depth === 0) {
      return source
        .slice(start, i + 1)
        .split("\n")
        .filter((line) => !/^\s*\/\//.test(line))
        .join("\n");
    }
  }
  return null;
}

describe("sentryVitePlugin is decoupled from upload and map deletion (ADR-077)", () => {
  it.each(VITE_APPS)("apps/%s/vite.config.ts only injects debug IDs during vite build", (app) => {
    const source = readFileSync(resolve(ROOT, `apps/${app}/vite.config.ts`), "utf8");
    const call = sentryPluginCall(source);
    expect(call, `apps/${app}/vite.config.ts has no sentryVitePlugin call`).not.toBeNull();
    expect(call).toContain("upload: false");
    expect(call).toContain("delete: false");
    expect(call).toContain("create: false");
    expect(call).toContain("finalize: false");
    expect(call).toContain("setCommits: false");
    expect(call).toContain("inject: false");
    expect(call).not.toContain("SENTRY_AUTH_TOKEN");
    expect(call).not.toContain("SENTRY_ORG");
    expect(call).not.toContain("SENTRY_PROJECT");
    expect(call).not.toContain("filesToDeleteAfterUpload");
    expect(source).toContain('sourcemap: "hidden"');
  });
});
