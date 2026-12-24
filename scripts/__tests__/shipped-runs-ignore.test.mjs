import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { shippedRunDirs } from "../lib/shipped-runs.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const IGNORE_PATH = path.join(ROOT, ".ignore");
const ANCHORED_RUN_ENTRY = /^\/(docs\/(?:features|fixes)\/[^/]+)\/$/;

function parseIgnoreEntries(content) {
  return content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
}

function trackedRunFiles() {
  return execFileSync("git", ["ls-files", "docs/features", "docs/fixes"], {
    cwd: ROOT,
    encoding: "utf8",
  })
    .split("\n")
    .filter(Boolean);
}

describe(".ignore shipped pipeline runs (#13279)", () => {
  it("exists at repo root and excludes only anchored shipped run directories", () => {
    expect(fs.existsSync(IGNORE_PATH)).toBe(true);

    const entries = parseIgnoreEntries(fs.readFileSync(IGNORE_PATH, "utf8"));
    expect(entries.length).toBeGreaterThan(0);
    expect(new Set(entries).size).toBe(entries.length);

    const shipped = new Set(shippedRunDirs(trackedRunFiles()));
    expect(shipped.size).toBeGreaterThan(0);

    for (const entry of entries) {
      const match = entry.match(ANCHORED_RUN_ENTRY);
      expect(match, `expected anchored run path, got: ${entry}`).not.toBeNull();
      expect(
        shipped.has(match[1]),
        `${entry} is not a shipped run (missing retro.md) — live runs must stay searchable`
      ).toBe(true);
    }
  });

  it("never excludes live runs (runs without retro.md)", () => {
    const entries = parseIgnoreEntries(fs.readFileSync(IGNORE_PATH, "utf8"));
    const ignoredDirs = new Set(entries.map((e) => e.replace(/^\/|\/$/g, "")));
    const tracked = trackedRunFiles();
    const runDirs = new Set(
      tracked.map((f) => f.match(/^(docs\/(?:features|fixes)\/[^/]+)\//)?.[1]).filter(Boolean)
    );
    const shipped = new Set(shippedRunDirs(tracked));
    const liveDirs = [...runDirs].filter((dir) => !shipped.has(dir));

    expect(liveDirs.length).toBeGreaterThan(0);
    for (const liveDir of liveDirs) {
      expect(ignoredDirs.has(liveDir), `live run must stay searchable: ${liveDir}`).toBe(false);
    }
  });
});
