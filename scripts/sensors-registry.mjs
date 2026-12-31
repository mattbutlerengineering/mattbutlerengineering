/**
 * Sensors registry — single source of truth for each sensor's category,
 * issue labels, severity, verify function, and (for sensors that feed the
 * daily sensor report) its collect/format/regression-detection behavior.
 *
 * Consumers:
 *   - sensor-correlator derives CATEGORY_MAP / LABEL_MAP from this
 *   - verify-fixes resolves verifiers via getSensorByLabel()
 *   - producers (cors-audit, etc.) can call getLabelsForSensor()
 *   - build-sensor-report.mjs iterates SENSORS to assemble/format/detect
 *     regressions for every entry that carries a `collect` function
 *   - sensor-report.mjs (thin CLI shim) calls each entry's `collect(ctx)`
 *     to gather data, then hands the result to build-sensor-report
 *
 * Adding a report sensor: add one entry below with `collect`, `format`, and
 * (optionally) `detectRegression`. No other file needs to change.
 */

import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { resolve, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { collectAgentCost } from "./collect-agent-cost.mjs";
import { collectCcusageSensor } from "./collect-ccusage.mjs";
import {
  computeCodeChurn,
  isGeneratedArtifact,
  CODE_CHURN_THRESHOLD,
} from "./collect-code-churn.mjs";
import { computePrCategoryMetrics } from "./collect-pr-metrics.mjs";
import { fetchDayRange, isoDay, RangeTruncatedError } from "./fetch-day-range.mjs";
import { fetchClosedPrsInRange } from "./pr-metrics.mjs";
import { computeFlakyTests } from "./collect-flaky-tests.mjs";
import { computeE2eStability, suiteRanFromJobs } from "./collect-e2e-stability.mjs";
import {
  collectQueueEfficiency,
  QUEUE_EFFICIENCY_COMPOSITE_DROP,
  QUEUE_EFFICIENCY_FPS_DROP,
  QUEUE_EFFICIENCY_MIN_SAMPLE_SIZE,
  QUEUE_EFFICIENCY_REVIEW_COVERAGE_TREND_DROP,
  REVIEW_COVERAGE_TREND_WINDOW,
  buildReviewCoverageTrail,
  readMergedAiPrsPaged,
} from "./collect-queue-efficiency.mjs";
import { read, lastEntry, previousEntry, resolveDataFile } from "./metrics-store.mjs";
import { neverRecordedZones } from "./audit-coverage.mjs";
import {
  assessFreshness,
  readWatched,
  freshnessFindings,
  freshnessRegressions,
} from "./metrics-freshness.mjs";
import { describeGhError, listRunArtifacts, downloadArtifactZip } from "@mbe/gh-client";
import { extractZipEntries } from "./extract-zip-entries.mjs";
import { parseJUnitXml } from "./parse-junit-xml.mjs";
import { partitionPhantomRuns } from "./phantom-runs.mjs";

const MS_PER_DAY = 24 * 60 * 60 * 1000;
/** Trailing window of the PR and issue counts. */
const COUNT_WINDOW_DAYS = 7;
/** Far above any real backlog; a list this long is treated as cut short. */
const OPEN_ISSUE_LIMIT = 10_000;

/**
 * @typedef {{ verified: boolean; reason: string; confidence?: string }} VerifyResult
 * @typedef {{ root: string; now: Date; ghClient?: import("@mbe/gh-client").GhClient }} CollectContext
 * @typedef {{
 *   id: string;
 *   category: string;
 *   issueLabels?: string[];
 *   severity?: string;
 *   metricKeys?: Array<{ key: string; category?: string }>;
 *   verifyFix?: (title: string, body: string) => VerifyResult;
 *   reportKey?: string;
 *   collect?: (ctx: CollectContext) => object;
 *   format?: (data: object, name: string) => string;
 *   thresholds?: Record<string, number>;
 *   detectRegression?: (current: object, previous: object | undefined, thresholds: object) => object[];
 * }} SensorEntry
 */

/**
 * Runs fn, swallowing any error and returning fallback instead.
 * Shared by every collector below and by the sensor-report CLI shim.
 *
 * @param {() => unknown} fn
 * @param {unknown} [fallback]
 * @returns {unknown}
 */
export function safe(fn, fallback = null) {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

/**
 * @param {string} path
 * @returns {unknown}
 */
export function readJson(path) {
  return JSON.parse(readFileSync(path, "utf-8"));
}

/**
 * Sidecar file threshold-tuner.mjs writes tuned regression thresholds to
 * (ADR-018). buildThresholds() overlays it onto per-sensor defaults at
 * read time; threshold-tuner.mjs is its single writer.
 */
export const REGRESSION_TUNABLES_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  ".github",
  "regression-tunables.json"
);

/**
 * Parse `git log --numstat` output into commit objects for the code-churn collector.
 * Uses execFileSync with an arg array — no shell interpolation, no injection risk.
 *
 * @param {string} root
 * @returns {Array<{ hash: string; timestamp: string; linesAdded: number; linesDeleted: number }>}
 */
function parseGitNumstat(root) {
  const raw = safe(
    () =>
      execFileSync(
        "git",
        ["-C", root, "log", "--numstat", "--format=%H %aI", "--no-merges", "--since=8 days ago"],
        { encoding: "utf-8", timeout: 10000 }
      ),
    null
  );
  if (!raw) return [];

  const commits = [];
  let current = null;

  for (const line of raw.split("\n")) {
    const headerMatch = line.match(/^([0-9a-f]{40})\s+(\S+)$/);
    if (headerMatch) {
      if (current) commits.push(current);
      current = { hash: headerMatch[1], timestamp: headerMatch[2], linesAdded: 0, linesDeleted: 0 };
      continue;
    }
    if (current && line.match(/^\d/)) {
      const parts = line.split("\t");
      const filePath = parts[2] ?? "";
      // Skip generated/vendored artifacts — they inflate churn without
      // reflecting real source instability (e.g. llms.txt, pnpm-lock.yaml,
      // Prisma clients, dep-graph.json).
      if (isGeneratedArtifact(filePath)) continue;
      const added = parseInt(parts[0], 10);
      const deleted = parseInt(parts[1], 10);
      if (!isNaN(added)) current = { ...current, linesAdded: current.linesAdded + added };
      if (!isNaN(deleted)) current = { ...current, linesDeleted: current.linesDeleted + deleted };
    }
  }
  if (current) commits.push(current);

  return commits;
}

/**
 * Wraps readMergedAiPrsPaged for the queue-efficiency collector — pages the
 * fetch by merged date so the 7-day current window is actually covered
 * (#5746; see readMergedAiPrsPaged's own comment for why and the commits
 * field's per-PR fetch).
 *
 * Lets a thrown error (e.g. auth failure) propagate rather than swallowing it
 * (#3937/#3946) — collectQueueEfficiency's own catch surfaces it via
 * describeGhError, distinct from a legitimately empty result.
 *
 * @param {import("@mbe/gh-client").GhClient} ghClient
 * @param {Date} [now]
 * @param {(prNumbers: number[]) => Map<number, Array<object>>} [fetchCommits] injectable, tests only
 * @returns {Array<object>}
 */
export function readQueueEfficiencyPrs(ghClient, now = new Date(), fetchCommits) {
  return readMergedAiPrsPaged(ghClient, now, fetchCommits);
}

/**
 * Resolve the file paths changed by a CI run's head commit via the LOCAL git
 * object store, tolerating commits that are not present locally.
 *
 * CI-run head SHAs come from the GitHub API (`gh run list` / `ghClient`). A
 * stale local `main` or a squash-merged-and-deleted branch leaves those SHAs
 * absent from the local object store, so `git show <sha>` exits non-zero with
 * `fatal: bad object <sha>`. stderr is captured (not inherited) so that message
 * never spews, and the miss is signalled by returning `null` rather than
 * throwing — the caller counts and skips it.
 *
 * @param {string} sha
 * @param {string} root
 * @returns {string[] | null} changed paths, or `null` when the SHA is unresolvable locally
 */
export function resolveRunChangedPaths(sha, root, fetchFallback = () => null) {
  try {
    return execFileSync("git", ["show", "--name-only", "--format=", sha], {
      encoding: "utf-8",
      timeout: 3000,
      cwd: root,
      // Capture stderr instead of inheriting it: a `fatal: bad object` line
      // per unresolvable SHA must not pollute the report's stderr.
      stdio: ["ignore", "pipe", "pipe"],
    })
      .split("\n")
      .filter(Boolean);
  } catch {
    return fetchFallback(sha);
  }
}

/**
 * Changed paths of a commit read from the GitHub API (`gh api`, REST only),
 * for run head SHAs absent from the local checkout. "E2E Tests" runs only on
 * `pull_request`, so their head SHAs are PR-branch commits that a scheduled
 * collector's checkout rarely has (#9356). Returns `null` on any failure so
 * the caller still tallies the run as unresolved.
 *
 * @param {string} sha
 * @returns {string[] | null}
 */
export function fetchCommitPathsViaApi(sha) {
  if (!/^[0-9a-f]{40}$/.test(sha)) return null;
  try {
    return execFileSync(
      "gh",
      ["api", `repos/:owner/:repo/commits/${sha}`, "--jq", ".files[].filename"],
      { encoding: "utf-8", timeout: 15000, stdio: ["ignore", "pipe", "pipe"] }
    )
      .split("\n")
      .filter(Boolean);
  } catch {
    return null;
  }
}

/** Suite-running `E2E Tests` runs the stability window holds (#9845). */
export const E2E_WINDOW_RUNS = 30;
/** Hard cap on raw runs listed, and so on per-run `jobs` API calls (#9845). */
export const E2E_RAW_RUN_CAP = 100;

/**
 * Jobs of a workflow run from the GitHub API (`gh api`, REST only). Real shape:
 * `{ total_count, jobs: [{ name, conclusion, ... }] }`. Returns `null` on any
 * failure so the caller can treat the run as unclassified.
 *
 * @param {number} runId
 * @returns {Array<{ name: string, conclusion: string | null }> | null}
 */
export function fetchRunJobsViaApi(runId) {
  if (!Number.isInteger(runId)) return null;
  try {
    const out = execFileSync(
      "gh",
      ["api", `repos/:owner/:repo/actions/runs/${runId}/jobs?per_page=100`],
      { encoding: "utf-8", timeout: 15000, stdio: ["ignore", "pipe", "pipe"] }
    );
    const jobs = JSON.parse(out).jobs;
    return Array.isArray(jobs) ? jobs : null;
  } catch {
    return null;
  }
}

/**
 * Keep the newest `E2E_WINDOW_RUNS` completed runs whose suite jobs actually ran
 * (#9845), tagging each `suiteRan: true`. Skipped/cancelled runs never reach the
 * denominator (gotchas.md "Rate sensors"); a run whose jobs cannot be fetched is
 * dropped rather than guessed, and tallied as `unclassified` so the caller can
 * warn and tell "could not classify" apart from "no suite ran". `ghRuns` arrive
 * newest first.
 *
 * @param {Array<{ databaseId?: number; conclusion?: string }>} ghRuns
 * @param {(runId: number) => Array<{ name?: string; conclusion?: string | null }> | null} fetchRunJobs
 */
export function selectSuiteRuns(ghRuns, fetchRunJobs) {
  const runs = [];
  let unclassified = 0;
  for (const run of ghRuns.slice(0, E2E_RAW_RUN_CAP)) {
    if (runs.length >= E2E_WINDOW_RUNS) break;
    if (run.conclusion !== "success" && run.conclusion !== "failure") continue;
    const jobs = fetchRunJobs(run.databaseId);
    if (jobs === null) unclassified++;
    else if (suiteRanFromJobs(jobs)) runs.push({ ...run, suiteRan: true });
  }
  return { runs, unclassified };
}

/**
 * Map raw workflow-run rows into the shape `computeE2eStability` expects,
 * dropping runs whose head SHA cannot be resolved in the local git object
 * store. Unresolvable runs are tallied (so the caller can log a single
 * summary) rather than being kept with empty changed-paths — an empty list
 * would misclassify the run as non-frontend and distort the metric.
 *
 * `resolveChangedPaths` returns the changed paths for a resolvable SHA or
 * `null` when the object is missing; it is injectable for testing.
 *
 * @param {Array<{ headSha?: string; conclusion?: string; headBranch?: string; createdAt?: string }>} ghRuns
 * @param {(sha: string) => string[] | null} resolveChangedPaths
 * @returns {{ runs: Array<object>; unresolved: number }}
 */
export function buildE2eRuns(
  ghRuns,
  resolveChangedPaths,
  resolvePrPaths = () => ({ kind: "none" })
) {
  const runs = [];
  let unresolved = 0;
  let prFilesFailed = 0;
  for (const run of ghRuns) {
    // #9864: classify from the PR's full file list, not the head commit alone.
    const pr = resolvePrPaths(run);
    if (pr.kind === "error") {
      prFilesFailed++;
      continue;
    }
    const changedPaths =
      pr.kind === "pr" ? pr.paths : run.headSha ? resolveChangedPaths(run.headSha) : null;
    if (changedPaths === null) {
      unresolved++;
      continue;
    }
    runs.push({
      ...(typeof run.suiteRan === "boolean" ? { suiteRan: run.suiteRan } : {}),
      sha: run.headSha ?? "",
      conclusion: run.conclusion,
      changedPaths,
      pathSource: pr.kind === "pr" ? "pr" : "head-commit",
      headRefName: run.headBranch ?? "",
      createdAt: run.createdAt,
    });
  }
  return { runs, unresolved, prFilesFailed };
}

/**
 * PR number of an `actions/runs/<id>` REST response (`pull_requests[0].number`).
 *
 * @param {{ pull_requests?: Array<{ number?: number }> }} runJson
 * @returns {number | null}
 */
export function prNumberFromRunJson(runJson) {
  const n = runJson?.pull_requests?.[0]?.number;
  return Number.isInteger(n) ? n : null;
}

/**
 * Filenames of a `pulls/<n>/files` REST response page.
 *
 * @param {Array<{ filename?: string }>} filesJson
 * @returns {string[]}
 */
export function pathsFromPrFilesJson(filesJson) {
  return Array.isArray(filesJson) ? filesJson.map((f) => f.filename).filter(Boolean) : [];
}

/** Bounded paging of a PR's files: 10 pages x 100 = 1000 files max. */
const PR_FILES_MAX_PAGES = 10;

/**
 * Full changed-file list of the PR a workflow run belongs to (REST only).
 * `{kind:"none"}` for a run with no PR, `{kind:"error"}` on any failure so the
 * caller tallies instead of misclassifying. One run lookup plus the files
 * pages per run.
 *
 * @param {number} runId
 * @returns {{ kind: "pr", paths: string[] } | { kind: "none" } | { kind: "error" }}
 */
export function fetchRunPrPathsViaApi(runId) {
  if (!Number.isInteger(runId)) return { kind: "error" };
  const gh = (endpoint) =>
    JSON.parse(
      execFileSync("gh", ["api", endpoint], {
        encoding: "utf-8",
        timeout: 15000,
        stdio: ["ignore", "pipe", "pipe"],
      })
    );
  try {
    const pr = prNumberFromRunJson(gh(`repos/:owner/:repo/actions/runs/${runId}`));
    if (pr === null) return { kind: "none" };
    const paths = [];
    for (let page = 1; page <= PR_FILES_MAX_PAGES; page++) {
      const batch = gh(`repos/:owner/:repo/pulls/${pr}/files?per_page=100&page=${page}`);
      paths.push(...pathsFromPrFilesJson(batch));
      if (!Array.isArray(batch) || batch.length < 100) break;
    }
    return { kind: "pr", paths };
  } catch {
    return { kind: "error" };
  }
}

/** Prefix of the per-Node-version JUnit artifact `ci.yml` uploads (#4271). */
export const FLAKY_TESTS_ARTIFACT_PREFIX = "test-results-node";

/**
 * Downloads and parses each completed run's JUnit XML artifact(s) into the
 * `{ sha, testName, passed }` rows `computeFlakyTests` expects. Every IO step
 * (listing artifacts, downloading a zip, unzipping, parsing) is wrapped in
 * `safe()` so one broken run — an expired artifact past the 14-day
 * retention window, a transient network failure, a malformed zip — degrades
 * only that run's contribution to zero rows instead of aborting the whole
 * sensor (mirrors `buildE2eRuns`'s per-run tolerance above).
 *
 * `deps` is injectable for testing — defaults to the real gh-client/parser IO.
 *
 * @param {Array<{ databaseId?: number; status?: string; headSha?: string }>} ghRuns
 * @param {{
 *   listRunArtifacts?: typeof listRunArtifacts;
 *   downloadArtifactZip?: typeof downloadArtifactZip;
 *   extractZipEntries?: typeof extractZipEntries;
 *   parseJUnitXml?: typeof parseJUnitXml;
 * }} [deps]
 * @returns {Array<{ sha: string; testName: string; passed: boolean }>}
 */
/**
 * A credential failure is not a per-run hiccup — it fails every run
 * identically. Degrading it to zero rows makes `computeFlakyTests` report its
 * "no per-test run history — enable the JUnit reporter and artifact upload"
 * data_gap, which is actively misleading advice once #4234/#4235/#4236 have
 * shipped that very pipeline. Same distinguishable-failure requirement #3937
 * established for the other gh-backed sensors (#4237).
 *
 * Matched on name/message rather than `instanceof` because gh-client's error
 * classes are not part of its public export surface.
 *
 * @param {unknown} err
 * @returns {boolean}
 */
export function isGhCredentialError(err) {
  const name = String(err?.name ?? "");
  const message = String(err?.message ?? "");
  return (
    name === "MissingGithubTokenError" ||
    name === "GhAuthError" ||
    /GITHUB_TOKEN|GH_TOKEN|auth failed|Bad credentials/i.test(message)
  );
}

export function buildFlakyTestRuns(ghRuns, deps = {}) {
  const listArtifacts = deps.listRunArtifacts ?? listRunArtifacts;
  const downloadZip = deps.downloadArtifactZip ?? downloadArtifactZip;
  const extractEntries = deps.extractZipEntries ?? extractZipEntries;
  const parseXml = deps.parseJUnitXml ?? parseJUnitXml;

  const rows = [];
  for (const run of ghRuns) {
    if (run.status !== "completed" || !run.databaseId || !run.headSha) continue;

    let artifacts;
    try {
      artifacts = listArtifacts(run.databaseId) ?? [];
    } catch (err) {
      // Credential failures are the sensor's problem, not this run's — let
      // the collect() wrapper turn them into a reported error.
      if (isGhCredentialError(err)) throw err;
      artifacts = [];
    }
    const matching = artifacts.filter(
      (a) => a.name.startsWith(FLAKY_TESTS_ARTIFACT_PREFIX) && !a.expired
    );
    // A rerun (`gh run rerun --failed`) re-uploads the same-named artifact
    // under a fresh id; the API lists both as non-expired under the same
    // databaseId (confirmed live on run 51741576236: two non-expired
    // "test-results-node26-hospitality-2" artifacts). Reading the stale
    // attempt too attaches its own transient failure — a worker crash or
    // network blip, not the test's own behavior — to the same headSha as
    // the clean rerun's pass, which computeFlakyTests then reports as that
    // test being flaky. Artifact ids are assigned in upload order, so the
    // highest id per name is the latest attempt.
    const latestByName = new Map();
    for (const artifact of matching) {
      const current = latestByName.get(artifact.name);
      if (!current || artifact.id > current.id) latestByName.set(artifact.name, artifact);
    }

    for (const artifact of latestByName.values()) {
      const zipBuffer = safe(() => downloadZip(artifact.id));
      if (!zipBuffer) continue;
      const entries = safe(() => extractEntries(zipBuffer), []);
      for (const entry of entries) {
        if (!entry.name.endsWith(".xml")) continue;
        const testCases = safe(() => parseXml(entry.data.toString("utf-8")), []);
        for (const { testName, passed } of testCases) {
          rows.push({ sha: run.headSha, testName, passed });
        }
      }
    }
  }
  return rows;
}

/**
 * Past this age, a persisted issueFeedback failure is reported as `stale`
 * rather than current (#4211 — a 403 from 2026-08-11 was still reading as
 * "now" on 2026-08-14). collect-ai-issue-feedback.mjs is run once daily via
 * the mbe-learning-loop routine (docs/scheduled-tasks.md); 48h is 2x that
 * cadence, so one missed scheduled run doesn't falsely flag a still-fresh
 * failure, while a real multi-day gap (the observed case) still trips it.
 */
export const ISSUE_FEEDBACK_STALE_THRESHOLD_MS = 48 * 60 * 60 * 1000;

/**
 * @param {string | null} collectedAt
 * @param {Date} now
 * @returns {boolean}
 */
function isIssueFeedbackStale(collectedAt, now) {
  if (!collectedAt) return true;
  return now - new Date(collectedAt) > ISSUE_FEEDBACK_STALE_THRESHOLD_MS;
}

/**
 * Registry of all known sensors.
 *
 * metricKeys entries use the sensor's default category unless an override is provided.
 * This matches the original CATEGORY_MAP where sentry:timeout_rate sits in "performance"
 * and ci:duration also sits in "performance" even though the sensor default is "availability".
 *
 * Entries that carry a `collect` function participate in the daily sensor report
 * (build-sensor-report.mjs); their `reportKey` (defaulting to `id`) is the key
 * under which their data lives in `report.sensors`. Entries without `collect`
 * (sentry, cors, bug) exist purely for issue-label/verification routing.
 *
 * @type {SensorEntry[]}
 */
export const SENSORS = [
  {
    id: "acmm",
    category: "quality",
    issueLabels: ["acmm"],
    severity: "medium",
    metricKeys: [{ key: "acmm:level" }, { key: "acmm:criteria_count" }],
    verifyFix: (_title, _body) => ({
      verified: false,
      reason: "ACMM verification deferred to verify-fixes acmm verifier",
      confidence: "skip",
    }),
    collect: ({ root }) => {
      const statePath = resolve(root, ".claude", "acmm", "state.json");
      const state = safe(() => readJson(statePath));
      if (!state) return { available: false };

      const checks = state.checks ?? {};
      const total = Object.keys(checks).length;
      const passed = Object.values(checks).filter((c) => c.passed).length;

      const gates = state.computation?.behavioralGates ?? [];
      const failingGates = gates
        .filter((g) => g.passed === false)
        .map(({ name, description, value, threshold, direction }) => ({
          name,
          description,
          value,
          threshold,
          direction,
        }));

      return {
        available: true,
        level: state.currentLevel ?? null,
        level_name: state.levelName ?? null,
        criteria_met: passed,
        criteria_total: total,
        last_run: state.lastRun ?? null,
        capped: state.computation?.capped ?? false,
        failing_gates: failingGates,
      };
    },
    format: (data, name) =>
      `${name}: L${data.level} (${data.criteria_met}/${data.criteria_total} criteria)`,
  },
  {
    id: "prMetrics",
    category: "quality",
    collect: ({ root }) => {
      const data = safe(() => read("pr-acceptance", { root }));
      if (!data) return { available: false };

      const entries = Array.isArray(data) ? data : (data.entries ?? []);
      const latest = entries[entries.length - 1];
      const previous = entries.length > 1 ? entries[entries.length - 2] : null;

      return {
        available: true,
        latest: latest ?? null,
        previous: previous ?? null,
        entry_count: entries.length,
      };
    },
    format: (data, name) => `${name}: ${data.entry_count} entries`,
  },
  {
    // The watchdog on the collector below (#5529). It was silently dead for
    // months — review-burden.json held one entry from 2026-06-14 — and
    // nothing noticed, because nothing else was reading the file at all.
    // This entry turns silence into an alarm by reading it through the
    // freshness policy. (A sibling `domainActivity` sensor used to watch
    // `metrics/domain-metrics.jsonl` the same way; both the collector and
    // this sensor were retired together in #5561 — the collector needed a
    // production credential nobody would provision.)
    id: "metricsFreshness",
    category: "quality",
    collect: ({ root, now = new Date() }) => {
      const results = assessFreshness({
        readMetric: (metric) => readWatched(metric, { root }),
        now,
      });
      return {
        // Always available: the check can always answer, even (especially)
        // when every file it watches is missing.
        available: true,
        stale_count: freshnessFindings(results).length,
        metrics: results.map((result) => ({
          metric: result.label ?? result.metric,
          state: result.state,
          age_days: result.ageDays,
          latest: result.latest ?? null,
          max_age_days: result.maxAgeDays,
        })),
      };
    },
    format: (data, name) => {
      const summary = (data.metrics ?? [])
        .map((m) => `${m.metric}=${m.state}${m.age_days == null ? "" : ` (${m.age_days}d)`}`)
        .join(", ");
      return `${name}: ${data.stale_count} unhealthy — ${summary || "nothing assessed"}`;
    },
    // No `previous` guard, unlike most sensors here: staleness is an absolute
    // condition, not a delta. Requiring a previous report would keep this
    // silent on exactly the first run after a pipeline dies.
    detectRegression: (current) =>
      freshnessRegressions(
        (current?.metrics ?? []).map((m) => ({
          metric: m.metric,
          state: m.state,
          ageDays: m.age_days,
          latest: m.latest,
        }))
      ),
  },
  {
    // Surfaced on the public AI-health page (#5530) — see
    // apps/marketing/src/data/ai-health.ts's `normalizeReviewBurden`.
    id: "reviewBurden",
    category: "quality",
    collect: ({ root }) => {
      const entries = safe(() => read("review-burden", { root }));
      if (!Array.isArray(entries) || entries.length === 0) return { available: false };

      const latest = entries[entries.length - 1];
      const summary = latest.summary ?? {};
      return {
        available: true,
        collected_at: latest.timestamp ?? null,
        window_days: latest.window_days ?? null,
        total_closed_prs: latest.total_closed_prs ?? 0,
        total_reviewers: summary.total_reviewers ?? 0,
        total_reviews: summary.total_reviews ?? 0,
        overall_rubber_stamp_ratio: summary.overall_rubber_stamp_ratio ?? 0,
        overall_approvals: summary.overall_approvals ?? 0,
        overall_rubber_stamps: summary.overall_rubber_stamps ?? 0,
        // #5619: why the counts are what they are. An entry written before
        // #5619 carries neither field, and `unknown` is deliberately NOT
        // collapsed into "no-formal-review-stage" — a zero whose cause was
        // never recorded must not read as a confirmed structural zero.
        review_coverage: summary.review_coverage ?? "unknown",
        no_formal_review_stage: summary.no_formal_review_stage === true,
      };
    },
    format: (data, name) =>
      data.no_formal_review_stage
        ? `${name}: no formal review stage — ${data.total_closed_prs} PRs, 0 non-bot review submissions`
        : `${name}: ${data.total_reviewers} reviewers, ${data.total_reviews} reviews, ` +
          (data.overall_approvals
            ? `${Math.round((data.overall_rubber_stamp_ratio ?? 0) * 100)}% rubber-stamped`
            : "no approvals"),
  },
  {
    // Per-endpoint health snapshots written by
    // .github/workflows/production-feedback.yml — one `YYYY-MM-DD.jsonl` per
    // day, so metrics-store's single-file `read()` cannot be used (#9525).
    id: "productionHealth",
    category: "quality",
    collect: ({ root }) => {
      const dir = resolveDataFile("production-health", { root });
      const latest = safe(() => {
        const files = readdirSync(dir)
          .filter((f) => f.endsWith(".jsonl"))
          .sort();
        if (files.length === 0) return null;
        const lines = readFileSync(join(dir, files[files.length - 1]), "utf8")
          .split("\n")
          .filter((l) => l.trim());
        return lines.length === 0 ? null : JSON.parse(lines[lines.length - 1]);
      });
      if (!latest || !Array.isArray(latest.endpoints)) return { available: false };
      return {
        available: true,
        collected_at: latest.timestamp ?? null,
        endpoints: latest.endpoints.map((e) => ({
          name: e.name,
          status: e.status,
          http_code: e.http_code,
          latency_ms: e.latency_ms,
        })),
      };
    },
    format: (data, name) => {
      const eps = data.endpoints ?? [];
      const healthy = eps.filter((e) => e.status === "healthy").length;
      return `${name}: ${healthy}/${eps.length} endpoints healthy`;
    },
  },
  {
    id: "prCategoryMetrics",
    category: "quality",
    collect: ({ ghClient, now = new Date() }) => {
      const sinceMs = now.getTime() - COUNT_WINDOW_DAYS * MS_PER_DAY;
      let prs;
      try {
        prs = fetchClosedPrsInRange(
          ghClient,
          isoDay(sinceMs),
          isoDay(now.getTime()),
          undefined,
          "number,state,mergedAt,closedAt,labels"
        ).filter((pr) => Date.parse(pr.closedAt) >= sinceMs);
      } catch (err) {
        // #15572: part of a week is not the week, so it gets no counts.
        if (err instanceof RangeTruncatedError) {
          return { available: false, partial: true, window_days: COUNT_WINDOW_DAYS };
        }
        // Distinguishable from "no PRs" (#3937) — a thrown error (e.g. auth
        // failure) is a query failure, not an empty-but-valid result.
        return { available: false, error: describeGhError(err) };
      }
      return { ...computePrCategoryMetrics(prs), window_days: COUNT_WINDOW_DAYS };
    },
    format: (data, name) => {
      const categoryList = Object.keys(data.by_category ?? {}).join(", ") || "none";
      const noteStr = data.signal_note ? " [signal uninformative: fix-forward pattern]" : "";
      return `${name}: ${data.total_merged}/${data.total_prs} merged by category (${categoryList})${noteStr}`;
    },
  },
  {
    id: "agentCost",
    category: "cost",
    collect: ({ root, now }) => {
      // Single spend sink owned by agent-core's recordSpend seam (#2974).
      const spendPath = resolve(root, ".claude", "agent-spend", "sessions.jsonl");
      // `/implement-queue` workers never reach recordSpend; their usage is
      // the orchestrator's queue-telemetry row (#5885).
      const queueRows = safe(() => read("queue-telemetry", { root }));
      return collectAgentCost(spendPath, now, queueRows);
    },
    format: (data, name) => {
      const base = `${name} (per-issue attribution): $${data.spend_7d_usd} (7d), $${data.spend_today_usd} (today), ${data.sessions_7d} attributed sessions`;
      if (!data.queue) return base;
      const { sessions_7d, sessions_without_usage_7d, tokens_7d, cost_7d_usd } = data.queue;
      const cost = cost_7d_usd === null ? "cost unknown" : `$${cost_7d_usd}`;
      return `${base}; ${sessions_7d} queue worker sessions (7d): ${tokens_7d} tokens, ${cost}, ${sessions_without_usage_7d} rows without usage`;
    },
  },
  {
    id: "ccusageCost",
    category: "cost",
    collect: ({ now }) => collectCcusageSensor(undefined, now),
    format: (data, name) =>
      `${name}: $${data.spend_30d_usd} (30d), $${data.spend_7d_usd} (7d), $${data.spend_today_usd} (today), cache_hit ${Math.round(data.cache_hit_rate * 100)}%`,
  },
  {
    id: "ci",
    reportKey: "ciHealth",
    category: "availability",
    issueLabels: ["ci-fix"],
    severity: "high",
    metricKeys: [
      { key: "ci:duration", category: "performance" },
      { key: "ci:pass_rate" },
      { key: "ci:failures" },
    ],
    verifyFix: (_title, _body) => ({
      verified: false,
      reason: "CI verification deferred to verify-fixes ci verifier",
      confidence: "skip",
    }),
    collect: ({ ghClient }) => {
      let runs;
      try {
        // #4538: scoped to main-branch runs only — an unscoped query counts
        // PR-validation runs from open branches (e.g. Dependabot PRs) toward
        // "repo CI health", so noise unrelated to main can trip a false
        // regression while main itself is fully green.
        runs = ghClient.workflow.runs([
          "--limit",
          "30",
          "--branch",
          "main",
          "--json",
          "status,conclusion,createdAt,name",
        ]);
      } catch (err) {
        // Distinguishable from "no runs yet" (#3937) — a thrown error (e.g.
        // auth failure) is a query failure, not an empty-but-valid result.
        return { available: false, error: describeGhError(err) };
      }
      if (runs.length === 0) return { available: false };

      // #6344: zero-job failures on bot branches are phantoms (approval-parked
      // runs), reported separately. Needs `headBranch` + `jobCount` on the run;
      // the main-scoped query above cannot return them today, so this is
      // defence in depth should the scope ever widen.
      const { counted, phantom } = partitionPhantomRuns(runs);
      const completed = counted.filter((r) => r.status === "completed");
      const passed = completed.filter((r) => r.conclusion === "success");
      const failed = completed.filter((r) => r.conclusion === "failure");
      // #4685: skipped (intentional no-op) and cancelled (concurrency-superseded
      // rerun) conclusions are neither passes nor failures — excluding them from
      // the denominator keeps the metric scoped to real pass/fail outcomes.
      const scored = passed.length + failed.length;
      // #15571: no run passed or failed means no rate, not a perfect one.
      const passRate = scored > 0 ? Math.round((passed.length / scored) * 100) : null;

      return {
        available: true,
        total_runs: runs.length,
        completed: completed.length,
        passed: passed.length,
        failed: failed.length,
        phantom: phantom.length,
        pass_rate_pct: passRate,
        most_recent: runs[0] ?? null,
      };
    },
    format: (data, name) =>
      // #4713: report the same denominator pass_rate_pct is computed over
      // (passed + failed) — `completed` also includes skipped/cancelled
      // runs, so it used to disagree with the rate (e.g. "100% (11/30)").
      data.pass_rate_pct == null
        ? `${name}: no pass rate (${data.passed} passed, ${data.failed} failed)`
        : `${name}: ${data.pass_rate_pct}% pass rate (${data.passed}/${data.passed + data.failed})`,
    thresholds: { ci_pass_rate_drop: 5 },
    detectRegression: (current, previous, thresholds) => {
      if (!current?.available || !previous?.available) return [];
      if (current.pass_rate_pct == null || previous.pass_rate_pct == null) return [];
      const delta = current.pass_rate_pct - previous.pass_rate_pct;
      if (delta < -thresholds.ci_pass_rate_drop) {
        return [
          {
            sensor: "ciHealth",
            metric: "pass_rate_pct",
            current: current.pass_rate_pct,
            previous: previous.pass_rate_pct,
            delta,
            severity: "high",
          },
        ];
      }
      return [];
    },
  },
  {
    id: "lighthouse",
    category: "performance",
    issueLabels: ["audit"],
    severity: "high",
    metricKeys: [
      { key: "lighthouse:performance" },
      { key: "lighthouse:speed-index" },
      { key: "lighthouse:a11y", category: "quality" },
      { key: "lighthouse:best-practices", category: "quality" },
      { key: "lighthouse:seo", category: "quality" },
    ],
    verifyFix: (_title, _body) => ({
      verified: false,
      reason: "Lighthouse verification deferred to verify-fixes audit verifier",
      confidence: "skip",
    }),
    collect: ({ root }) => {
      // Latest row of metrics/lighthouse.jsonl, committed by lighthouse.yml.
      // The raw reports are never in a scheduled checkout (#7581).
      const row = safe(() => lastEntry("lighthouse", { root }));
      if (!row?.routes?.length) return { available: false, reason: "summary_missing" };

      // The row before the latest, so a consumer can state a change since the
      // previous collection (#10350). Absent with a single collection.
      const prior = safe(() => previousEntry("lighthouse", { root }));
      const previous = prior?.routes?.length
        ? {
            collected_on: prior.date ?? null,
            surfaces: prior.routes.map(({ url, ...scores }) => ({ url, scores })),
          }
        : null;

      return {
        available: true,
        surface_count: row.routes.length,
        scored_count: row.routes.length,
        surfaces: row.routes.map(({ url, ...scores }) => ({
          url,
          scores,
          last_audit: row.date ?? null,
        })),
        ...(previous ? { previous } : {}),
      };
    },
    format: (data, name) => `${name}: ${data.scored_count} surfaces scored`,
    thresholds: { lighthouse_score_drop: 0.05 },
    detectRegression: (current, previous, thresholds) => {
      if (!current?.available || !previous?.available) return [];
      const regressions = [];
      for (const surface of current.surfaces ?? []) {
        const prevSurface = (previous.surfaces ?? []).find((s) => s.url === surface.url);
        if (!prevSurface) continue;

        for (const [category, score] of Object.entries(surface.scores)) {
          const prevScore = prevSurface.scores?.[category];
          if (prevScore == null) continue;
          const delta = score - prevScore;
          if (delta < -thresholds.lighthouse_score_drop) {
            regressions.push({
              sensor: "lighthouse",
              metric: `${surface.url}:${category}`,
              current: score,
              previous: prevScore,
              delta: Math.round(delta * 100) / 100,
              severity: delta < -0.1 ? "high" : "medium",
            });
          }
        }
      }
      return regressions;
    },
  },
  {
    id: "issues",
    category: "quality",
    collect: ({ ghClient, now }) => {
      // #4641: created and closed are two independent reads, so a burst of new
      // issues can never push closed ones out of the count.
      const sinceMs = now.getTime() - COUNT_WINDOW_DAYS * MS_PER_DAY;
      /** Issues in the window, or null when GitHub won't return all of them (#15574). */
      const countInWindow = (state, qualifier, field) => {
        try {
          return fetchDayRange(
            (range, limit) =>
              ghClient.issue.list([
                "--state",
                state,
                "--search",
                `${qualifier}:${range}`,
                "--limit",
                String(limit),
                "--json",
                `number,${field}`,
              ]),
            isoDay(sinceMs),
            isoDay(now.getTime())
          ).filter((issue) => Date.parse(issue[field]) >= sinceMs).length;
        } catch (err) {
          if (err instanceof RangeTruncatedError) return null;
          throw err;
        }
      };
      let created;
      let closed;
      let openIssues;
      try {
        created = countInWindow("all", "created", "createdAt");
        closed = countInWindow("closed", "closed", "closedAt");
        openIssues = ghClient.issue.list([
          "--state",
          "open",
          "--limit",
          String(OPEN_ISSUE_LIMIT),
          "--json",
          "number,labels",
        ]);
      } catch (err) {
        // Distinguishable from "no issues" (#3937) — a thrown error (e.g.
        // auth failure) is a query failure, not an empty-but-valid result.
        return { available: false, error: describeGhError(err) };
      }
      const allOpenRead = openIssues.length < OPEN_ISSUE_LIMIT;
      const countOpen = (label) =>
        allOpenRead
          ? openIssues.filter((i) => (i.labels ?? []).some((l) => l.name === label)).length
          : null;
      const counted = created !== null && closed !== null;

      return {
        available: true,
        window_days: COUNT_WINDOW_DAYS,
        partial: !counted || !allOpenRead,
        open: allOpenRead ? openIssues.length : null,
        created_7d: created,
        closed_7d: closed,
        closure_rate: !counted ? null : created > 0 ? Math.round((closed / created) * 100) : 100,
        queue_depth: countOpen("ready"),
        agent_failed: countOpen("agent-failed"),
      };
    },
    format: (data, name) =>
      `${name}: ${data.created_7d ?? "unknown"} created, ${data.closed_7d ?? "unknown"} closed, ` +
      `${data.queue_depth ?? "unknown"} ready${data.partial ? " (partial)" : ""}`,
    detectRegression: (current, previous) => {
      if (!current?.available || !previous?.available) return [];
      if (current.closure_rate == null || previous.closure_rate == null) return [];
      if (current.closure_rate < 50 && previous.closure_rate >= 50) {
        return [
          {
            sensor: "issues",
            metric: "closure_rate",
            current: current.closure_rate,
            previous: previous.closure_rate,
            delta: current.closure_rate - previous.closure_rate,
            severity: "medium",
          },
        ];
      }
      return [];
    },
  },
  {
    id: "issueFeedback",
    category: "quality",
    collect: ({ root, now }) => {
      const data = safe(() => read("ai-issue-feedback", { root }));
      if (!data) return { available: false };
      // #3937: collect-ai-issue-feedback.mjs persists `{ error }` (instead of
      // leaving the file unwritten) when the underlying query failed — surface
      // that distinctly from "not yet collected". #4211: also propagate the
      // persisted `collected_at` and an explicit `stale` flag, so a failure
      // from a prior run can't be mistaken for a current one.
      if (data.error) {
        const collectedAt = data.collected_at ?? null;
        return {
          available: false,
          error: data.error,
          collected_at: collectedAt,
          stale: isIssueFeedbackStale(collectedAt, now),
        };
      }
      if (!data.categories) return { available: false };

      const categories = data.categories;
      const unhealthy = Object.entries(categories)
        .filter(([, stats]) => stats.rejection_rate > 0.4)
        .map(([cat]) => cat);

      return {
        available: true,
        collected_at: data.collected_at ?? null,
        category_count: Object.keys(categories).length,
        unhealthy_categories: unhealthy,
        categories,
        budgets: data.budgets ?? {},
      };
    },
    format: (data, name) =>
      `${name}: ${data.category_count} categories, ${data.unhealthy_categories.length} unhealthy (>${Math.round(0.4 * 100)}% rejected)`,
  },
  {
    id: "sessionLogs",
    category: "quality",
    collect: ({ root, now }) => {
      const sevenDaysAgo = new Date(now - 7 * 24 * 60 * 60 * 1000);
      const logDir = resolve(root, ".claude", "session-logs");
      if (!existsSync(logDir)) return { available: false };

      const files = safe(
        () => readdirSync(logDir).filter((f) => f.endsWith(".json") && f !== ".gitkeep"),
        []
      );
      const recentFiles = files.filter((f) => {
        const fstat = safe(() => statSync(join(logDir, f)));
        return fstat && fstat.mtime >= sevenDaysAgo;
      });

      const sessions = recentFiles
        .map((f) => safe(() => readJson(join(logDir, f))))
        .filter(Boolean);

      const totalCommits = sessions.reduce((sum, s) => sum + (s.commit_count ?? 0), 0);
      const branches = [...new Set(sessions.map((s) => s.branch).filter(Boolean))];

      return {
        available: true,
        total_logs: files.length,
        logs_7d: recentFiles.length,
        total_commits_7d: totalCommits,
        unique_branches_7d: branches.length,
        branches_7d: branches,
      };
    },
    format: (data, name) =>
      `${name}: ${data.logs_7d} sessions (7d), ${data.total_commits_7d} commits`,
  },
  {
    id: "codeChurn",
    category: "quality",
    collect: ({ root, now }) => {
      const commits = parseGitNumstat(root);
      return computeCodeChurn(commits, now);
    },
    format: (data, name) =>
      `${name}: ${Math.round(data.churn_rate * 100)}% churn rate (${data.lines_churned_7d} deleted / ${data.total_lines_added_7d} added, 7d)`,
    thresholds: { code_churn_rate_max: CODE_CHURN_THRESHOLD },
    detectRegression: (current, previous, thresholds) => {
      if (!current?.available) return [];
      if (current.churn_rate > thresholds.code_churn_rate_max) {
        return [
          {
            sensor: "codeChurn",
            metric: "churn_rate",
            current: current.churn_rate,
            previous: previous?.churn_rate ?? null,
            delta:
              previous?.churn_rate != null
                ? Math.round((current.churn_rate - previous.churn_rate) * 1000) / 1000
                : null,
            severity: current.churn_rate > 0.5 ? "high" : "medium",
          },
        ];
      }
      return [];
    },
  },
  {
    id: "auditCoverage",
    category: "quality",
    collect: ({ root }) => {
      // Rows of metrics/audit-coverage.jsonl, committed from the weekly
      // audit-sweep.yml run. `.audit-state/inventory.json` is gitignored and
      // invisible to scheduled checkouts, so "zone never recorded" is derived
      // here instead (#8419).
      const rows = safe(() => read("audit-coverage", { root })) ?? [];
      const latest = rows[rows.length - 1];
      if (!latest?.zones) return { available: false, reason: "summary_missing" };
      return {
        available: true,
        last_run: latest.date,
        zones: latest.zones,
        zones_never_recorded: neverRecordedZones(rows),
      };
    },
    format: (data, name) =>
      `${name}: ${data.zones_never_recorded.length === 0 ? "every zone recorded" : `never recorded: ${data.zones_never_recorded.join(", ")}`}`,
  },
  {
    id: "mutationScore",
    category: "quality",
    collect: ({ root }) => {
      // Latest row of metrics/mutation-score.jsonl, committed by
      // mutation-testing.yml; the Stryker report itself is gitignored (#7581).
      const row = safe(() => lastEntry("mutation-score", { root }));
      if (!row || typeof row.mutation_score !== "number") {
        return { available: false, reason: "summary_missing" };
      }
      const { date, commit, ...score } = row;
      return { available: true, ...score, commit, last_run: date };
    },
    format: (data, name) =>
      `${name}: ${data.mutation_score}% (${data.killed}/${data.total_mutants} killed, threshold ${data.threshold}%) ${data.passes_threshold ? "PASS" : "BELOW TARGET"}`,
  },
  {
    id: "sentryErrors",
    category: "availability",
    collect: ({ root }) => {
      // Newest row of metrics/sentry-errors.jsonl, appended daily by
      // sentry-error-counts.yml (#11515). Distinct from the `sentry` entry,
      // which only routes issue labels.
      const row = safe(() => lastEntry("sentry-errors", { root }));
      if (!Array.isArray(row?.projects)) return { available: false, reason: "summary_missing" };

      const prior = safe(() => previousEntry("sentry-errors", { root }));
      const previous = Array.isArray(prior?.projects)
        ? { collected_at: prior.collected_at ?? null, projects: prior.projects }
        : null;

      return {
        available: true,
        collected_at: row.collected_at ?? null,
        window_days: row.window_days ?? null,
        projects: row.projects,
        ...(previous ? { previous } : {}),
      };
    },
    format: (data, name) => {
      const total = data.projects.reduce((n, p) => n + (p.errors ?? 0), 0);
      return `${name}: ${total} error events across ${data.projects.length} projects (${data.window_days}d)`;
    },
  },
  {
    id: "flakyTests",
    category: "quality",
    collect: ({ ghClient }) => {
      let ghRuns;
      try {
        // The test-results-node* artifact only ever comes from the "CI"
        // workflow's Test job. `--limit 100` (the REST fallback's per-page
        // cap) is fetched *before* the `--workflow` filter is applied
        // client-side (gh-client has no server-side workflow-scoped runs
        // lookup — see rest-label-run-ops.ts), so a small limit here would
        // mostly return unrelated workflows (Secret Scan, Release, ADR
        // check, ...) and starve the CI-specific window to near zero.
        ghRuns = ghClient.workflow.runs([
          "--limit",
          "100",
          "--workflow",
          "CI",
          "--json",
          "databaseId,status,headSha",
        ]);
      } catch (err) {
        // Same distinguishable-failure shape e2eStability uses (#3937/#3946):
        // a thrown error is a query failure, not "no artifacts yet".
        return { available: false, error: describeGhError(err) };
      }

      // computeFlakyTests(runs) already treats an empty array the same as
      // `null` (no per-test history) — covers both a fresh rollout and every
      // run's artifact(s) having expired past the 14-day retention window.
      return computeFlakyTests(buildFlakyTestRuns(ghRuns));
    },
    format: (data, name) =>
      `${name}: ${data.flaky_count} flaky (${data.total_runs} runs, ${data.window_shas} SHAs)`,
  },
  {
    id: "e2eStability",
    category: "availability",
    collect: ({
      root,
      ghClient,
      fetchCommitPaths = fetchCommitPathsViaApi,
      fetchRunJobs = fetchRunJobsViaApi,
      fetchRunPrPaths = fetchRunPrPathsViaApi,
    }) => {
      let ghRuns;
      try {
        // #5005: scoped to the real E2E workflow only — the same class of
        // bug ciHealth had (#4538, unscoped branch) plus the one flakyTests
        // already guards against (unscoped workflow, see its comment
        // above): an unfiltered query pulls in "mostly ... unrelated
        // workflows (Secret Scan, Release, ADR check, ...)", so "consecutive
        // E2E failures on non-frontend runs" was actually measuring
        // consecutive failures of ANY workflow on ANY branch whose commit
        // didn't touch apps/**/packages/rialto/**. Targets "E2E Tests"
        // (.github/workflows/e2e.yml) — the Hospitality/Marketing E2E suite.
        //
        // #8632: #5005 also added `--branch main`, intending to scope out
        // other branches' runs — but e2e.yml triggers only on
        // `pull_request`, where a run's head branch is always the PR's
        // source branch, never "main". That filter therefore matched zero
        // runs, ever, which surfaced on the dashboard as a permanent
        // "Unavailable: No E2E Tests runs on main were returned". Dropped:
        // `--workflow "E2E Tests"` already gives the #5005 scoping without it.
        //
        // #9356: e2e.yml still never runs on main pushes (pull_request +
        // workflow_dispatch only; last main run was a May dispatch), so the
        // real signal is the PR runs. Their head SHAs are PR-branch commits
        // missing from a scheduled checkout, which made every run
        // unresolvable; changed paths now fall back to the GitHub API.
        //
        // #10025: e2e.yml now runs by `workflow_dispatch` (from
        // e2e-after-ci.yml, after CI Gate passes), not `pull_request`. The
        // query is by workflow with no `--event`, so it counts those runs
        // unchanged; headBranch/headSha are the PR branch tip it ran on.
        //
        // #9845: no-op runs (every suite job skipped) now dominate the list,
        // so fetch up to E2E_RAW_RUN_CAP and keep the newest E2E_WINDOW_RUNS
        // that actually ran a suite, judged by job conclusions.
        ghRuns = ghClient.workflow.runs([
          "--limit",
          String(E2E_RAW_RUN_CAP),
          "--workflow",
          "E2E Tests",
          "--json",
          "conclusion,createdAt,databaseId,headBranch,headSha",
        ]);
      } catch (err) {
        // Distinguishable from "no runs yet" (#3937) — a thrown error (e.g.
        // auth failure) is a query failure, not an empty-but-valid result.
        return { available: false, error: describeGhError(err) };
      }

      if (ghRuns.length > 0) {
        const { runs: suiteRuns, unclassified } = selectSuiteRuns(ghRuns, fetchRunJobs);
        if (unclassified > 0) {
          console.warn(
            `[e2eStability] ${unclassified} E2E run(s) skipped: their jobs could not be fetched, ` +
              "so the window and streak may be incomplete."
          );
        }
        if (suiteRuns.length === 0) {
          return {
            available: false,
            reason: unclassified > 0 ? "no_classifiable_runs" : "no_suite_runs",
          };
        }
        ghRuns = suiteRuns;
      }

      // Resolve each run's changed paths locally, skipping (and tallying) any
      // head SHA not in the local object store — see resolveRunChangedPaths.
      const { runs, unresolved, prFilesFailed } = buildE2eRuns(
        ghRuns,
        (sha) => resolveRunChangedPaths(sha, root, fetchCommitPaths),
        (r) => fetchRunPrPaths(r.databaseId)
      );
      if (prFilesFailed > 0) {
        console.warn(
          `[e2eStability] ${prFilesFailed} E2E run(s) skipped: their PR file list could not be fetched.`
        );
      }
      if (unresolved > 0) {
        console.warn(
          `[e2eStability] ${unresolved} CI run head SHA(s) not in the local git object store ` +
            `(stale main or squash-deleted branches); skipped.`
        );
      }

      // Every run unresolved (shallow/stale checkout) is a different cause from
      // "no runs"; name it so the page does not show a bare Unavailable (#7581).
      if (runs.length === 0 && (unresolved > 0 || prFilesFailed > 0)) {
        return { available: false, reason: "no_resolvable_runs" };
      }

      return computeE2eStability(runs);
    },
    format: (data, name) =>
      `${name}: ${data.consecutive_failures} consecutive failure(s) on non-frontend runs (${data.total_non_frontend_runs}/${data.total_runs} non-frontend)`,
  },
  {
    id: "sentry",
    category: "availability",
    issueLabels: ["sentry"],
    severity: "high",
    metricKeys: [
      { key: "sentry:timeout_rate", category: "performance" },
      { key: "sentry:error_rate" },
      { key: "sentry:error_count" },
    ],
    verifyFix: (_title, _body) => ({
      verified: false,
      reason: "Sentry verification not yet available — requires MCP authentication (#983)",
      confidence: "skip",
    }),
  },
  {
    id: "cors",
    category: "security",
    issueLabels: ["security", "audit"],
    severity: "critical",
    verifyFix: (_title, _body) => ({
      verified: false,
      reason: "CORS verification: re-run cors-audit.mjs to confirm no new findings",
      confidence: "low",
    }),
  },
  {
    id: "bug",
    category: "quality",
    issueLabels: ["bug"],
    severity: "medium",
    verifyFix: (_title, _body) => ({
      verified: false,
      reason: "Bug verification deferred to verify-fixes bug verifier",
      confidence: "skip",
    }),
  },
  {
    id: "queueEfficiency",
    category: "quality",
    issueLabels: ["meta-improvement"],
    severity: "medium",
    metricKeys: [
      { key: "queueEfficiency:composite" },
      { key: "queueEfficiency:first_pass_success_rate" },
      { key: "queueEfficiency:cost_per_issue", category: "performance" },
      { key: "queueEfficiency:time_to_merge", category: "performance" },
    ],
    verifyFix: (_title, _body) => ({
      verified: false,
      reason:
        "Queue efficiency verification: re-run sensor-report with --json and inspect queueEfficiency.composite vs baseline",
      confidence: "low",
    }),
    collect: ({ ghClient, now, root }) => {
      const rows = safe(() => read("process-metrics", { root }));
      const data = collectQueueEfficiency(
        () => readQueueEfficiencyPrs(ghClient, now),
        undefined,
        now,
        undefined,
        () => rows
      );
      if (!data?.available || !data.sub_metrics) return data;
      // #8184: carry the trailing review_coverage readings so the detector can
      // see a sustained decline the blended composite hides.
      const trail = buildReviewCoverageTrail(
        rows,
        data.sub_metrics,
        (now ?? new Date()).toISOString().slice(0, 10)
      );
      return { ...data, sub_metrics: { ...data.sub_metrics, review_coverage_trail: trail } };
    },
    format: (data, name) => {
      const baselineStr =
        data.baseline?.composite_median != null
          ? ` (baseline ${data.baseline.composite_median.toFixed(3)}, ${data.baseline.days_sampled}d)`
          : " (no baseline yet)";
      const sub = data.sub_metrics;
      const costStr =
        sub?.cost_per_issue_usd == null
          ? `cost unknown (${sub?.cost_coverage_n ?? 0}/${sub?.issues_merged ?? 0})`
          : `$${sub.cost_per_issue_usd}/issue (n=${sub.cost_coverage_n ?? 0}/${sub.issues_merged ?? 0})`;
      return `${name}: composite ${data.composite} | fps ${data.sub_metrics?.first_pass_success_rate} | ttm ${data.sub_metrics?.median_time_to_merge_hours}h | ${costStr}${baselineStr}`;
    },
    thresholds: {
      queue_efficiency_composite_drop: QUEUE_EFFICIENCY_COMPOSITE_DROP,
      queue_efficiency_fps_drop: QUEUE_EFFICIENCY_FPS_DROP,
      queue_efficiency_review_coverage_trend_drop: QUEUE_EFFICIENCY_REVIEW_COVERAGE_TREND_DROP,
    },
    detectRegression: (current, previous, thresholds) => {
      if (!current?.available) return [];
      const regressions = [...(current.regressions ?? [])];
      const sampleSize = current.sub_metrics?.issues_merged ?? 0;
      // #5746: this comparison is day-over-day on the CURRENT window alone —
      // a genuinely quiet window (holiday, repo pause) can still swing the
      // composite hard on a tiny denominator, so QUEUE_EFFICIENCY_MIN_SAMPLE_SIZE
      // is a sanity floor below which the comparison is skipped outright.
      // The baseline comparison spread into `regressions` above has the same floor.
      // #7023: the cost term is weighted 0.4 and scores any average >= $5/issue as
      // 0, so a cost newly non-null from a sparse reconciliation sample (9 of 264
      // after #6941) swings the composite with no real change. Hold the same floor
      // against the cost sample itself.
      const costSampleTooSparse =
        current.sub_metrics?.cost_per_issue_usd != null &&
        (current.sub_metrics?.cost_coverage_n ?? 0) < QUEUE_EFFICIENCY_MIN_SAMPLE_SIZE;
      if (
        previous?.available &&
        sampleSize >= QUEUE_EFFICIENCY_MIN_SAMPLE_SIZE &&
        !costSampleTooSparse
      ) {
        const delta = current.composite - previous.composite;
        if (delta < -thresholds.queue_efficiency_composite_drop) {
          regressions.push({
            sensor: "queueEfficiency",
            metric: "composite_vs_previous_report",
            current: current.composite,
            previous: previous.composite,
            delta: Math.round(delta * 1000) / 1000,
            severity: delta < -0.15 ? "high" : "medium",
          });
        }
      }
      // #8184: a sustained review_coverage decline moves the composite too little
      // to trip the check above (0.286 -> 0.167 over 3 days: composite 0.918 -> 0.910).
      const trail = current.sub_metrics?.review_coverage_trail ?? [];
      const window = trail.slice(-REVIEW_COVERAGE_TREND_WINDOW);
      if (
        window.length === REVIEW_COVERAGE_TREND_WINDOW &&
        window.every((p) => (p?.n ?? 0) >= QUEUE_EFFICIENCY_MIN_SAMPLE_SIZE) &&
        window.every((p, i) => i === 0 || p.value < window[i - 1].value)
      ) {
        const first = window[0].value;
        const last = window[window.length - 1].value;
        const delta = last - first;
        if (delta <= -thresholds.queue_efficiency_review_coverage_trend_drop) {
          regressions.push({
            sensor: "queueEfficiency",
            metric: "review_coverage_trend",
            current: last,
            previous: first,
            delta: Math.round(delta * 1000) / 1000,
            severity: delta <= -0.2 ? "high" : "medium",
          });
        }
      }
      return regressions;
    },
  },
];

/**
 * Returns the first sensor entry whose issueLabels includes the given label,
 * or null if none matches.
 *
 * @param {string} label
 * @returns {SensorEntry | null}
 */
export function getSensorByLabel(label) {
  return SENSORS.find((s) => (s.issueLabels ?? []).includes(label)) ?? null;
}

/**
 * Returns a deduplicated list of all issue labels across all sensors.
 *
 * @returns {string[]}
 */
export function getAllLabels() {
  return [...new Set(SENSORS.flatMap((s) => s.issueLabels ?? []))];
}

/**
 * Returns the issue labels for a specific sensor id.
 *
 * @param {string} sensorId
 * @returns {string[]}
 */
export function getLabelsForSensor(sensorId) {
  const sensor = SENSORS.find((s) => s.id === sensorId);
  return sensor?.issueLabels ?? [];
}

/**
 * Builds the CATEGORY_MAP format expected by sensor-correlator:
 * { category → string[] of "sensorId:metric" keys }
 *
 * Metric keys use their per-entry category override if present,
 * otherwise fall back to the sensor's default category.
 *
 * @returns {Record<string, string[]>}
 */
export function buildCategoryMap() {
  /** @type {Record<string, string[]>} */
  const map = {};
  for (const sensor of SENSORS) {
    if (!sensor.metricKeys) continue;
    for (const entry of sensor.metricKeys) {
      const category = entry.category ?? sensor.category;
      map[category] = [...(map[category] ?? []), entry.key];
    }
  }
  return map;
}

/**
 * Builds the LABEL_MAP format expected by sensor-correlator:
 * { sensorId → primary issue label (first in issueLabels array) }
 *
 * Keyed by both `id` and `reportKey` (when set) — regression signals emitted
 * by a sensor's `detectRegression` use its `reportKey` (e.g. "ci"'s regressions
 * carry `sensor: "ciHealth"`), so the map must resolve either name to the
 * same label.
 *
 * @returns {Record<string, string>}
 */
export function buildLabelMap() {
  /** @type {Record<string, string>} */
  const map = {};
  for (const sensor of SENSORS) {
    if (!sensor.issueLabels || sensor.issueLabels.length === 0) continue;
    map[sensor.id] = sensor.issueLabels[0];
    if (sensor.reportKey) map[sensor.reportKey] = sensor.issueLabels[0];
  }
  return map;
}

/**
 * Collects every report-participating sensor's data. An expected "no data"
 * case (missing file, unreachable API) is handled inside the sensor's own
 * `collect` (usually via `safe()`) and returns `{ available: false }` directly.
 * This wrapper is the last-resort net for a genuinely unexpected collector
 * bug — it must not swallow silently, or the bug vanishes as a quiet
 * "not available" sensor instead of surfacing.
 *
 * @param {SensorEntry[]} entries - typically getReportSensors()
 * @param {CollectContext} ctx
 * @returns {Record<string, object>} keyed by each entry's reportKey (or id)
 */
export function collectReportSensors(entries, ctx) {
  return Object.fromEntries(
    entries.map((sensor) => {
      const key = sensor.reportKey ?? sensor.id;
      try {
        return [key, sensor.collect(ctx)];
      } catch (err) {
        console.error(`[sensor-report] unexpected error in "${sensor.id}" collector:`, err);
        return [key, { available: false, error: err instanceof Error ? err.message : String(err) }];
      }
    })
  );
}

/**
 * Returns the SENSORS entries that participate in the daily sensor report
 * (i.e. carry a `collect` function).
 *
 * @returns {SensorEntry[]}
 */
export function getReportSensors() {
  return SENSORS.filter((s) => typeof s.collect === "function");
}

/**
 * Threshold values with no current registry-entry consumer — legacy
 * placeholders from before per-sensor `detectRegression` logic existed.
 * Kept here (not sensor-report.mjs) purely for report-output parity;
 * drop once confirmed safe to remove.
 *
 * @type {Record<string, number>}
 */
const UNASSIGNED_THRESHOLDS = {
  agent_success_rate_drop: 10,
  error_rate_increase: 20,
  service_uptime_min: 99.5,
};

/**
 * Clamps a tuned threshold value to within ±50% of its registry default —
 * the hard bound from ADR-018's regression-threshold tuning policy (a
 * sensor can never be disabled by widening past +50%, nor made hair-trigger
 * by tightening past −50%). Shared by buildThresholds()'s defensive overlay
 * clamp and by threshold-tuner.mjs's pure tuning-policy function, so the
 * bound is defined exactly once.
 *
 * @param {number} value
 * @param {number} defaultValue
 * @returns {number}
 */
export function clampToDefaultRange(value, defaultValue) {
  return Math.min(defaultValue * 1.5, Math.max(defaultValue * 0.5, value));
}

/**
 * Reads the regression-thresholds sidecar file that threshold-tuner.mjs
 * writes. Missing file or malformed JSON → {} (no overrides) — this keeps
 * buildThresholds() safe to call before the sidecar exists or if it was
 * hand-edited into an invalid state.
 *
 * @param {string} [path]
 * @returns {Record<string, { regressionThreshold: number }>}
 */
export function readTunables(path = REGRESSION_TUNABLES_PATH) {
  if (!existsSync(path)) return {};
  return safe(() => readJson(path), {}) ?? {};
}

/**
 * Returns, for every registry sensor whose `thresholds` object has exactly
 * one key, that key's name and registry default value. The sidecar's shape
 * (`{ "<sensorId>": { "regressionThreshold": <number> } }`) can only express
 * a single scalar per sensor, so sensors with zero or multiple threshold
 * keys (e.g. "queueEfficiency", which has two) are not tunable via this seam.
 *
 * @returns {Record<string, { thresholdKey: string; defaultValue: number }>}
 */
export function getTunableSensorDefaults() {
  /** @type {Record<string, { thresholdKey: string; defaultValue: number }>} */
  const result = {};
  for (const sensor of SENSORS) {
    const keys = Object.keys(sensor.thresholds ?? {});
    if (keys.length !== 1) continue;
    result[sensor.id] = { thresholdKey: keys[0], defaultValue: sensor.thresholds[keys[0]] };
  }
  return result;
}

/**
 * Assembles the flat thresholds object consumed by buildReport/detectRegression,
 * merging each registry entry's co-located `thresholds` (in registry order) on
 * top of UNASSIGNED_THRESHOLDS, then overlaying any tuned value from the
 * regression-thresholds sidecar (ADR-018 — see REGRESSION_TUNABLES_PATH).
 * A sensor absent from the sidecar keeps its registry default; any overlay
 * value is defensively clamped to ±50% of that default in case the sidecar
 * was hand-edited out of bounds. This is the sensor-report shim's one seam
 * for thresholds — adding or tuning a sensor's threshold means editing its
 * entry here (or its tuned value in the sidecar), not a separate blob in
 * sensor-report.mjs.
 *
 * @param {string} [tunablesPath]
 * @returns {Record<string, number>}
 */
export function buildThresholds(tunablesPath = REGRESSION_TUNABLES_PATH) {
  const defaults = SENSORS.reduce((acc, sensor) => ({ ...acc, ...(sensor.thresholds ?? {}) }), {
    ...UNASSIGNED_THRESHOLDS,
  });

  const tunables = readTunables(tunablesPath);

  return Object.entries(getTunableSensorDefaults()).reduce(
    (acc, [sensorId, { thresholdKey, defaultValue }]) => {
      const override = tunables[sensorId]?.regressionThreshold;
      if (typeof override !== "number" || Number.isNaN(override)) return acc;
      return { ...acc, [thresholdKey]: clampToDefaultRange(override, defaultValue) };
    },
    defaults
  );
}
