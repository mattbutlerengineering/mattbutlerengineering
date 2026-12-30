/**
 * #10009: a service container's health-check INTERVAL is how long a job waits
 * after the container is already serving before the runner is allowed to notice.
 * `ci.yml`'s `build` job declared `--health-interval 10s`, so postgres — which
 * accepts connections about a second after start — still held the job until the
 * first probe fired at 10s. `Initialize containers` is step 2 of that job and
 * runs before any step of its own, so every second of it is serial dead time:
 * measured at 20.5 runner-min/day over the 527 PR `ci.yml` runs of
 * 2026-11-30..12-07 (p50 21s, p90 24s).
 *
 * The fix is to probe more often WITHOUT becoming less tolerant, so both halves
 * are pinned here:
 *
 *   interval <= MAX_INTERVAL_S   a ready container is noticed promptly
 *   interval * retries >= MIN_GRACE_S   a slow container gets at least as long
 *                                       as it did before to come up
 *
 * The second assertion is the one that matters for correctness. Shortening the
 * interval alone would cut the grace period by the same factor (10s x 5 = 50s
 * down to 2s x 5 = 10s) and turn a slow-starting container from "healthy a few
 * seconds late" into a failed job. Raising `--health-retries` in step keeps the
 * deadline exactly where it was; nothing here lets an unhealthy container
 * through, because the gate is still `--health-cmd` passing.
 *
 * Every service container in every workflow is checked, not a named few: a rule
 * that covers all but one site reads exactly like a rule that covers them all.
 */
import { describe, it, expect } from "vitest";
import { listWorkflowFiles, loadWorkflow } from "../lib/workflow.mjs";

/** A ready container must be noticed within this many seconds of being ready. */
const MAX_INTERVAL_S = 5;
/** Total time a slow container gets to pass its health check, at minimum. */
const MIN_GRACE_S = 50;

const SECONDS = { ms: 0.001, s: 1, m: 60, h: 3600 };

/** Parses a docker duration ("10s", "1m", "500ms") into seconds; null if absent. */
function durationSeconds(options, flag) {
  const match = new RegExp(`--${flag}\\s+(\\d+)(ms|s|m|h)?`).exec(options);
  if (match === null) return null;
  return Number(match[1]) * SECONDS[match[2] ?? "s"];
}

/**
 * Every `{ workflow, job, service, options }` that declares a health check.
 *
 * Keyed on ANY `--health-*` flag, not on `--health-cmd`: an image can carry its
 * own Dockerfile `HEALTHCHECK`, so a service that sets only `--health-interval`
 * is still health-checked and still pays the interval. Filtering on
 * `--health-cmd` would let that service keep the dead time this rule removes
 * while the suite stayed green.
 */
function healthCheckedServices() {
  const found = [];
  for (const file of listWorkflowFiles()) {
    const workflow = loadWorkflow(file);
    for (const [jobId, job] of Object.entries(workflow.jobs)) {
      for (const [serviceId, service] of Object.entries(job.services ?? {})) {
        const options = service?.options ?? "";
        if (!/--health-/.test(options)) continue;
        found.push({ file, jobId, serviceId, options });
      }
    }
  }
  return found;
}

const SERVICES = healthCheckedServices();

/**
 * Every site, spelled out. An inequality floor cannot tell "a new service
 * appeared" from "a service stopped being graded": at `>= 3` against 4 real
 * sites, deleting e2e.yml's redis block left the suite green having silently
 * stopped grading a site. Adding or removing a service container is a
 * deliberate one-line edit here.
 */
const EXPECTED_SITES = [
  "backup-verify.yml:verify-backup.postgres",
  "ci.yml:build.postgres",
  "e2e.yml:hospitality-e2e.postgres",
  "e2e.yml:hospitality-e2e.redis",
  "load-test-booking.yml:booking-load-test.postgres",
];
const siteLabel = (s) => `${s.file}:${s.jobId}.${s.serviceId}`;

describe("workflow service containers probe health promptly (#10009)", () => {
  it("grades exactly the health-checked service containers this repo has", () => {
    // Fails closed in both directions: a vacuous empty list, and a site that
    // quietly stopped being enumerated.
    expect(SERVICES.map(siteLabel).sort()).toEqual(EXPECTED_SITES);
  });

  it.each(SERVICES.map((s) => [`${s.file} ${s.jobId}.${s.serviceId}`, s]))(
    "%s probes often enough to notice a ready container",
    (_label, service) => {
      const interval = durationSeconds(service.options, "health-interval");
      expect(interval, `${service.file} ${service.jobId}.${service.serviceId}`).not.toBeNull();
      expect(interval).toBeLessThanOrEqual(MAX_INTERVAL_S);
    }
  );

  it.each(SERVICES.map((s) => [`${s.file} ${s.jobId}.${s.serviceId}`, s]))(
    "%s still allows a slow container the full grace period",
    (_label, service) => {
      const interval = durationSeconds(service.options, "health-interval");
      const retries = Number(/--health-retries\s+(\d+)/.exec(service.options)?.[1] ?? NaN);
      expect(retries, `${service.file} ${service.jobId}.${service.serviceId}`).not.toBeNaN();
      expect(interval * retries).toBeGreaterThanOrEqual(MIN_GRACE_S);
    }
  );
});
