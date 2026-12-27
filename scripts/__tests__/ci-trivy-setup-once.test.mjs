import { describe, it, expect } from "vitest";
import { getJob, loadWorkflow } from "../lib/workflow.mjs";

const CI = loadWorkflow("ci.yml");

const TRIVY_ACTION = "aquasecurity/trivy-action@";

/**
 * `Container Checks` runs four `trivy-action` steps, one per Dockerfile, and
 * every one of them used to re-do the same two setup steps before scanning:
 * `aquasecurity/setup-trivy` (restore the pinned binary from the tool cache)
 * and `actions/cache` (restore the day's CVE database into the shared
 * `cache-dir`). Measured on job 160928411483 (run 52046754252), group start to
 * `Running Trivy with options`: 7.86s / 8.00s / 8.47s / 9.32s, of which the
 * binary restore was 2.19s and the database restore 4.75s — so three of the
 * four jobs paid ~6.9s each to restore what the first step had already put on
 * disk, 20.8s of a 213s job.
 *
 * The binary lands on `$GITHUB_PATH`, which persists for every later step of
 * the job, and all four steps share one `cache-dir` (none of them overrides
 * the default), so the first step leaves both inputs in place for the rest.
 * `skip-setup-trivy` and `cache: false` on steps 2-4 therefore remove repeated
 * work, not a scan input: `TRIVY_CACHE_DIR` is handed to `entrypoint.sh` from
 * the `cache-dir` input, not from `cache`.
 *
 * Nothing here may narrow the gate. The scan is still run four times, over the
 * same four Dockerfiles, with the same scanners, severities, `exit-code: 1`
 * and SARIF output, which is what the per-step assertions below pin. The CVE
 * database is still restored once per job, on the same `cache-trivy-<date>`
 * key, so its freshness is unchanged — only the three redundant restores of it
 * are gone.
 */
describe("ci.yml installs Trivy once per Container Checks job", () => {
  const steps = getJob(CI, "containers").steps;
  const scans = steps.filter((s) => (s.uses ?? "").startsWith(TRIVY_ACTION));
  const [first, ...rest] = scans;

  it("still scans all four container images", () => {
    expect(scans.map((s) => s.with["scan-ref"])).toEqual([
      "services/users/Dockerfile",
      "services/reservations/Dockerfile",
      "services/agent/Dockerfile",
      "infrastructure/migrate/Dockerfile",
    ]);
  });

  it("installs the binary and restores the database on the first scan", () => {
    expect(first.with["skip-setup-trivy"]).toBeUndefined();
    expect(first.with.cache).toBeUndefined();
  });

  it.each(rest.map((s) => [s.name, s]))("%s reuses that install", (_name, step) => {
    expect(step.with["skip-setup-trivy"]).toBe(true);
    expect(step.with.cache).toBe(false);
  });

  it("keeps every scan on the one shared cache directory", () => {
    for (const step of scans) {
      expect(step.with["cache-dir"]).toBeUndefined();
    }
  });

  it.each(scans.map((s) => [s.name, s]))("%s still gates on the same findings", (_name, step) => {
    expect(step.with["scan-type"]).toBe("fs");
    expect(step.with.scanners).toBe("vuln,secret,misconfig");
    expect(step.with.severity).toBe("CRITICAL,HIGH");
    expect(String(step.with["exit-code"])).toBe("1");
    expect(step.with.format).toBe("sarif");
    expect(String(step.with["limit-severities-for-sarif"])).toBe("true");
  });

  it("pins one Trivy version across the four scans", () => {
    expect(new Set(scans.map((s) => s.uses)).size).toBe(1);
  });
});
