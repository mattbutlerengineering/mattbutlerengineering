/**
 * Covers #13897: environment-limited runs (e.g. Claude Code Remote without
 * GraphQL or GH_TOKEN) must carry over a recent available reading from the
 * existing marketing sensor report instead of overwriting it with unavailable.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ENVIRONMENT_UNAVAILABLE_REASONS,
  carryOverEnvironmentUnavailable,
  readExistingMarketingReport,
} from "../sensor-report.mjs";

const HOUR_MS = 60 * 60 * 1000;
const FORTY_EIGHT_HOURS_MS = 48 * HOUR_MS;
const NOW = new Date("2026-12-25T18:00:00.000Z");

const PRIOR_QE = {
  available: true,
  composite: 0.945,
  sub_metrics: { issues_merged: 288 },
};

function makeExisting(generatedAt, sensors) {
  return { generated_at: generatedAt, sensors };
}

describe("ENVIRONMENT_UNAVAILABLE_REASONS", () => {
  it("contains exactly the three environment-unavailable reason codes", () => {
    expect([...ENVIRONMENT_UNAVAILABLE_REASONS].sort()).toEqual([
      "credential_rejected",
      "gh_binary_absent_no_credential",
      "graphql_unavailable",
    ]);
  });
});

describe("carryOverEnvironmentUnavailable", () => {
  it.each(["graphql_unavailable", "gh_binary_absent_no_credential", "credential_rejected"])(
    "preserves a fresh (<=48h) available reading for reason=%s and stamps carried_over metadata",
    (reason) => {
      const priorTimestamp = new Date(NOW.getTime() - 12 * HOUR_MS).toISOString();
      const existing = makeExisting(priorTimestamp, { queueEfficiency: PRIOR_QE });
      const collected = {
        queueEfficiency: { available: false, reason, error: "env unavailable" },
      };

      const result = carryOverEnvironmentUnavailable(collected, existing, NOW);

      expect(result.queueEfficiency).toEqual({
        ...PRIOR_QE,
        carried_over: true,
        carried_over_from: priorTimestamp,
      });
      // Pure: does not mutate inputs.
      expect(collected.queueEfficiency.available).toBe(false);
      expect(existing.sensors.queueEfficiency.carried_over).toBeUndefined();
    }
  );

  it("carries over when the prior reading is at exactly the 48h boundary", () => {
    const priorTimestamp = new Date(NOW.getTime() - FORTY_EIGHT_HOURS_MS).toISOString();
    const existing = makeExisting(priorTimestamp, { queueEfficiency: PRIOR_QE });
    const collected = {
      queueEfficiency: { available: false, reason: "graphql_unavailable" },
    };

    const result = carryOverEnvironmentUnavailable(collected, existing, NOW);

    expect(result.queueEfficiency.available).toBe(true);
    expect(result.queueEfficiency.carried_over).toBe(true);
    expect(result.queueEfficiency.carried_over_from).toBe(priorTimestamp);
  });

  it("preserves original carried_over_from across consecutive carry-overs", () => {
    const originalTimestamp = new Date(NOW.getTime() - 30 * HOUR_MS).toISOString();
    const newerReportTimestamp = new Date(NOW.getTime() - 2 * HOUR_MS).toISOString();
    const existing = makeExisting(newerReportTimestamp, {
      queueEfficiency: {
        ...PRIOR_QE,
        carried_over: true,
        carried_over_from: originalTimestamp,
      },
    });
    const collected = {
      queueEfficiency: { available: false, reason: "graphql_unavailable" },
    };

    const result = carryOverEnvironmentUnavailable(collected, existing, NOW);

    expect(result.queueEfficiency).toEqual({
      ...PRIOR_QE,
      carried_over: true,
      carried_over_from: originalTimestamp,
    });
  });

  it("drops carry-over and reports unavailable once original carried_over_from exceeds 48h", () => {
    const originalTimestamp = new Date(NOW.getTime() - (48 * HOUR_MS + 1)).toISOString();
    const newerReportTimestamp = new Date(NOW.getTime() - 1 * HOUR_MS).toISOString();
    const existing = makeExisting(newerReportTimestamp, {
      queueEfficiency: {
        ...PRIOR_QE,
        carried_over: true,
        carried_over_from: originalTimestamp,
      },
    });
    const unavailable = { available: false, reason: "graphql_unavailable", error: "blocked" };

    const result = carryOverEnvironmentUnavailable({ queueEfficiency: unavailable }, existing, NOW);

    expect(result.queueEfficiency).toBe(unavailable);
  });

  it("drops carry-over and reports unavailable once existing report generated_at exceeds 48h", () => {
    const staleTimestamp = new Date(NOW.getTime() - 49 * HOUR_MS).toISOString();
    const existing = makeExisting(staleTimestamp, { queueEfficiency: PRIOR_QE });
    const unavailable = { available: false, reason: "credential_rejected" };

    const result = carryOverEnvironmentUnavailable({ queueEfficiency: unavailable }, existing, NOW);

    expect(result.queueEfficiency).toBe(unavailable);
  });

  it.each(["query_error", "rate_limited", undefined])(
    "does not carry over non-environment reason=%s",
    (reason) => {
      const priorTimestamp = new Date(NOW.getTime() - 1 * HOUR_MS).toISOString();
      const existing = makeExisting(priorTimestamp, { queueEfficiency: PRIOR_QE });
      const unavailable =
        reason === undefined ? { available: false } : { available: false, reason };

      const result = carryOverEnvironmentUnavailable(
        { queueEfficiency: unavailable },
        existing,
        NOW
      );

      expect(result.queueEfficiency).toBe(unavailable);
    }
  );

  it("does not overwrite a newly available reading and drops prior carried_over fields", () => {
    const existing = makeExisting(new Date(NOW.getTime() - 2 * HOUR_MS).toISOString(), {
      queueEfficiency: {
        ...PRIOR_QE,
        carried_over: true,
        carried_over_from: new Date(NOW.getTime() - 10 * HOUR_MS).toISOString(),
      },
    });
    const fresh = {
      available: true,
      composite: 0.96,
      sub_metrics: { issues_merged: 300 },
    };

    const result = carryOverEnvironmentUnavailable({ queueEfficiency: fresh }, existing, NOW);

    expect(result.queueEfficiency).toBe(fresh);
    expect(result.queueEfficiency.carried_over).toBeUndefined();
    expect(result.queueEfficiency.carried_over_from).toBeUndefined();
  });

  it("returns unavailable reading as-is when existingReport is null or missing the sensor", () => {
    const unavailable = { available: false, reason: "graphql_unavailable" };
    expect(
      carryOverEnvironmentUnavailable({ queueEfficiency: unavailable }, null, NOW).queueEfficiency
    ).toBe(unavailable);
    expect(
      carryOverEnvironmentUnavailable({ queueEfficiency: unavailable }, undefined, NOW)
        .queueEfficiency
    ).toBe(unavailable);
    expect(
      carryOverEnvironmentUnavailable(
        { queueEfficiency: unavailable },
        makeExisting(NOW.toISOString(), {}),
        NOW
      ).queueEfficiency
    ).toBe(unavailable);
  });

  it("returns unavailable reading as-is when prior reading was also unavailable", () => {
    const priorUnavailable = { available: false, reason: "query_error" };
    const unavailable = { available: false, reason: "graphql_unavailable" };
    const existing = makeExisting(NOW.toISOString(), { queueEfficiency: priorUnavailable });

    expect(
      carryOverEnvironmentUnavailable({ queueEfficiency: unavailable }, existing, NOW)
        .queueEfficiency
    ).toBe(unavailable);
  });

  it("returns unavailable reading as-is when timestamps are unparseable", () => {
    const unavailable = { available: false, reason: "graphql_unavailable" };
    const existing = makeExisting("not-a-date", { queueEfficiency: PRIOR_QE });

    expect(
      carryOverEnvironmentUnavailable({ queueEfficiency: unavailable }, existing, NOW)
        .queueEfficiency
    ).toBe(unavailable);
  });
});

describe("readExistingMarketingReport", () => {
  let root;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "sensor-report-carryover-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("returns null when the marketing report does not exist", () => {
    expect(readExistingMarketingReport({ root })).toBeNull();
  });

  it("returns null when the marketing report contains invalid JSON", () => {
    const dir = join(root, "apps", "marketing", "public");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "sensor-report.json"), "{not json");
    expect(readExistingMarketingReport({ root })).toBeNull();
  });

  it("parses and returns the existing marketing report when present", () => {
    const dir = join(root, "apps", "marketing", "public");
    mkdirSync(dir, { recursive: true });
    const report = makeExisting("2026-12-25T10:00:00.000Z", { queueEfficiency: PRIOR_QE });
    writeFileSync(join(dir, "sensor-report.json"), JSON.stringify(report));
    expect(readExistingMarketingReport({ root })).toEqual(report);
  });
});
