#!/usr/bin/env node
/**
 * dev-speed-report.mjs — the fixed arithmetic behind the mbe-dev-speed routine.
 *
 * The routine used to compute percentiles by hand from "the 15 newest runs",
 * which read CI wall p50 as 122 min when the 7-day truth was 13 (#10113). This
 * script owns the measurement so every fire, and every before/after verdict,
 * uses the same window, the same sample and the same statistics.
 *
 * Usage:
 *   node scripts/dev-speed-report.mjs [--days 7] [--sample 60] [--json]
 *   node scripts/dev-speed-report.mjs --since <ISO> --job <name> [--control <name>]
 *                                      [--workflow <file>] [--event <name|any>]
 *
 * `--workflow` scores a job in a workflow other than `ci.yml`. `--event`
 * defaults to `pull_request` and takes `any` for a workflow with no
 * `pull_request` runs, for example
 * `--workflow e2e.yml --event any --job "Hospitality E2E (shard 1)"`.
 * Both require `--since`: see `verdictListing`.
 *
 * Report mode prints the ledger tables (markdown, or JSON with --json):
 *   wall     push -> CI Gate p50/p90 and the share spent waiting, not working
 *   wallByRecency  the same for the newest days/2 of the sample and for
 *               everything older, so a tail that has stopped being produced is
 *               visible instead of smeared across the window
 *   jobs     per job: median and p90 run time and queue wait, critical-path
 *               share, and the same p90s over the newest days/2, for the same
 *               reason `wallByRecency` exists
 *   backlog  median queue wait of jobs created in the last hour
 *   deploys  merge -> deployed lead time and failures, from the deploy JOB
 * Verdict mode prints the same job row for runs created after a merge, for the
 * target job and one control job.
 *
 * Not measured: turbo cache hit or miss per job. That needs a log download per
 * job; a cache-miss tail shows here as a p90 far above the median. A p90 far
 * above the median has a second cause, though, and the two are not
 * distinguishable from the pooled figure: a job set that has since been
 * retired keeps owning the p90 for the rest of the window. Read the `newest`
 * columns before treating one as a live cost (#10009).
 */
import { fileURLToPath } from "node:url";
import { gh, ghPaged, percentile, selectGateSample } from "./collect-sdlc-speed.mjs";

const GATE_JOB_NAME = "CI Gate";
const DEPLOY_WORKFLOW = "deploy-services.yml";
const DEPLOY_JOB_NAME = "Deploy API Services";
const BACKLOG_WINDOW_MIN = 60;
/** Newest runs (any state) read for the live backlog figure. */
const BACKLOG_RUNS = 10;
/** Deploy runs read per report; one `jobs` call each. */
const MAX_DEPLOY_RUNS = 30;
/**
 * Results GitHub's `actions/runs` listing returns at most, however many runs
 * exist. Hitting it means the sample starts later than `--days` asked for.
 */
const LISTING_CEILING = 1000;
const MS_PER_MIN = 60_000;

const ms = (iso) => Date.parse(iso ?? "");
const round1 = (n) => Math.round(n * 10) / 10;
const round2 = (n) => Math.round(n * 100) / 100;
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const ran = (j) => j?.conclusion === "success" || j?.conclusion === "failure";

/**
 * @param {{ name: string, conclusion?: string|null, created_at?: string,
 *   started_at?: string|null, completed_at?: string|null }} job
 * @returns {{ name: string, runMin: number, queueMin: number } | null} null
 *   unless the job ran to success or failure
 */
export function jobTimes(job) {
  if (!ran(job)) return null;
  const runMin = (ms(job.completed_at) - ms(job.started_at)) / MS_PER_MIN;
  const queueMin = (ms(job.started_at) - ms(job.created_at)) / MS_PER_MIN;
  if (!Number.isFinite(runMin) || !Number.isFinite(queueMin)) return null;
  return { name: job.name, runMin: round1(runMin), queueMin: round1(Math.max(0, queueMin)) };
}

/**
 * The jobs that decided when CI Gate finished, earliest first. Walks back from
 * CI Gate: the predecessor of a job is the one that completed last before that
 * job was created, since GitHub creates a job once its `needs` are done.
 * Empty when CI Gate never completed.
 */
export function criticalChain(jobs) {
  const done = jobs.filter((j) => ran(j) && Number.isFinite(ms(j.completed_at)));
  let current = done.find((j) => j.name === GATE_JOB_NAME);
  const chain = [];
  while (current) {
    chain.unshift(current);
    const releasedAt = ms(current.created_at ?? current.started_at);
    const earlier = done.filter((j) => !chain.includes(j) && ms(j.completed_at) <= releasedAt);
    current = earlier.sort((a, b) => ms(b.completed_at) - ms(a.completed_at))[0];
  }
  return chain;
}

/**
 * The days of history the sample actually holds, which is not `--days` in
 * either direction. It bounds `wall`, `wallByRecency` and `jobs`, the three
 * statistics computed from the sample; `backlog` and `deploys` are listed
 * separately and carry their own windows.
 *
 * `main()` asks for `--days` of runs and gets a different span both ways.
 * GitHub's `actions/runs` listing stops at 1000 results however many runs
 * exist, so a busy repo silently gets LESS history than it asked for: measured
 * 2026-12-02, `--days 7` listed exactly 1000 runs whose oldest was 4.61 d old.
 * And the listing floor is `created=>=<day>`, a date, so a quiet repo gets up
 * to 24 h MORE: the same `--days 7` run late in the UTC day asks from
 * 7.96 d back.
 *
 * Deliberately NOT capped at `days`. The report subtracts `cutoffDays` from
 * this to state the older side's duration, so a cap here would understate that
 * side whenever the date floor reached past `now - days` — claiming 3.5 d for a
 * side spanning 4.45 d, which is the "the two sides are halves" misreading the
 * window block exists to kill.
 *
 * @param {{ run: { created_at?: string } }[]} runs the sampled runs
 * @param {number} now epoch ms the window ends at
 * @param {number} days the `--days` the sample was requested over
 * @returns {number} the days from the oldest sampled run to `now`, or `days`
 *   for an empty or undated sample, which claims no history the sample cannot
 *   show
 */
export function sampleCoveredDays(runs, now, days) {
  const starts = runs.map(({ run }) => ms(run?.created_at)).filter(Number.isFinite);
  if (!starts.length) return days;
  return (now - Math.min(...starts)) / 86_400_000;
}

/**
 * The boundary `wallByRecency` and `summarizeJobs` both split the sample on.
 * `cutoffDays` is returned unrounded, and rounded only where it is rendered: a
 * rounded field would let the header state a cut the filter did not apply for a
 * fractional `--days` (0.5 would label a 0.25 d boundary as 0.3 d).
 *
 * @param {number} now epoch ms the window ends at
 * @param {number} days the `--days` the sample was requested over
 * @returns {{ cutoffDays: number, cutoff: number }}
 */
function recencyCut(now, days) {
  const cutoffDays = days / 2;
  return { cutoffDays, cutoff: now - cutoffDays * 86_400_000 };
}

/** Run and queue percentiles over one set of observations of a single job. */
const jobStats = (run, queue) => ({
  n: run.length,
  runP50: percentile(run, 50),
  runP90: percentile(run, 90),
  queueP50: percentile(queue, 50),
  queueP90: percentile(queue, 90),
});

/**
 * @param {Array<{ run: object, jobs: object[] }>} runs
 * @param {{ now: number, days: number } | null} window when given, each row
 *   also carries `recent`: the same statistics over the newest `days/2` of the
 *   sample. Without it a job's p90 cannot say whether its tail is still being
 *   produced, so a retired job set reads as a live cost (#10009).
 * @returns per-job rows, largest median run time first
 */
export function summarizeJobs(runs, window = null) {
  const cutoff = window ? recencyCut(window.now, window.days).cutoff : null;
  const byName = new Map();
  for (const { run, jobs } of runs) {
    const critical = new Set(criticalChain(jobs).map((j) => j.name));
    const isRecent = cutoff !== null && ms(run?.created_at) >= cutoff;
    for (const job of jobs) {
      const t = jobTimes(job);
      if (!t) continue;
      const prev = byName.get(t.name) ?? {
        run: [],
        queue: [],
        recentRun: [],
        recentQueue: [],
        critical: 0,
      };
      byName.set(t.name, {
        run: [...prev.run, t.runMin],
        queue: [...prev.queue, t.queueMin],
        recentRun: isRecent ? [...prev.recentRun, t.runMin] : prev.recentRun,
        recentQueue: isRecent ? [...prev.recentQueue, t.queueMin] : prev.recentQueue,
        critical: prev.critical + (critical.has(t.name) ? 1 : 0),
      });
    }
  }
  return [...byName]
    .map(([name, v]) => ({
      name,
      ...jobStats(v.run, v.queue),
      criticalShare: round2(v.critical / v.run.length),
      ...(cutoff === null ? {} : { recent: jobStats(v.recentRun, v.recentQueue) }),
    }))
    .sort((a, b) => b.runP50 - a.runP50 || (a.name < b.name ? -1 : 1));
}

/**
 * GitHub bills each JOB separately, rounding its run time UP to the whole
 * minute — so a job that does nothing still costs a minute, and a run of N
 * trivial jobs costs N minutes however few seconds they take.
 *
 * This matters because it is the unit the standing goal is denominated in
 * (#11122, "Actions Linux minutes per day"), and it is NOT what every other
 * statistic in this report measures. Those sum wall seconds, which understates
 * the bill by the whole per-job rounding remainder and — worse — MIS-RANKS
 * levers: a workflow firing 200x/day with one 10-second job reads as 33 wall
 * minutes/day and bills 200. Ranking on wall seconds is how that class of cost
 * stayed invisible (see issue #10180's ledger).
 *
 * @param {number} runSeconds a job's measured run time
 * @returns {number} billed minutes, or 0 for a duration that cannot be read
 */
export function billedMinutes(runSeconds) {
  if (!Number.isFinite(runSeconds) || runSeconds < 0) return 0;
  return Math.max(1, Math.ceil(runSeconds / 60));
}

/**
 * A cancelled job occupied a runner, so it is billed; a skipped job never
 * started one, so it is not. `jobTimes` above keeps only success|failure, so
 * every other statistic here drops cancelled jobs — the bill must not.
 */
const BILLED_CONCLUSIONS = new Set(["success", "failure", "cancelled"]);

/**
 * What the sampled runs BILL, beside what they spend.
 *
 * @param {Array<{ run: object, jobs: object[] }>} runs
 * @param {{ runsPerDay?: number }} [rate] the run rate to scale by. Pass
 *   `listedRuns / window.coveredDays` — never the requested `--days`, which a
 *   truncated listing does not cover.
 * @returns `minPerRun` billed, `wallMinPerRun` actually spent,
 *   `roundingTaxShare` of the bill that is pure per-job rounding, `minPerDay`
 *   at the given rate, and `byJob` ranked by the minutes each job bills.
 */
export function summarizeBilled(runs, { runsPerDay = 0 } = {}) {
  const byName = new Map();
  let billedTotal = 0;
  let wallTotal = 0;
  for (const { jobs } of runs) {
    for (const job of jobs ?? []) {
      if (!BILLED_CONCLUSIONS.has(job?.conclusion)) continue;
      const secs = (ms(job.completed_at) - ms(job.started_at)) / 1000;
      // A job cancelled before it occupied a runner reports `started_at` equal
      // to `completed_at` and no steps, and GitHub bills it nothing. Billing it
      // the one-minute floor would inflate this instrument in the same
      // direction as its own headline (e.g. run 48144634491's `Dispatch E2E for
      // a dispatched CI run`, cancelled at 0s with `steps: []`).
      if (job.conclusion === "cancelled" && secs <= 0) continue;
      const billed = billedMinutes(secs);
      if (!billed) continue;
      billedTotal += billed;
      wallTotal += secs / 60;
      const prev = byName.get(job.name) ?? { n: 0, billed: 0, wall: 0 };
      byName.set(job.name, {
        n: prev.n + 1,
        billed: prev.billed + billed,
        wall: prev.wall + secs / 60,
      });
    }
  }
  const n = runs.length;
  const minPerRun = n ? round2(billedTotal / n) : 0;
  return {
    runs: n,
    minPerRun,
    wallMinPerRun: n ? round2(wallTotal / n) : 0,
    roundingTaxShare: billedTotal ? round2(1 - wallTotal / billedTotal) : 0,
    minPerDay: round2(minPerRun * runsPerDay),
    byJob: [...byName]
      .map(([name, v]) => ({
        name,
        n: v.n,
        billedMinPerRun: round2(v.billed / n),
        wallMinPerRun: round2(v.wall / n),
      }))
      .sort((a, b) => b.billedMinPerRun - a.billedMinPerRun || (a.name < b.name ? -1 : 1)),
  };
}

/**
 * Push -> CI Gate wall time, and how much of it was waiting: one minus the run
 * time of the critical chain over the wall time. `queueShareSlowest` is the same
 * share over the runs at or above p90, where ADR-036's goal is decided.
 */
export function attributeWall(runs) {
  const measured = runs
    .map(({ run, jobs }) => {
      const chain = criticalChain(jobs);
      if (chain.length === 0) return null;
      const wallMin = (ms(chain.at(-1).completed_at) - ms(run.created_at)) / MS_PER_MIN;
      if (!Number.isFinite(wallMin) || wallMin <= 0) return null;
      const workMin = chain.reduce((sum, j) => sum + (jobTimes(j)?.runMin ?? 0), 0);
      return { wallMin: round1(wallMin), share: Math.min(1, Math.max(0, 1 - workMin / wallMin)) };
    })
    .filter(Boolean);
  const walls = measured.map((m) => m.wallMin);
  const p90 = percentile(walls, 90);
  return {
    runs: measured.length,
    p50: percentile(walls, 50),
    p90,
    queueShare: round2(mean(measured.map((m) => m.share))),
    queueShareSlowest: round2(mean(measured.filter((m) => m.wallMin >= p90).map((m) => m.share))),
  };
}

/**
 * The same wall statistics for the newest `days / 2` of the sample and for
 * everything older in it.
 *
 * A whole-window p90 cannot say whether its tail is still being produced. A
 * change that removes jobs from `ci.yml` leaves the pre-change runs dominating
 * the headline p90 for the rest of the window: measured 2026-12-01, the 7-day
 * p90 read 71.2 min while the newest 48 hours read 10.3 min over 196 runs,
 * every one of the 18 slowest runs dated 2026-11-27 and carrying 23-25 jobs
 * against today's 11. Reading the two sides separately shows the break instead
 * of smearing it, so a fire does not spend itself on a tail already gone.
 *
 * Deliberately NOT called halves, and the older side can be either the longer
 * or by far the shorter of the two. Only the newer side is `cutoffDays` long,
 * because the cut is a fixed `now - days / 2` while the sample's own start is
 * not `now - days`. It runs past it when the `created=>=<day>` date floor
 * reaches up to 24 h further back, and falls far short of it when the
 * 1000-result listing ceiling truncates the listing first. Both measured on
 * `--days 7`: a 4.61 d sample on 2026-12-02 left the older side 1.11 d against
 * the newer side's 3.50 d, and a 7.96 d floor late in the UTC day would leave
 * it 4.46 d. The older side is always `window.coveredDays - cutoffDays`, which
 * is why `sampleCoveredDays` is not capped at `days`.
 *
 * @param {{ run: { created_at?: string }, jobs: object[] }[]} runs
 * @param {number} now epoch ms the window ends at
 * @param {number} days the `--days` the sample was requested over
 * @returns {{ cutoffDays: number, recent: ReturnType<typeof attributeWall>,
 *   earlier: ReturnType<typeof attributeWall> }}
 */
export function wallByRecency(runs, now, days) {
  const { cutoffDays, cutoff } = recencyCut(now, days);
  const isRecent = ({ run }) => ms(run?.created_at) >= cutoff;
  return {
    cutoffDays,
    recent: attributeWall(runs.filter(isRecent)),
    earlier: attributeWall(runs.filter((r) => !isRecent(r))),
  };
}

/**
 * Median queue wait of jobs created in the last hour; a still-queued job counts
 * its wait so far. Skipped and cancelled jobs never waited for a runner.
 */
export function backlogNow(jobs, now, windowMin = BACKLOG_WINDOW_MIN) {
  const from = now.getTime() - windowMin * MS_PER_MIN;
  const waits = jobs
    .filter(
      (j) => ms(j.created_at) >= from && j.conclusion !== "skipped" && j.conclusion !== "cancelled"
    )
    .map(
      (j) =>
        ((Number.isFinite(ms(j.started_at)) ? ms(j.started_at) : now.getTime()) -
          ms(j.created_at)) /
        MS_PER_MIN
    )
    .filter(Number.isFinite)
    .map(round1);
  return { jobs: waits.length, medianQueueMin: percentile(waits, 50) };
}

/**
 * Merge -> deployed, from the deploy JOB: a workflow-level `success` can be a
 * run whose deploy job was skipped. Each run is one services-touching push to
 * main; a later successful deploy ships every earlier push too.
 * @param {Array<{ id: number, created_at: string, jobs: object[] }>} deployRuns
 */
export function summarizeDeploys(deployRuns, now) {
  const runs = [...deployRuns].sort((a, b) => ms(a.created_at) - ms(b.created_at));
  const deployedAt = (r) => {
    const job = r.jobs.find((j) => j.name === DEPLOY_JOB_NAME && j.conclusion === "success");
    return job ? ms(job.completed_at) : null;
  };
  const leads = [];
  const undeployed = [];
  runs.forEach((run, i) => {
    const shippedBy = runs
      .slice(i)
      .map(deployedAt)
      .find((t) => t !== null);
    if (shippedBy === undefined) undeployed.push(run);
    else leads.push(round1((shippedBy - ms(run.created_at)) / MS_PER_MIN));
  });
  const failuresByStep = {};
  for (const run of runs) {
    for (const job of run.jobs.filter((j) => j.conclusion === "failure")) {
      const step = (job.steps ?? []).find((s) => s.conclusion === "failure");
      const key = step ? `${job.name} / ${step.name}` : job.name;
      failuresByStep[key] = (failuresByStep[key] ?? 0) + 1;
    }
  }
  return {
    runs: runs.length,
    deployed: runs.filter((r) => deployedAt(r) !== null).length,
    leadP50: percentile(leads, 50),
    leadP90: percentile(leads, 90),
    failuresByStep,
    undeployed: undeployed.length,
    oldestUndeployedMin: undeployed.length
      ? round1((now.getTime() - ms(undeployed[0].created_at)) / MS_PER_MIN)
      : 0,
  };
}

/**
 * The target and control job rows over runs created at or after `since`.
 *
 * `criticalShare` is reported as `null`, not 0, when no run in the window has
 * a completed `CI Gate` job. `criticalChain` walks back from that job and
 * returns `[]` without it, which scores every job 0 — indistinguishable from
 * a measured "never on the critical path", and STEP 1e screens rows on that
 * number. No non-`ci.yml` workflow has a `CI Gate`, so this is the normal
 * case for a `--workflow` verdict, not an edge case.
 */
export function verdictRows(runs, { since, job, control }) {
  const after = runs.filter(({ run }) => ms(run.created_at) >= ms(since));
  const gateRan = after.some(({ jobs }) => criticalChain(jobs ?? []).length > 0);
  const scope = (row) => (row && !gateRan ? { ...row, criticalShare: null } : (row ?? null));
  const rows = summarizeJobs(after);
  const target = scope(rows.find((r) => r.name === job));
  const resolved = scope(rows.find((r) => r.name === control));
  // Deduped: `--job X --control X` must not render `"X" or "X"` in the one
  // string an operator is meant to act on.
  const missing = [...new Set([job, control].filter(Boolean))].filter(
    (name) => !rows.some((r) => r.name === name)
  );
  return {
    since,
    events: [...new Set(after.map(({ run }) => run?.event).filter(Boolean))].sort(),
    runs: target?.n ?? 0,
    target,
    control: resolved,
    ...(missing.length ? diagnose(after, rows, missing) : {}),
  };
}

/**
 * Why a requested job row came back null — the causes of `runs: 0`, which the
 * number alone cannot tell apart.
 *
 * On the real repo `--job "Deploy Preview"` read `runs: 0` for FIVE
 * consecutive fires of this routine, and the ledger recorded it as "the job
 * genuinely is not executing, which IS the narrowing working". It was none of
 * that: `preview-deploy.yml` runs a MATRIX, so the job is named
 * `Deploy Preview (hospitality, @mbe/hospitality)` and the bare name matched
 * nothing. A change that had in fact worked was carried as unscoreable, and a
 * `runs: 0` read as "the job never ran" is one step from reverting it.
 *
 * The two causes are told apart by where the name appears. `summarizeJobs`
 * keeps only `success`/`failure` jobs, so a name absent from `rows` may still
 * be present in the raw job lists — a job that RAN NOTHING. That is the
 * ordinary shape on a gated workflow (`preview-deploy.yml`'s matrix is gated
 * on `Detect Changed Apps`, so a run touching no app runs the setup job and
 * skips the preview jobs), and offering it the name-mismatch remedy would be
 * the same mis-diagnosis in the other direction.
 *
 * `availableJobs` is the part an operator can act on: the names that DID run,
 * to copy into `--job`.
 */
function diagnose(after, rows, missing) {
  const availableJobs = [...new Set(rows.map((r) => r.name))].sort();
  const list = (names) => names.map((name) => `"${name}"`).join(" or ");
  if (!after.length) {
    return {
      availableJobs,
      note: `no runs in this listing were created at or after since, so no job named ${list(missing)} could be read — widen the window, or check --workflow and --event (an --event the workflow never fires empties the listing)`,
    };
  }
  const present = new Set(after.flatMap(({ jobs }) => (jobs ?? []).map((j) => j.name)));
  const neverRan = missing.filter((name) => present.has(name));
  const unknown = missing.filter((name) => !present.has(name));
  const causes = [];
  if (neverRan.length) {
    causes.push(
      `a job named ${list(neverRan)} is there but never executed in any of them (skipped or cancelled), so it has no run time to score — availableJobs names the jobs that did, which on a matrix workflow are "<job> (<matrix values>)"`
    );
  }
  if (unknown.length) {
    causes.push(
      availableJobs.length
        ? `no job named ${list(unknown)} is among them — a matrix job is named "<job> (<matrix values>)", so copy the exact name from availableJobs`
        : `no job in them executed at all, so no job named ${list(unknown)} could be read`
    );
  }
  return { availableJobs, note: `${after.length} run(s) in the window: ${causes.join("; ")}` };
}

/**
 * The runs to fetch jobs for in verdict mode: restricted to runs created at or
 * after `since` BEFORE the stride sample, so the sample spans the post-merge
 * window instead of the whole merge day.
 */
export function verdictSample(listed, { since, sample }) {
  return selectGateSample(
    listed.filter((run) => ms(run.created_at) >= ms(since)),
    sample
  );
}

/**
 * The workflow file and run-listing filter a verdict reads.
 *
 * THE BUG THIS FIXES is the hardcoded WORKFLOW FILE: every listing, verdict
 * mode included, read `ci.yml`, so `--job "<a job of another workflow>"`
 * could only ever report `runs: 0`. Four `Changes tried` rows were
 * unscoreable for that reason alone (#11575, #11551, #11546, #11475), and
 * `runs: 0` is indistinguishable from "that job has not run yet".
 *
 * The EVENT filter is a separate, narrower problem, and the two must not be
 * conflated. Measured 2026-12-10 over `created=>=2026-12-09`:
 *
 *   e2e.yml             pull_request 0    (workflow_dispatch only, by design #10025)
 *   e2e-screenshots.yml pull_request 0    (push only)
 *   apps-visual.yml     pull_request 56   (AND a push arm: 90 runs pooled)
 *   preview-deploy.yml  pull_request 100  (pull_request only)
 *
 * So `event=pull_request` empties the listing for the first two and is
 * CORRECT for the last two. It therefore stays the default for every
 * workflow: dropping it unconditionally would widen `apps-visual.yml` from 56
 * PR runs to 90 pull_request+push runs, pooling its baseline-PUBLISH push arm
 * with its baseline-COMPARE pull_request arm in one median that a verdict
 * reads at a 10%-movement threshold. Pooling two populations inside the
 * instrument whose only job is measurement correctness is worse than the gap
 * it would close.
 *
 * `--event any` (or an explicit event name) opts out, for a workflow that
 * genuinely has no `pull_request` runs. `events` in the verdict output names
 * the event mix actually sampled, so a pooled population is never invisible.
 *
 * The day filter is kept for every workflow, so a verdict never scans the
 * whole run history.
 */
export const CI_WORKFLOW = "ci.yml";
export const DEFAULT_EVENT = "pull_request";

export function verdictListing(workflow, day, event = DEFAULT_EVENT) {
  const file = workflow ?? CI_WORKFLOW;
  const filter = !event || event === "any" ? "" : `event=${event}&`;
  return { workflow: file, query: `${filter}created=>=${day}` };
}

const pct = (share) => `${Math.round(share * 100)}%`;

export function renderMarkdown({
  days,
  wall,
  wallByRecency: byRecency,
  jobs,
  backlog,
  deploys,
  window: w,
  // Optional so a caller built before `billed` existed still renders.
  billed = null,
}) {
  const deployLine = deploys
    ? `merge→deploy p50 ${deploys.leadP50}m p90 ${deploys.leadP90}m · ${deploys.deployed}/${deploys.runs} deployed · ${deploys.undeployed} undeployed (oldest ${deploys.oldestUndeployedMin}m)`
    : "merge→deploy: not measured";
  // `window` states the history the sample really holds. Without it a fire
  // reads `window 7d` and reasons about runs the listing ceiling never
  // returned, and takes the two recency sides for halves when the older one can
  // be a sliver of the newer (#10009).
  const covered = w
    ? ` · sample covers ${round1(w.coveredDays)}d of ${w.requestedDays}d requested${w.listingCeilingHit ? " (listing ceiling hit)" : ""}, older side ${round1(Math.max(0, w.coveredDays - byRecency.cutoffDays))}d`
    : "";
  const head = [
    `window ${days}d · ${wall.runs} PR runs · CI wall p50 ${wall.p50}m p90 ${wall.p90}m (queue ${pct(wall.queueShareSlowest)} at p90) · newest ${round1(byRecency.cutoffDays)}d p50 ${byRecency.recent.p50}m p90 ${byRecency.recent.p90}m over ${byRecency.recent.runs} runs, older p50 ${byRecency.earlier.p50}m p90 ${byRecency.earlier.p90}m over ${byRecency.earlier.runs} runs${covered}`,
    // The goal's own unit (#11122) rides on the backlog line rather than
    // adding a fourth: `ci.yml` bills every job rounded up to the minute, so
    // billed and wall diverge by the rounding remainder and rank levers
    // differently — but the ledger quotes these three lines verbatim, and a
    // fourth would silently push the deploy line out of what a fire copies
    // (`docs/routines/mbe-dev-speed.md`; pinned by "keeps the header at three
    // lines").
    `backlog now: median queue ${backlog.medianQueueMin}m over ${backlog.jobs} jobs${
      billed
        ? ` · ci.yml billed ${billed.minPerRun} min/run (${billed.wallMinPerRun} spent, ${pct(billed.roundingTaxShare)} per-job rounding) · ${billed.minPerDay} billed min/day`
        : ""
    }`,
    deployLine,
  ];
  // Each statistic sits next to the same statistic over the newest side of the
  // window, so a cost that has stopped being produced cannot be read as a live
  // one. The medians are there because STEP 1e of the routine prompt ranks on
  // the median run time and screens queue waits on the median queue wait, so
  // the newest p90s alone cannot answer either question.
  const newest = (j, key) => (j.recent ? j.recent[key] : "-");
  const rows = jobs.map(
    (j, i) =>
      `| ${i + 1} | ${j.name} | ${j.runP50} | ${newest(j, "runP50")} | ${j.runP90} | ${newest(j, "runP90")} | ${j.queueP50} | ${newest(j, "queueP50")} | ${j.queueP90} | ${newest(j, "queueP90")} | ${pct(j.criticalShare)} | ${j.n} | ${newest(j, "n")} |`
  );
  const failures = Object.entries(deploys?.failuresByStep ?? {}).map(
    ([step, n]) => `- deploy failure: ${step} ×${n}`
  );
  return [
    ...head,
    "",
    "| Rank | Job | Median run (m) | Median run newest (m) | p90 run (m) | p90 run newest (m) | Median queue (m) | Median queue newest (m) | p90 queue (m) | p90 queue newest (m) | Critical path | n | n newest |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
    ...(failures.length ? ["", ...failures] : []),
    "",
  ].join("\n");
}

// ── I/O (CLI only) ───────────────────────────────────────────────────────

const REPO = "repos/{owner}/{repo}";
const JOB_JQ =
  "[.jobs[] | {name,conclusion,created_at,started_at,completed_at,steps:[.steps[]? | {name,conclusion}]}]";
const fetchJobs = (id) =>
  JSON.parse(gh(["api", `${REPO}/actions/runs/${id}/jobs?per_page=100`, "--jq", JOB_JQ]));
/**
 * The run fields every listing projects. Exported because it is pinned: `event`
 * feeds the verdict's `events` field, which exists so a pooled run population
 * can never be invisible to whoever reads the verdict — and `events` was
 * silently always `[]` until that one token was added here. Dropping it again
 * leaves every other test green, which is the regression this constant pins.
 */
export const RUN_PROJECTION = ".workflow_runs[] | {id,conclusion,run_attempt,created_at,event}";

const fetchRuns = (workflow, query) =>
  ghPaged(`${REPO}/actions/workflows/${workflow}/runs?${query}`, RUN_PROJECTION).map((l) =>
    JSON.parse(l)
  );

const flag = (argv, name, fallback) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : fallback;
};

function main(argv) {
  const now = new Date();
  const days = Number(flag(argv, "--days", 7));
  const sample = Number(flag(argv, "--sample", 60));
  const since = flag(argv, "--since", null);
  const day = (since ?? new Date(now.getTime() - days * 86_400_000).toISOString()).slice(0, 10);
  if (!Number.isFinite(days) || !Number.isFinite(sample) || Number.isNaN(ms(day))) {
    throw new Error("dev-speed-report: --days and --sample take numbers, --since an ISO timestamp");
  }

  // A flag whose value is missing or is itself a flag would otherwise fall
  // back to ci.yml / pull_request and print `runs: 0` — the exact silent
  // symptom this option exists to remove, reachable by a one-token typo.
  for (const name of ["--workflow", "--event"]) {
    const i = argv.indexOf(name);
    if (i >= 0 && (argv[i + 1] === undefined || argv[i + 1].startsWith("--"))) {
      throw new Error(`dev-speed-report: ${name} needs a value`);
    }
  }
  const workflow = flag(argv, "--workflow", CI_WORKFLOW);
  const event = flag(argv, "--event", DEFAULT_EVENT);
  // Name the flag the operator actually passed: a message naming `--workflow`
  // when only `--event` was given sends them to the wrong line of their own
  // command.
  const needSince = [
    workflow !== CI_WORKFLOW ? "--workflow" : null,
    event !== DEFAULT_EVENT ? "--event" : null,
  ].filter(Boolean);
  if (needSince.length && !since) {
    throw new Error(
      `dev-speed-report: ${needSince.join(", ")} needs --since; the main report's wall, billed, backlog and deploy statistics are defined over ci.yml PR runs only`
    );
  }
  const listing = verdictListing(workflow, day, event);
  const listed = fetchRuns(listing.workflow, listing.query);
  const picked = since
    ? verdictSample(listed, { since, sample })
    : selectGateSample(listed, sample);
  const sampled = picked.map((run) => ({ run, jobs: fetchJobs(run.id) }));

  if (since) {
    const job = flag(argv, "--job", null);
    if (!job) throw new Error("dev-speed-report: --since needs --job <name>");
    const verdict = verdictRows(sampled, { since, job, control: flag(argv, "--control", null) });
    process.stdout.write(JSON.stringify(verdict, null, 2) + "\n");
    return;
  }

  const liveJobs = listed.slice(0, BACKLOG_RUNS).flatMap((run) => fetchJobs(run.id));
  const deployRuns = fetchRuns(DEPLOY_WORKFLOW, `branch=main&created=>=${day}`)
    .slice(0, MAX_DEPLOY_RUNS)
    .map((run) => ({ ...run, jobs: fetchJobs(run.id) }));
  const coveredDays = round1(sampleCoveredDays(sampled, now.getTime(), days));
  const report = {
    date: now.toISOString(),
    days,
    listedRuns: listed.length,
    window: {
      requestedDays: days,
      coveredDays,
      oldestRun:
        sampled
          .map(({ run }) => run?.created_at)
          .filter(Boolean)
          .sort()[0] ?? null,
      listingCeilingHit: listed.length >= LISTING_CEILING,
    },
    wall: attributeWall(sampled),
    // Scaled by the span the listing actually covers, never the requested
    // `--days`: a truncated listing covers fewer (see `sampleCoveredDays`).
    billed: summarizeBilled(sampled, {
      runsPerDay: coveredDays ? round1(listed.length / coveredDays) : 0,
    }),
    wallByRecency: wallByRecency(sampled, now.getTime(), days),
    jobs: summarizeJobs(sampled, { now: now.getTime(), days }),
    backlog: backlogNow(liveJobs, now),
    deploys: summarizeDeploys(deployRuns, now),
  };
  process.stdout.write(
    argv.includes("--json") ? JSON.stringify(report, null, 2) + "\n" : renderMarkdown(report)
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2));
}
