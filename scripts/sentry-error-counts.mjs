#!/usr/bin/env node

/**
 * sentry-error-counts.mjs — one row of Sentry error counts per project, for
 * the /ai-health page (#11515).
 *
 * Asks Sentry's `stats_v2` for the error-category event total of each project
 * over the last `STATS_PERIOD_DAYS` days and appends one row to the durable
 * `sentry-errors` metric (the metrics-data branch). The `sentryErrors` sensor
 * in sensors-registry.mjs reads the newest rows.
 *
 * Fails loudly: a missing token, an HTTP error or an unexpected response shape
 * exits non-zero. A graceful skip would look identical to a quiet week of zero
 * errors, which is the worst thing this number can silently become
 * (gotchas-metrics.md). Pure parts are unit-tested in
 * scripts/__tests__/sentry-error-counts.test.mjs.
 *
 * Usage (from .github/workflows/sentry-error-counts.yml):
 *   SENTRY_AUTH_TOKEN=... node scripts/sentry-error-counts.mjs
 */

import { fileURLToPath } from "node:url";
import { append } from "./metrics-store.mjs";

export const SENTRY_ORG = "mattbutlerengineering";
export const STATS_PERIOD_DAYS = 7;
const API_BASE = "https://sentry.io/api/0";
const TOTAL_FIELD = "sum(quantity)";

/** @returns {string} the stats_v2 URL for error-category totals grouped by project */
export function buildStatsUrl() {
  const query = new URLSearchParams({
    field: TOTAL_FIELD,
    category: "error",
    groupBy: "project",
    statsPeriod: `${STATS_PERIOD_DAYS}d`,
    interval: "1d",
  });
  return `${API_BASE}/organizations/${SENTRY_ORG}/stats_v2/?${query}`;
}

/**
 * @param {{ stats: any, projects: Array<{ id: string|number, slug: string }>, now?: Date }} input
 * @returns {{ date: string, collected_at: string, window_days: number, projects: Array<{ project: string, errors: number }> }}
 */
export function buildErrorCountRow({ stats, projects, now = new Date() }) {
  if (!Array.isArray(projects) || projects.length === 0) {
    throw new Error("Sentry returned no projects");
  }
  if (!Array.isArray(stats?.groups)) {
    throw new Error("Sentry stats_v2 response has no groups array");
  }
  // A group with no numeric total means the response shape changed. Fail rather
  // than record it as zero errors. A project with no group at all really is 0.
  const totalsById = new Map(
    stats.groups.map((group) => {
      const total = group?.totals?.[TOTAL_FIELD];
      if (typeof total !== "number" || !Number.isFinite(total)) {
        throw new Error(`Sentry stats_v2 group has no numeric ${TOTAL_FIELD} total`);
      }
      return [String(group?.by?.project), total];
    })
  );
  const rows = projects
    .map(({ id, slug }) => ({ project: slug, errors: totalsById.get(String(id)) ?? 0 }))
    .sort((a, b) => a.project.localeCompare(b.project));
  return {
    date: now.toISOString().slice(0, 10),
    collected_at: now.toISOString(),
    window_days: STATS_PERIOD_DAYS,
    projects: rows,
  };
}

/**
 * @param {{ token?: string, fetchImpl?: typeof fetch, now?: Date }} opts
 */
export async function fetchErrorCounts({ token, fetchImpl = fetch, now = new Date() }) {
  if (!token) throw new Error("SENTRY_AUTH_TOKEN is not set");
  const get = async (url) => {
    const response = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) throw new Error(`Sentry API error: HTTP ${response.status}`);
    return response.json();
  };
  const [stats, projects] = await Promise.all([
    get(buildStatsUrl()),
    get(`${API_BASE}/organizations/${SENTRY_ORG}/projects/`),
  ]);
  return buildErrorCountRow({ stats, projects, now });
}

/* c8 ignore start -- CLI entrypoint: calls the real Sentry API; the decisions above are unit-tested with fakes. */
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const row = await fetchErrorCounts({ token: process.env.SENTRY_AUTH_TOKEN });
    append("sentry-errors", row);
    process.stdout.write(
      `sentry-errors: ${row.projects.length} projects, ${row.projects.reduce((n, p) => n + p.errors, 0)} errors in ${row.window_days}d\n`
    );
  } catch (err) {
    process.stderr.write(`sentry-error-counts: ${err instanceof Error ? err.message : err}\n`);
    process.exit(1);
  }
}
/* c8 ignore stop */
