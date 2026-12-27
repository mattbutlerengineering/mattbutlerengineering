/**
 * The queue's telemetry write takes the worker's <usage> block verbatim
 * (#14145): no token count is typed by hand, and an unreadable block writes
 * nothing instead of a 0.
 */
import { describe, it, expect } from "vitest";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parseUsage, recordQueueTelemetry } from "../record-queue-telemetry.mjs";
import { readTelemetryRows } from "../queue-telemetry-store.mjs";

const NOW = new Date("2026-10-01T00:10:00Z");

function tempRoot() {
  const root = mkdtempSync(join(tmpdir(), "rqt-"));
  mkdirSync(join(root, ".metrics-data"), { recursive: true });
  return root;
}

const argv = (overrides = {}) =>
  Object.entries({
    issue: "200",
    pr: "77",
    tier: "sonnet",
    verdict: "pass",
    labels: "feature,size:s",
    "claimed-at": "2026-10-01T00:00:00Z",
    usage: "<usage>total_tokens: 1234\ntool_uses: 12\nduration_ms: 999</usage>",
    ...overrides,
  }).flatMap(([name, value]) => (value === undefined ? [] : [`--${name}`, value]));

const record = (overrides) => {
  const root = tempRoot();
  recordQueueTelemetry(argv(overrides), { root, now: NOW });
  return readTelemetryRows({ root });
};

describe("parseUsage", () => {
  it.each([
    ["total_tokens: 1234\ntool_uses: 12"],
    ["subagent_tokens: 1234\ntool_uses: 12"],
    ["<usage><total_tokens>1234</total_tokens><tool_uses>12</tool_uses></usage>"],
    ['{"totalTokens": 1234, "toolUses": 12}'],
  ])("reads %j", (payload) => {
    expect(parseUsage(payload)).toEqual({ tokens: 1234, toolUses: 12 });
  });

  it("leaves unreported tool uses null", () => {
    expect(parseUsage("total_tokens: 5")).toEqual({ tokens: 5, toolUses: null });
  });

  it.each([
    [""],
    ["tool_uses: 12"],
    ["total_tokens: 0"],
    ["total_tokens: unknown"],
    ["total_tokens: 1,234"],
    ["total_tokens: 12.5k"],
    ["total_tokens: 12k"],
  ])("rejects %j", (payload) => {
    expect(() => parseUsage(payload)).toThrow(/token count/);
  });
});

describe("recordQueueTelemetry", () => {
  it("writes the row from the payload", () => {
    expect(record()).toEqual([
      {
        issue_number: 200,
        labels: ["feature", "size:s"],
        model_tier: "sonnet",
        subagent_tokens: 1234,
        tool_uses: 12,
        duration_ms: 600_000,
        pr_number: 77,
        merged: null,
        ci_first_pass: null,
        rework_cycles: null,
        reviewer_verdict: "pass",
        claimed_at: "2026-10-01T00:00:00Z",
        merged_at: null,
        cost_usd: null,
      },
    ]);
  });

  it("puts usage on the first issue of a batch and 0 on its followers", () => {
    const rows = record({ issue: "200,201,202" });
    expect(rows.map((r) => [r.issue_number, r.subagent_tokens, r.tool_uses])).toEqual([
      [200, 1234, 12],
      [201, 0, 0],
      [202, 0, 0],
    ]);
  });

  it("records a worker with no PR", () => {
    expect(record({ pr: "none" })[0].pr_number).toBeNull();
  });

  it("writes null, not 0, when the caller states there is no usage block", () => {
    const rows = record({ usage: "none", issue: "200,201" });
    expect(rows.map((r) => [r.subagent_tokens, r.tool_uses])).toEqual([
      [null, null],
      [0, 0],
    ]);
  });

  it.each([
    ["usage", undefined],
    ["usage", "total_tokens: 0"],
    ["issue", undefined],
    ["issue", "200,abc"],
    ["pr", undefined],
    ["tier", "gpt"],
    ["verdict", "ok"],
    ["claimed-at", "yesterday"],
  ])("writes nothing when --%s is %j", (name, value) => {
    const root = tempRoot();
    expect(() => recordQueueTelemetry(argv({ [name]: value }), { root, now: NOW })).toThrow(
      new RegExp(name === "usage" && value ? "token count" : `--${name}`)
    );
    expect(readTelemetryRows({ root })).toEqual([]);
  });
});
