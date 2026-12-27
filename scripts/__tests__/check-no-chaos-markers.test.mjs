import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { findChaosMarkers } from "../check-no-chaos-markers.mjs";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "check-no-chaos-markers.mjs");
const roots = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** Builds a throwaway repo root with the given files (path -> text). */
function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), "no-chaos-"));
  roots.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

function run(root, ...flags) {
  const result = spawnSync("node", [SCRIPT, "--root", root, ...flags], { encoding: "utf-8" });
  return { code: result.status, out: `${result.stdout}${result.stderr}` };
}

describe("findChaosMarkers", () => {
  it("flags the scout-todo FIXME, console-error, regression image and lint-violation markers", () => {
    const text = [
      "// FIXME: Chaos Agent synthetic issue. This should be detected by scout mode.",
      'console.error("CHAOS-ERROR: Synthetic bug for #Component");',
      '<img src="https://via.placeholder.com/4000x4000.png?text=CHAOS-REGRESSION" />',
      'const chaosUnusedBinding = "CHAOS-LINT: Chaos Agent synthetic no-unused-vars";',
      "export function Clean() { return null; }",
    ].join("\n");
    expect(findChaosMarkers(text)).toEqual([1, 2, 3, 4]);
  });

  it("is clean on ordinary source with none of the markers", () => {
    expect(findChaosMarkers("export function Clean() {\n  return null;\n}\n")).toEqual([]);
  });
});

describe("check-no-chaos-markers CLI", () => {
  it("fails on a chaos marker left in production source, naming file and line", () => {
    const root = fixture({
      "apps/marketing/src/components/ContactSection.tsx":
        "// FIXME: Chaos Agent synthetic issue. This should be detected by scout mode.\nexport {};\n",
    });
    const result = run(root);
    expect(result.code).toBe(1);
    expect(result.out).toContain("apps/marketing/src/components/ContactSection.tsx:1");
  });

  it("passes clean source", () => {
    const root = fixture({ "apps/marketing/src/clean.tsx": "export {};\n" });
    expect(run(root).code).toBe(0);
  });

  it("ignores the seeder's own catalog, which legitimately holds every marker", () => {
    const root = fixture({
      "packages/agent-core/src/synthetic-bug-seeder.ts": 'const m = "CHAOS-ERROR";\n',
      "packages/agent-core/src/clean.ts": "export {};\n",
    });
    expect(run(root).code).toBe(0);
  });

  it("ignores test files", () => {
    const root = fixture({
      "services/x/src/a.test.ts": '// CHAOS-ERROR\nconsole.log("x");\n',
      "services/x/src/clean.ts": "export {};\n",
    });
    expect(run(root).code).toBe(0);
  });

  it("fails when zero files are scanned", () => {
    const root = fixture({});
    const result = run(root);
    expect(result.code).toBe(1);
    expect(result.out).toContain("scanned 0 files");
  });
});
