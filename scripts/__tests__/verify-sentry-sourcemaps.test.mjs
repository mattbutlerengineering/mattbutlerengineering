import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { evaluateSentrySourcemaps, readDistFiles } from "../verify-sentry-sourcemaps.mjs";
import { getJob, loadWorkflow } from "../lib/workflow.mjs";

const WORKFLOW = loadWorkflow("deploy-static.yml");

// The assignment sentryVitePlugin prepends to every chunk when it is enabled
// (@sentry/bundler-plugins core getDebugIdSnippet). Only the part the guard
// keys on: the real snippet wraps it in a try/catch whose empty catch would
// trip the AI-antipattern ratchet. The uuid is arbitrary.
const INJECTED = 'e._sentryDebugIdIdentifier="sentry-dbid-0b6d1c1e-3f1a-4a6e-9a1d-2f6c7c1d9e11";';
const PLAIN = 'console.log("hello");\n//# sourceMappingURL=index-abc.js.map\n';

const file = (path, content = "") => ({ path, content });

describe("evaluateSentrySourcemaps", () => {
  it("passes a dist whose chunks are all injected and whose maps are gone", () => {
    const result = evaluateSentrySourcemaps([
      file("index.html", "<html></html>"),
      file("assets/index-abc.js", INJECTED + PLAIN),
      file("assets/vendor-def.js", INJECTED + "export{};"),
      file("assets/index-abc.css", "body{}"),
    ]);
    expect(result).toEqual({ ok: true, checkedChunks: 2, problems: [] });
  });

  it("fails on a chunk without the debug-ID snippet and names it", () => {
    const result = evaluateSentrySourcemaps([
      file("assets/index-abc.js", INJECTED + PLAIN),
      file("assets/lazy-xyz.js", PLAIN),
    ]);
    expect(result.ok).toBe(false);
    expect(result.problems).toEqual([{ kind: "missing-debug-id", path: "assets/lazy-xyz.js" }]);
  });

  it("fails on a source map left anywhere in dist", () => {
    const result = evaluateSentrySourcemaps([
      file("assets/index-abc.js", INJECTED + PLAIN),
      file("assets/index-abc.js.map", "{}"),
      file("sw.js.map", "{}"),
    ]);
    expect(result.ok).toBe(false);
    expect(result.problems).toEqual([
      { kind: "leftover-map", path: "assets/index-abc.js.map" },
      { kind: "leftover-map", path: "sw.js.map" },
    ]);
  });

  it("reports every problem at once, not just the first", () => {
    const result = evaluateSentrySourcemaps([
      file("assets/a.js", PLAIN),
      file("assets/a.js.map", "{}"),
    ]);
    expect(result.problems.map((p) => p.kind)).toEqual(["missing-debug-id", "leftover-map"]);
  });

  it("fails when there are no chunks at all, so a wrong dist path cannot pass", () => {
    const result = evaluateSentrySourcemaps([file("index.html", "<html></html>")]);
    expect(result.ok).toBe(false);
    expect(result.problems).toEqual([{ kind: "no-chunks", path: "assets/" }]);
  });

  it("only requires injection in vite's assets/ chunks, not PWA files at the dist root", () => {
    // vite-plugin-pwa writes registerSW.js and sw.js outside the rollup
    // bundle, after sentryVitePlugin has run, so they can never carry a debug
    // ID. Their maps are still checked by the leftover-map rule.
    const result = evaluateSentrySourcemaps([
      file("assets/index-abc.js", INJECTED),
      file("registerSW.js", "navigator.serviceWorker.register('/sw.js')"),
      file("sw.js", "self.define=1"),
    ]);
    expect(result.ok).toBe(true);
  });
});

describe("readDistFiles", () => {
  let dir;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "verify-sentry-sourcemaps-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("walks the dist tree, returning posix paths relative to it", () => {
    mkdirSync(join(dir, "assets", "nested"), { recursive: true });
    writeFileSync(join(dir, "index.html"), "<html></html>");
    writeFileSync(join(dir, "assets", "index-abc.js"), INJECTED);
    writeFileSync(join(dir, "assets", "nested", "x.js.map"), "{}");

    const files = readDistFiles(dir).sort((a, b) => a.path.localeCompare(b.path));
    expect(files.map((f) => f.path)).toEqual([
      "assets/index-abc.js",
      "assets/nested/x.js.map",
      "index.html",
    ]);
    expect(files[0].content).toBe(INJECTED);
  });

  it("feeds a real fixture dir through the evaluation end to end", () => {
    mkdirSync(join(dir, "assets"), { recursive: true });
    writeFileSync(join(dir, "assets", "ok.js"), INJECTED);
    writeFileSync(join(dir, "assets", "bad.js"), PLAIN);
    writeFileSync(join(dir, "assets", "bad.js.map"), "{}");

    const result = evaluateSentrySourcemaps(readDistFiles(dir));
    expect(result.ok).toBe(false);
    expect(result.problems).toEqual([
      { kind: "missing-debug-id", path: "assets/bad.js" },
      { kind: "leftover-map", path: "assets/bad.js.map" },
    ]);
  });

  it("throws on a dist dir that does not exist", () => {
    expect(() => readDistFiles(join(dir, "nope"))).toThrow();
  });
});

/** Non-comment lines of a step script (bash `#` comments survive YAML parsing, so filter them). */
const codeLines = (step) => (step.run ?? "").split("\n").filter((l) => !/^\s*#/.test(l));

describe("deploy-static.yml runs the guard between each build and its deploy", () => {
  it.each(["marketing", "hospitality", "rialto-web"])("deploy-%s", (app) => {
    const job = getJob(WORKFLOW, `deploy-${app}`);
    expect(job, `job deploy-${app} not found`).not.toBeNull();

    const steps = job.steps;
    const buildIndex = steps.findIndex((s) => s.run?.includes(`pnpm build --filter @mbe/${app}`));
    const uploadIndex = steps.findIndex((s) =>
      codeLines(s).some((line) => {
        const tokens = line.trim().split(/\s+/);
        return (
          tokens.includes("scripts/upload-sentry-sourcemaps.mjs") &&
          tokens.includes(`apps/${app}/dist`)
        );
      })
    );
    const guardIndex = steps.findIndex((s) =>
      codeLines(s).some((line) => {
        const tokens = line.trim().split(/\s+/);
        return (
          tokens.includes("scripts/verify-sentry-sourcemaps.mjs") &&
          tokens.includes(`apps/${app}/dist`)
        );
      })
    );
    // Which version is pinned is wrangler-cli-pin.test.mjs's job, not this one's.
    const deployIndex = steps.findIndex((s) =>
      new RegExp(`wrangler@\\S+ deploy --config apps/${app}/wrangler\\.toml`).test(s.run ?? "")
    );

    expect(buildIndex, `deploy-${app} has no build step`).not.toBe(-1);
    expect(uploadIndex, `deploy-${app} has no upload-sentry-sourcemaps step`).not.toBe(-1);
    expect(guardIndex, `deploy-${app} has no verify-sentry-sourcemaps step`).not.toBe(-1);
    expect(deployIndex, `deploy-${app} has no deploy step`).not.toBe(-1);
    expect(uploadIndex).toBeGreaterThan(buildIndex);
    expect(guardIndex).toBeGreaterThan(uploadIndex);
    expect(guardIndex).toBeLessThan(deployIndex);
    expect(
      codeLines(steps[guardIndex]).some(
        (l) => l.includes("set -o pipefail") || l.includes("set -euo pipefail")
      )
    ).toBe(true);
  });
});
