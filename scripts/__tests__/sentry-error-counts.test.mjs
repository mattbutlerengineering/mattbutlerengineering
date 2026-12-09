import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, vi } from "vitest";
import { loadWorkflow } from "../lib/workflow.mjs";
import {
  SENTRY_ORG,
  STATS_PERIOD_DAYS,
  buildStatsUrl,
  buildErrorCountRow,
  fetchErrorCounts,
} from "../sentry-error-counts.mjs";

const projects = [
  { id: "11", slug: "users-api" },
  { id: "22", slug: "hospitality" },
  { id: "33", slug: "agent-api" },
];

const stats = {
  groups: [
    { by: { project: 11 }, totals: { "sum(quantity)": 42 } },
    { by: { project: 22 }, totals: { "sum(quantity)": 7 } },
  ],
};

describe("buildStatsUrl", () => {
  it("asks stats_v2 for error-category event totals grouped by project", () => {
    const url = new URL(buildStatsUrl());
    expect(url.origin + url.pathname).toBe(
      `https://sentry.io/api/0/organizations/${SENTRY_ORG}/stats_v2/`
    );
    expect(url.searchParams.get("field")).toBe("sum(quantity)");
    expect(url.searchParams.get("category")).toBe("error");
    expect(url.searchParams.get("groupBy")).toBe("project");
    expect(url.searchParams.get("statsPeriod")).toBe(`${STATS_PERIOD_DAYS}d`);
  });
});

describe("buildErrorCountRow", () => {
  const now = new Date("2026-12-09T13:30:00Z");

  it("maps numeric project ids to slugs and sorts by slug", () => {
    const row = buildErrorCountRow({ stats, projects, now });
    expect(row.date).toBe("2026-12-09");
    expect(row.collected_at).toBe("2026-12-09T13:30:00.000Z");
    expect(row.window_days).toBe(STATS_PERIOD_DAYS);
    expect(row.projects.map((p) => p.project)).toEqual(["agent-api", "hospitality", "users-api"]);
  });

  it("records a project with no events as zero, not absent", () => {
    const row = buildErrorCountRow({ stats, projects, now });
    expect(row.projects.find((p) => p.project === "agent-api").errors).toBe(0);
    expect(row.projects.find((p) => p.project === "users-api").errors).toBe(42);
  });

  it("throws on a response without groups (a changed shape is not zero errors)", () => {
    expect(() => buildErrorCountRow({ stats: {}, projects, now })).toThrow(/groups/);
  });

  it("throws when a group has no numeric total (a renamed field is not zero errors)", () => {
    for (const totals of [{}, { count: 5 }, { "sum(quantity)": "n/a" }, undefined]) {
      const renamed = { groups: [{ by: { project: 11 }, totals }] };
      expect(() => buildErrorCountRow({ stats: renamed, projects, now })).toThrow(/total/);
    }
  });

  it("throws on an empty project list", () => {
    expect(() => buildErrorCountRow({ stats, projects: [], now })).toThrow(/projects/);
  });
});

describe("fetchErrorCounts", () => {
  const ok = (body) => ({ ok: true, status: 200, json: async () => body });

  it("refuses to run without a token (no silent skip)", async () => {
    await expect(fetchErrorCounts({ token: "", fetchImpl: vi.fn() })).rejects.toThrow(
      /SENTRY_AUTH_TOKEN/
    );
  });

  it("sends the token as a bearer header and returns a row", async () => {
    const fetchImpl = vi.fn(async (url) => ok(String(url).includes("stats_v2") ? stats : projects));
    const row = await fetchErrorCounts({
      token: "t0ken",
      fetchImpl,
      now: new Date("2026-12-09T00:00:00Z"),
    });
    expect(row.projects).toHaveLength(3);
    for (const [, init] of fetchImpl.mock.calls) {
      expect(init.headers.Authorization).toBe("Bearer t0ken");
    }
  });

  it("surfaces an HTTP failure without echoing the token", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: false, status: 403, json: async () => ({}) }));
    const err = await fetchErrorCounts({ token: "t0ken", fetchImpl }).catch((e) => e);
    expect(err.message).toMatch(/403/);
    expect(err.message).not.toMatch(/t0ken/);
  });
});

describe("sentry-error-counts.yml", () => {
  const path = resolve(
    dirname(fileURLToPath(import.meta.url)),
    "../../.github/workflows/sentry-error-counts.yml"
  );
  const workflow = loadWorkflow(path);
  const steps = Object.values(workflow.jobs).flatMap((job) => job.steps);

  it("runs on a schedule", () => {
    expect(workflow.on.schedule[0].cron).toBeTruthy();
  });

  it("runs the collector with the Sentry secret, never an inline token", () => {
    const collect = steps.find((s) => /scripts\/sentry-error-counts\.mjs/.test(s.run ?? ""));
    expect(collect.env.SENTRY_AUTH_TOKEN).toBe("${{ secrets.SENTRY_AUTH_TOKEN }}");
    expect(readFileSync(path, "utf8")).not.toMatch(/sntrys_|sntryu_/);
  });

  it("opens the collect step with pipefail (its exit code matters)", () => {
    const collect = steps.find((s) => /scripts\/sentry-error-counts\.mjs/.test(s.run ?? ""));
    expect(collect.run).toMatch(/^set -o pipefail/);
  });
});
