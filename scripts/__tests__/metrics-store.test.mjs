import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  appendFileSync,
  mkdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  METRICS,
  read,
  append,
  previousEntry,
  write,
  readWeekly,
  writeWeekly,
  resolvePath,
  resolveWeeklyPath,
  metricsDir,
  dataManifest,
  REPO_LOCATED,
  DATA_DIRNAME,
  resolveDataFile,
} from "../metrics-store.mjs";

const SCRIPTS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// ---------------------------------------------------------------------------
// Data branch location — telemetry lives on the `metrics-data` branch,
// checked out at <root>/.metrics-data; CI gate inputs stay on main.
// ---------------------------------------------------------------------------

describe("data branch location", () => {
  let root;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "mstore-data-"));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("fails loudly, with the pull command, when telemetry is asked for without a data checkout", () => {
    const pull = /node scripts\/metrics-data\.mjs pull/;
    expect(() => resolvePath("queue-telemetry", { root })).toThrow(pull);
    expect(() => resolveWeeklyPath("process-metrics", { root })).toThrow(pull);
    expect(() => resolveDataFile("production-health", { root })).toThrow(pull);
    expect(() => read("queue-telemetry", { root })).toThrow(pull);
    expect(() => append("queue-telemetry", { n: 1 }, { root })).toThrow(pull);
    expect(readdirSync(root)).not.toContain("metrics");
  });

  it("still resolves gate inputs and snapshots under metrics/ without a data checkout", () => {
    for (const name of [...REPO_LOCATED, "sensor-report"]) {
      expect(resolvePath(name, { root })).toBe(join(root, "metrics", METRICS[name].file));
    }
  });

  it("resolves telemetry into the data checkout once it exists", () => {
    mkdirSync(join(root, DATA_DIRNAME));
    expect(resolvePath("queue-telemetry", { root })).toBe(
      join(root, DATA_DIRNAME, "queue-telemetry.jsonl")
    );
    expect(resolveWeeklyPath("process-metrics", { root })).toBe(
      join(root, DATA_DIRNAME, "process-metrics-weekly.json")
    );
  });

  it("keeps CI gate inputs and non-durable snapshots on main", () => {
    mkdirSync(join(root, DATA_DIRNAME));
    for (const name of [...REPO_LOCATED, "sensor-report"]) {
      expect(resolvePath(name, { root })).toBe(join(root, "metrics", METRICS[name].file));
    }
  });

  it("routes read, write and append through the data checkout too", () => {
    mkdirSync(join(root, DATA_DIRNAME));
    append("queue-telemetry", { n: 1 }, { root });
    write("review-burden", [{ v: 1 }], { root });
    expect(readFileSync(join(root, DATA_DIRNAME, "queue-telemetry.jsonl"), "utf-8")).toBe(
      '{"n":1}\n'
    );
    expect(read("review-burden", { root })).toEqual([{ v: 1 }]);
    expect(readdirSync(root)).not.toContain("metrics");
  });

  it("resolves files outside the registry (EXTERNAL) into the data checkout", () => {
    mkdirSync(join(root, DATA_DIRNAME));
    expect(resolveDataFile("production-health", { root })).toBe(
      join(root, DATA_DIRNAME, "production-health")
    );
    expect(resolveDataFile("eval-reports.jsonl", { root })).toBe(
      join(root, DATA_DIRNAME, "eval-reports.jsonl")
    );
  });

  it("keeps the ui-quality loop state on main, where its routine branch commits it", () => {
    for (const name of [
      "ui-quality-runs",
      "ui-quality-ratings",
      "ui-quality-calibrations",
      "ui-quality-findings",
    ]) {
      expect(REPO_LOCATED.has(name)).toBe(true);
    }
  });

  it("lists every durable telemetry path, and no gate input or retired file", () => {
    const manifest = dataManifest();
    expect(manifest).toContain("metrics/queue-telemetry.jsonl");
    expect(manifest).toContain("metrics/production-health/");
    expect(manifest).toContain("metrics/eval-reports.jsonl");
    expect(manifest).not.toContain("metrics/ai-antipattern-baselines.json");
    expect(manifest).not.toContain("metrics/ui-quality-ledger.jsonl");
    expect(manifest).not.toContain("metrics/ui-quality-findings.json");
    expect(manifest).not.toContain("metrics/last-audit.json");
    expect(manifest).not.toContain("metrics/sensor-report.json");
    expect(manifest.every((p) => p.startsWith("metrics/"))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Path resolution — the seam that guards against #3079-style path drift.
// ---------------------------------------------------------------------------

describe("path resolution", () => {
  it("resolves each gate input to <root>/metrics/<file>", () => {
    const root = join(tmpdir(), "mstore-fixed");
    expect(metricsDir(root)).toBe(join(root, "metrics"));
    expect(resolvePath("ai-antipattern-baselines", { root })).toBe(
      join(root, "metrics", "ai-antipattern-baselines.json")
    );
    expect(resolvePath("ui-quality-ledger", { root })).toBe(
      join(root, "metrics", "ui-quality-ledger.jsonl")
    );
  });

  it("resolves under the repo root by default (independent of cwd)", () => {
    // Default root is one level up from scripts/ — the repo root.
    expect(resolvePath("sensor-report")).toBe(
      join(SCRIPTS_DIR, "..", "metrics", "sensor-report.json")
    );
  });

  it("throws on an unknown logical metric name", () => {
    expect(() => resolvePath("does-not-exist")).toThrow(/unknown metric/i);
    expect(() => read("does-not-exist")).toThrow(/unknown metric/i);
  });

  it("throws when asking for a weekly variant a metric does not have", () => {
    expect(() => resolveWeeklyPath("pr-acceptance")).toThrow(/no weekly variant/i);
  });
});

// ---------------------------------------------------------------------------
// Read / append / write round-trips per format.
// ---------------------------------------------------------------------------

describe("read/append/write", () => {
  let root;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "mstore-"));
    mkdirSync(join(root, DATA_DIRNAME));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("returns null for a missing metric (any format)", () => {
    expect(read("pr-acceptance", { root })).toBeNull();
    expect(read("service-health", { root })).toBeNull();
    expect(read("ai-issue-feedback", { root })).toBeNull();
    expect(readWeekly("process-metrics", { root })).toBeNull();
  });

  it("appends jsonl rows one per line and reads them back as parsed objects", () => {
    append("service-health", { service: "users", status: "ok" }, { root });
    append("service-health", { service: "agent", status: "degraded" }, { root });

    const rows = read("service-health", { root });
    expect(rows).toEqual([
      { service: "users", status: "ok" },
      { service: "agent", status: "degraded" },
    ]);

    // On disk it is genuinely newline-delimited, not a JSON array.
    const raw = readFileSync(resolvePath("service-health", { root }), "utf-8");
    expect(raw.trim().split("\n")).toHaveLength(2);
  });

  it("skips malformed jsonl lines when reading", () => {
    append("service-health", { service: "users" }, { root });
    // Append a broken line directly to the sink, bypassing the store.
    appendFileSync(resolvePath("service-health", { root }), "not json\n", "utf-8");
    append("service-health", { service: "agent" }, { root });

    expect(read("service-health", { root })).toEqual([{ service: "users" }, { service: "agent" }]);
  });

  it("pushes onto a json-array metric and rewrites the whole file", () => {
    append("pr-acceptance", { date: "2026-01-01", acceptance_rate: 0.5 }, { root });
    append("pr-acceptance", { date: "2026-01-02", acceptance_rate: 0.6 }, { root });

    const entries = read("pr-acceptance", { root });
    expect(entries).toHaveLength(2);
    expect(entries[1].acceptance_rate).toBe(0.6);
    // Pretty-printed JSON array on disk.
    const raw = readFileSync(resolvePath("pr-acceptance", { root }), "utf-8");
    expect(raw).toContain("\n  {");
    expect(JSON.parse(raw)).toHaveLength(2);
  });

  it("previousEntry returns the row before the last, and null with fewer than two", () => {
    expect(previousEntry("queue-telemetry", { root })).toBeNull();
    append("queue-telemetry", { n: 1 }, { root });
    expect(previousEntry("queue-telemetry", { root })).toBeNull();
    append("queue-telemetry", { n: 2 }, { root });
    expect(previousEntry("queue-telemetry", { root })).toEqual({ n: 1 });
  });

  it("json-array append recovers from a corrupt existing file", () => {
    write("sensor-report", { anything: true }, { root }); // json-object, unrelated
    const path = resolvePath("pr-acceptance", { root });
    // Write garbage into the pr-acceptance file, then append.
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "{ not json", "utf-8");
    append("pr-acceptance", { date: "2026-01-01" }, { root });
    expect(read("pr-acceptance", { root })).toEqual([{ date: "2026-01-01" }]);
  });

  it("overwrites a json-object metric with write() and reads it back", () => {
    write("ai-issue-feedback", { collected_at: "t1", categories: {} }, { root });
    write("ai-issue-feedback", { collected_at: "t2", categories: { bug: {} } }, { root });
    expect(read("ai-issue-feedback", { root })).toEqual({
      collected_at: "t2",
      categories: { bug: {} },
    });
  });

  it("refuses append() on a json-object metric", () => {
    expect(() => append("ai-issue-feedback", { x: 1 }, { root })).toThrow(/use write\(\)/i);
  });

  it("round-trips a weekly rollup", () => {
    writeWeekly("process-metrics", { generated_at: "t", trend: { direction: "stable" } }, { root });
    expect(readWeekly("process-metrics", { root })).toEqual({
      generated_at: "t",
      trend: { direction: "stable" },
    });
  });
});

// ---------------------------------------------------------------------------
// Name registry — every logical metric a sensor/reader READS must be one some
// collector WRITES. This is the invariant #3079 violated: the prMetrics sensor
// read a path (docs/metrics/pr-acceptance.json) no collector ever wrote to, so
// it silently reported available:false. With one registry, reader and writer
// share a logical name; this test fails loudly if that ever drifts again.
// ---------------------------------------------------------------------------

describe("name registry (guards #3079)", () => {
  function collectSourceFiles(dir) {
    const out = [];
    for (const dirent of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, dirent.name);
      if (dirent.isDirectory()) {
        if (dirent.name === "node_modules" || dirent.name === "__tests__") continue;
        out.push(...collectSourceFiles(full));
      } else if (/\.(mjs|js)$/.test(dirent.name) && dirent.name !== "metrics-store.mjs") {
        out.push(full);
      }
    }
    return out;
  }

  // Only files that actually consume the store can read/write a metric name.
  const storeConsumers = collectSourceFiles(SCRIPTS_DIR).filter((f) =>
    readFileSync(f, "utf-8").includes("metrics-store.mjs")
  );

  // read()/readWeekly() → a metric is CONSUMED. append()/write()/writeWeekly()
  // → PRODUCED through the store. resolvePath()/resolveWeeklyPath() → PRODUCED
  // by a caller that manages its own file handle, which still owns no path
  // knowledge of its own.
  const READER_RE = /\b(?:read|readWeekly)\(\s*["']([a-z0-9-]+)["']/g;
  const WRITER_RE =
    /\b(?:append|write|writeWeekly|resolvePath|resolveWeeklyPath)\(\s*["']([a-z0-9-]+)["']/g;

  const reads = new Set();
  const writes = new Set();
  for (const f of storeConsumers) {
    const src = readFileSync(f, "utf-8");
    for (const m of src.matchAll(READER_RE)) if (METRICS[m[1]]) reads.add(m[1]);
    for (const m of src.matchAll(WRITER_RE)) if (METRICS[m[1]]) writes.add(m[1]);
  }

  it("discovers store reads and writes across the scripts (regex sanity)", () => {
    expect(storeConsumers.length).toBeGreaterThan(0);
    expect(reads.size).toBeGreaterThan(0);
    expect(writes.size).toBeGreaterThan(0);
  });

  it("every logical metric a reader reads is registered", () => {
    for (const name of reads) {
      expect(METRICS[name], `read metric "${name}" is not registered`).toBeDefined();
    }
  });

  it("every logical metric a reader reads is one a collector writes", () => {
    const orphanReads = [...reads].filter((name) => !writes.has(name));
    expect(orphanReads).toEqual([]);
  });
});
