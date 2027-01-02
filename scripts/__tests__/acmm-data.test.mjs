/**
 * The daily ACMM audit keeps its generated files on the metrics-data branch
 * (#15791). acmm-data.mjs copies them between that checkout and the paths the
 * audit and the marketing build read.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { durableManifest } from "../metrics-store.mjs";
import { ACMM_FILES, restoreAcmmData, saveAcmmData, workLogDue } from "../acmm-data.mjs";

const STATE = ".claude/acmm/state.json";
const METRICS = "apps/marketing/public/metrics.json";

let root;
const put = (path, value) => {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, typeof value === "string" ? value : JSON.stringify(value));
};
const get = (path) => JSON.parse(readFileSync(join(root, path), "utf8"));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "acmm-data-"));
  mkdirSync(join(root, ".metrics-data"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("ACMM_FILES", () => {
  it("covers the ledger and every published ACMM snapshot", () => {
    expect(ACMM_FILES.map((f) => f.path).sort()).toEqual(
      [
        STATE,
        METRICS,
        "apps/marketing/public/acmm-report.json",
        "apps/marketing/public/ai-health-trends.json",
        "apps/marketing/public/sensor-report.json",
      ].sort()
    );
  });
});

describe("restoreAcmmData", () => {
  it("overwrites the committed copy with the data-branch copy", () => {
    put(METRICS, { level: 1 });
    put(".metrics-data/acmm/metrics.json", { level: 5 });

    restoreAcmmData({ root });

    expect(get(METRICS)).toEqual({ level: 5 });
  });

  it("keeps the committed copy of a file the branch does not hold yet", () => {
    put(METRICS, { level: 1 });

    restoreAcmmData({ root });

    expect(get(METRICS)).toEqual({ level: 1 });
  });

  it("takes levelCap and honestAuditNote from main, where people edit them", () => {
    put(STATE, { currentLevel: 4, levelCap: 4 });
    put(".metrics-data/acmm/state.json", {
      currentLevel: 5,
      honestAuditNote: "old",
      issuesCreated: { a: 1 },
    });

    restoreAcmmData({ root });

    expect(get(STATE)).toEqual({ currentLevel: 5, levelCap: 4, issuesCreated: { a: 1 } });
  });

  it("refuses a branch file that is not JSON and copies nothing", () => {
    put(METRICS, { level: 1 });
    put(".metrics-data/acmm/metrics.json", { level: 5 });
    put(".metrics-data/acmm/sensor-report.json", "<<<<<<< HEAD");

    expect(() => restoreAcmmData({ root })).toThrow(/sensor-report\.json/);
    expect(get(METRICS)).toEqual({ level: 1 });
  });

  it("fails when metrics-data is not checked out", () => {
    rmSync(join(root, ".metrics-data"), { recursive: true });

    expect(() => restoreAcmmData({ root })).toThrow(/metrics-data\.mjs pull/);
  });
});

describe("saveAcmmData", () => {
  it("copies the generated files into the data checkout", () => {
    put(STATE, { currentLevel: 5 });
    put(METRICS, { level: 5 });

    saveAcmmData({ root });

    expect(get(".metrics-data/acmm/state.json")).toEqual({ currentLevel: 5 });
    expect(get(".metrics-data/acmm/metrics.json")).toEqual({ level: 5 });
    expect(existsSync(join(root, ".metrics-data/acmm/acmm-report.json"))).toBe(false);
  });

  it("fails when metrics-data is not checked out", () => {
    rmSync(join(root, ".metrics-data"), { recursive: true });

    expect(() => saveAcmmData({ root })).toThrow(/metrics-data\.mjs pull/);
  });
});

describe("workLogDue", () => {
  const now = Date.parse("2027-01-15T00:00:00Z");
  const log = (date) => `# Log\n\nLast successful collection: ${date}\n`;

  it("is not due while the committed log is under 14 days old", () => {
    expect(workLogDue(log("2027-01-02T00:00:00Z"), now)).toBe(false);
  });

  it("is due at 14 days, well inside the 30-day ACMM freshness limit", () => {
    expect(workLogDue(log("2027-01-01T00:00:00Z"), now)).toBe(true);
  });

  it("is due when the committed log has no collection date", () => {
    expect(workLogDue("# Log\n", now)).toBe(true);
  });
});

describe("no routine PRs a file that metrics-data owns", () => {
  it("keeps the ACMM files out of the durable manifest", () => {
    const owned = ACMM_FILES.map((f) => f.path);
    expect(durableManifest().filter((path) => owned.includes(path))).toEqual([]);
  });
});
