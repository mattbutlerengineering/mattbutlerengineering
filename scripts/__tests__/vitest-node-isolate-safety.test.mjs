import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");

/**
 * `@mbe/config/vitest/node` packages audited leak-free and opted into
 * `isolate: false` via `extend: { test: { isolate: false } }` (mbe-hourly-fix,
 * measured on packages/types: 4.21s -> 1.23s test duration, the "Isolate"
 * footer's own ~1.36s estimate). Unlike the react preset's `nodeIsolate`,
 * the plain node preset needs no dom/node project split, so the escape hatch
 * is the existing `extend` passthrough — no preset code change. Add an entry
 * here only after confirming the package has none of the leak patterns below
 * (`hasUnsafeIsolatePattern`); this list is deliberately not "every eligible
 * package" (unaudited ones stay on the safe default).
 */
const SAFE_ISOLATE_OFF_PACKAGES = [
  "packages/types",
  "packages/availability",
  "tools/route-contract",
  "packages/gh-client",
  "packages/cancellation-policy",
  "packages/database",
  "packages/site-nav",
  "packages/sentry",
];

function listTestFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist") continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listTestFiles(full));
    else if (/\.test\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

/**
 * The two leak classes `packages/config/vitest/react.js`'s `nodeIsolate`
 * escape hatch already names in its own doc comment (hospitality's
 * `no-module-scope-timezone` and `no-unrestored-fake-timers` guards): with
 * `isolate: false`, vitest reuses one worker across a project's test files,
 * so either pattern survives past the file that set it instead of resetting.
 */
export function hasUnsafeIsolatePattern(source) {
  const unrestoredFakeTimers =
    /vi\.useFakeTimers\(/.test(source) && !/vi\.useRealTimers\(/.test(source);
  const moduleScopeEnvMutation = /^process\.env\.[A-Za-z_]\w*\s*=/m.test(source);
  return unrestoredFakeTimers || moduleScopeEnvMutation;
}

describe("hasUnsafeIsolatePattern", () => {
  it("flags an unrestored fake timer", () => {
    expect(hasUnsafeIsolatePattern("vi.useFakeTimers();\n")).toBe(true);
  });

  it("allows a fake timer the file also restores", () => {
    expect(hasUnsafeIsolatePattern("vi.useFakeTimers();\nvi.useRealTimers();\n")).toBe(false);
  });

  it("flags a module-scope env mutation", () => {
    expect(hasUnsafeIsolatePattern('process.env.TZ = "UTC";\n')).toBe(true);
  });

  it("allows plain test code with neither pattern", () => {
    expect(hasUnsafeIsolatePattern('it("works", () => { expect(1).toBe(1); });\n')).toBe(false);
  });
});

describe("vitest isolate:false opt-outs on the node preset stay leak-free", () => {
  it.each(SAFE_ISOLATE_OFF_PACKAGES)("%s", (pkg) => {
    const dir = resolve(ROOT, pkg);
    const configSrc = readFileSync(join(dir, "vitest.config.ts"), "utf8");
    expect(configSrc).toMatch(/isolate:\s*false/);

    for (const file of listTestFiles(join(dir, "src"))) {
      expect(hasUnsafeIsolatePattern(readFileSync(file, "utf8")), file).toBe(false);
    }
  });
});
