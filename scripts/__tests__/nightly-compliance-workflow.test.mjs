import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { getJob, getStep, loadWorkflow } from "../lib/workflow.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const SCRIPTS_DIR = resolve(ROOT, "scripts");
const WORKFLOW = loadWorkflow("nightly-compliance.yml");
/** `ci.yml`'s step, so this file's cache key cannot drift away from it. */
const ciLocalCache = getStep(
  getJob(loadWorkflow("ci.yml"), "prepare"),
  "Restore turbo local cache"
);

/**
 * One named step from the parsed workflow (scripts/lib/workflow.mjs, #6393).
 * Bash comments inside `run:` survive parsing, so the `stripComments` /
 * trailing-reason-comment assertions below still see them in `step.run`.
 *
 * @param {string} stepName
 */
function stepNamed(stepName) {
  const step = Object.values(WORKFLOW.jobs)
    .flatMap((job) => job.steps)
    .find((candidate) => candidate.name === stepName);
  if (!step) throw new Error(`nightly-compliance.yml has no step named "${stepName}"`);
  return step;
}

/**
 * Drop full-line `#` comments (bash comments always start the line, after
 * whitespace). Used before matching real invocations/values so an
 * explanatory comment that mentions the old buggy shape in prose — e.g.
 * "used to pipe into `head -25`" — doesn't itself trip the regression
 * assertion it's describing.
 *
 * @param {string} text
 * @returns {string}
 */
function stripComments(text) {
  return text
    .split("\n")
    .filter((l) => !l.trim().startsWith("#"))
    .join("\n");
}

describe("nightly-compliance.yml job budget (#8376)", () => {
  const job = WORKFLOW.jobs.scan;

  it("backs turbo with the same GitHub-cache remote cache ci.yml uses, before the build step", () => {
    const names = job.steps.map((s) => s.name);
    const cacheIdx = job.steps.findIndex((s) => /rharkor\/caching-for-turbo/.test(s.uses ?? ""));
    expect(cacheIdx).toBeGreaterThan(-1);
    expect(cacheIdx).toBeLessThan(names.indexOf("Lint, typecheck, test"));
  });

  it("restores the per-checkout .turbo/cache directory", () => {
    const restore = job.steps.find(
      (s) => /actions\/cache@/.test(s.uses ?? "") && s.with?.path === ".turbo/cache"
    );
    expect(restore).toBeDefined();
  });

  it("restores it on ci.yml's key, fallback included (#10009)", () => {
    // This was the one of the 18 `.turbo/cache` sites that no test pinned to
    // ci.yml: removing its restore-keys fallback left all 66 turbo-cache
    // assertions green, while every other workflow file failed 1-3. The four
    // sibling consistency tests (cli-build-turbo-cache, e2e-turbo-cache,
    // rialto-web-e2e-turbo-cache, visual-screenshot-turbo-cache) assert this
    // same equality for the other 17 sites.
    const restore = job.steps.find(
      (s) => /actions\/cache@/.test(s.uses ?? "") && s.with?.path === ".turbo/cache"
    );
    expect(restore).toBeDefined();
    expect(restore.with.key).toBe(ciLocalCache.with.key);
    expect(restore.with["restore-keys"]).toBe(ciLocalCache.with["restore-keys"]);
  });

  it("budgets the job above the measured 17-21 min passing run (20 min was a knife-edge)", () => {
    // Measured: 10-27 and 11-01 passing runs spent 12.4-15 min in
    // "Lint, typecheck, test" plus 3-4.5 min in the ACMM audit.
    expect(job["timeout-minutes"]).toBeGreaterThanOrEqual(35);
  });
});

describe("nightly-compliance.yml Lint, typecheck, test step", () => {
  const step = stepNamed("Lint, typecheck, test").run;

  // Regression test for the falsifiability bug: GitHub Actions' default
  // shell is `bash -e {0}` (no pipefail). `pnpm "$cmd"` run as a bare
  // statement aborts the whole step the instant it exits non-zero, so a
  // following `cmd_status=$?` line never executes — the FAILED branch was
  // dead code for the workflow's entire 100-day life. Reproduced locally:
  // an `ok, ok, fail` loop of that exact shape exits early and never prints
  // a FAILED line.
  it("captures the command's exit status in an -e-safe form, never a bare statement", () => {
    // The command is built into an `argv` array first (so `test` can carry
    // its own flags) and then invoked once. Assignment lines are not
    // invocations and cannot abort the step; `"${argv[@]}"` is the one line
    // that runs anything, and it is the line that has to be guarded.
    const lines = stripComments(step).split("\n");
    const invocationLines = lines.filter(
      (l) => l.includes('"${argv[@]}"') || (l.includes('pnpm "$cmd"') && !/\w+=\(/.test(l))
    );

    expect(invocationLines.length).toBeGreaterThan(0);

    for (const line of invocationLines) {
      const trimmed = line.trim();
      const isGuarded = trimmed.startsWith("if ") || trimmed.includes("||");
      expect(
        isGuarded,
        `"${line}" invokes the command without an if/|| guard — a non-zero ` +
          "exit here aborts the step under bash -e before any status can be read"
      ).toBe(true);
    }
  });

  it("never reintroduces the dead bare-statement-then-$? shape", () => {
    expect(step).not.toMatch(/pnpm "\$cmd"[^\n]*\n\s*cmd_status=\$\?/);
    expect(step).not.toMatch(/"\$\{argv\[@\]\}"[^\n]*\n\s*cmd_status=\$\?/);
  });

  // Regression test for the ten-red-nights bug (#5203 … #5517). The nightly
  // ran bare `pnpm test`, which takes turbo's default concurrency of 10,
  // while ci.yml's Test job has been capped at 2 since #4519 — so the
  // nightly ran the same suite at 5x the parallelism of the gate that stays
  // green. Measured on one machine, same commit, same cold cache: default
  // concurrency failed (`@mbe/rialto-web#test`, page-registry.test.ts timing
  // out at 15000ms), `--concurrency=2` passed all 50 tasks. That is one run
  // per setting, not 50 runs — the CI-side A/B in #4558 is still unrun.
  it("ignores the turbo cache for the test task so every test executes (#15730)", () => {
    const testInvocation = stripComments(step)
      .split("\n")
      .find((l) => /^\s*test\)/.test(l));

    expect(testInvocation, "no `test)` case branch").toBeTruthy();
    expect(testInvocation).toMatch(/--force\b/);
  });

  it("runs the test task at the same concurrency cap ci.yml's Test job uses", () => {
    const body = stripComments(step);
    const testInvocation = body.split("\n").find((l) => /^\s*test\)/.test(l));

    expect(
      testInvocation,
      "no `test)` case branch — the test task must carry its own concurrency cap"
    ).toBeTruthy();
    expect(testInvocation).toMatch(/--concurrency=(\d+)/);

    const nightlyCap = Number(testInvocation.match(/--concurrency=(\d+)/)[1]);
    // Pin the property, not a line shape: #13849 replaced the literal task in
    // `pnpm turbo run ...` with a loop over matrix tasks.
    const ciTestRun = getStep(
      getJob(loadWorkflow("ci.yml"), "test"),
      "Run tests with coverage"
    ).run;
    const ciCaps = [...ciTestRun.matchAll(/--concurrency=(\d+)/g)].map((m) => Number(m[1]));

    expect(ciCaps.length, "ci.yml's test job no longer declares a concurrency cap").toBeGreaterThan(
      0
    );
    expect(
      nightlyCap,
      `nightly runs the test task at --concurrency=${nightlyCap} while ci.yml ` +
        `caps it at ${ciCaps.join("/")}. A nightly more parallel than the green ` +
        "gate re-creates the timeout treadmill of #5203…#5517."
    ).toBeLessThanOrEqual(Math.min(...ciCaps));
  });

  // Regression test for the un-diagnosable report (#5517). `tail -10` of a
  // turbo transcript is always `Tasks:`/`Failed:` and never the failing
  // test, so ten consecutive nightly issues named a package and nothing else.
  it("quotes the failure through the summarizer, never a bare tail", () => {
    const body = stripComments(step);

    expect(body).toMatch(/node scripts\/summarize-task-failure\.mjs "\/tmp\/\$cmd\.out"/);
    expect(
      body,
      "the failure branch is back to `tail -N` of the captured output, which " +
        "cannot reach the failing test name in a turbo transcript"
    ).not.toMatch(/tail -\d+ "\/tmp\/\$cmd\.out"/);
  });
});

describe("nightly-compliance.yml captured-output artifact", () => {
  // The in-issue summary is capped by design, so the full transcripts have to
  // stay retrievable — otherwise diagnosing a nightly failure still means
  // reproducing it by hand, which is what #5517 cost.
  it("uploads the captured command output, even when the run failed", () => {
    const step = stepNamed("Upload captured command output");

    expect(step.if).toMatch(/^always\(\)$/);
    expect(step.uses).toMatch(/^actions\/upload-artifact@[0-9a-f]{40}$/);
    expect(step.with.path).toBe("/tmp/*.out");
  });
});

describe("nightly-compliance.yml Run gating scripts step", () => {
  const step = stepNamed("Run gating scripts").run;

  // Regression test for the coverage bug: the loop scanned scripts/check-*.js
  // only, silently never running the 14 scripts/check-*.mjs gating scripts
  // (check-ai-antipatterns, check-orphaned-tests, etc.) for the workflow's
  // whole life. `ls -1 scripts/check-*.js | wc -l` is 7; `ls -1 scripts/check-*`
  // is 21.
  it("globs both scripts/check-*.js and scripts/check-*.mjs", () => {
    expect(step).toMatch(/for script in[^\n]*scripts\/check-\*\.js[^\n]*scripts\/check-\*\.mjs/);
  });

  it("has no glob extension gap against what's actually on disk", () => {
    const files = readdirSync(SCRIPTS_DIR, { withFileTypes: true })
      .filter((d) => d.isFile() && /^check-.+\.[a-z]+$/i.test(d.name))
      .map((d) => d.name);
    expect(files.length).toBeGreaterThan(0);

    const globExtensions = [...step.matchAll(/scripts\/check-\*\.([a-z]+)/g)].map((m) => m[1]);
    const extensionsOnDisk = new Set(files.map((f) => f.split(".").pop()));
    const uncoveredExtensions = [...extensionsOnDisk].filter(
      (ext) => !globExtensions.includes(ext)
    );

    expect(
      uncoveredExtensions,
      `scripts/check-*.<ext> extensions on disk with no glob coverage in the ` +
        `workflow: ${uncoveredExtensions.join(", ")}. A new check-*.<ext> file ` +
        "of an unglobbed extension would silently never run — widen the glob " +
        "or name it explicitly in the exclusion list."
    ).toEqual([]);
  });

  it("names any excluded script explicitly, with a reason, never by narrowing the glob", () => {
    const excludedBlock = step.match(/excluded=\(([\s\S]*?)\n\s*\)/);
    expect(
      excludedBlock,
      "gating-scripts step has no `excluded=(...)` array to hold documented exclusions"
    ).toBeTruthy();

    const excludedLines = excludedBlock[1].split("\n").filter((l) => l.trim().startsWith('"'));
    for (const line of excludedLines) {
      expect(line, `exclusion line "${line}" has no trailing reason comment`).toMatch(
        /^\s*"[^"]+"\s*#\s*\S/
      );
    }

    // The scripts known (measured, not assumed) to be nightly-inappropriate
    // must stay named here — check-endpoint.mjs is a library CLI that exits 1
    // on a bare invocation with no args (always "fails" without checking
    // anything), check-dep-sync.mjs shells to unpinned `npx depcheck` per
    // workspace package (measured at 4m33s wall time for a single full run),
    // and check-deploy-sha.mjs requires --url/--expected-sha runtime args
    // from a real deploy event with no bare invocation (#5076/#5102 — it
    // failed every nightly run with a usage error before being added here).
    const excludedNames = [...excludedBlock[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect(excludedNames).toEqual(
      expect.arrayContaining(["check-endpoint", "check-dep-sync", "check-deploy-sha"])
    );
  });

  // The nightly job never runs `pnpm build`, so under CI=true check-sri-built
  // reports "dist missing after build" for every app: a false drift issue
  // each night (#12342). CI's Build job runs it via repo-audit after the build.
  it("excludes check-sri-built, which needs built dist output the nightly never makes", () => {
    const excludedBlock = step.match(/excluded=\(([\s\S]*?)\n\s*\)/);
    const excludedNames = [...excludedBlock[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect(excludedNames).toContain("check-sri-built");
  });

  // Live-credential and argument-required scripts run in their dedicated
  // workflows (infra-drift-audit.yml, ci.yml Build, check-provider-scopes.yml);
  // invoking them bare in nightly-compliance creates permanent false drift (#13354).
  it("excludes live-credential and arg-required scripts that run in dedicated workflows (#13354)", () => {
    const excludedBlock = step.match(/excluded=\(([\s\S]*?)\n\s*\)/);
    const excludedNames = [...excludedBlock[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect(excludedNames).toEqual(
      expect.arrayContaining([
        "check-live-infra-drift",
        "check-prisma-migrate-diff",
        "check-provider-scopes",
      ])
    );
  });

  // check-ci-root-cause requires --pr <N> from a pull_request event and runs in
  // ci-root-cause.yml; invoking it bare in nightly-compliance fails every night
  // with a usage error (#13876).
  it("excludes check-ci-root-cause, which needs a --pr <N> arg and runs in ci-root-cause.yml (#13876)", () => {
    const excludedBlock = step.match(/excluded=\(([\s\S]*?)\n\s*\)/);
    const excludedNames = [...excludedBlock[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect(excludedNames).toContain("check-ci-root-cause");
  });

  it("still captures each script's exit status via if, not a masked bare call", () => {
    expect(step).toMatch(/if node "\$script"[^\n]*; then/);
  });

  // Regression test for #10381: telemetry left main for the metrics-data branch
  // (#9865), and metrics-store throws without a .metrics-data checkout. The pull
  // ran after this loop, so check-queue-telemetry-dupes failed every night.
  it("runs after the metrics-data checkout, so telemetry-reading checks can find it", () => {
    const names = WORKFLOW.jobs.scan.steps.map((s) => s.name);
    const pull = names.indexOf("Check out metrics-data");
    expect(pull, "nightly-compliance.yml has no metrics-data checkout step").toBeGreaterThan(-1);
    expect(pull).toBeLessThan(names.indexOf("Run gating scripts"));
  });
});

describe("nightly-compliance.yml Run ACMM audit step", () => {
  const step = stepNamed("Run ACMM audit").run;

  // Regression test: the step used to pipe straight into `head -25` with no
  // pipefail, masking the audit's exit status, and — measured against a real
  // run (47 lines total) — truncating the report before the verdict lines
  // (`Behavioral gates (strict):` onward) ever printed.
  it("captures the audit's real exit status via an if, not a masked pipe", () => {
    expect(step).toMatch(/if node plugins\/acmm\/scripts\/audit\.js[^\n]*; then/);
    expect(step).not.toMatch(/audit\.js[^\n]*\|\s*head/);
  });

  it("emits a drift-visible ✓/✗ marker into the report for both outcomes", () => {
    expect(step).toMatch(/✓[^\n]*acmm audit/i);
    expect(step).toMatch(/✗[^\n]*acmm audit/i);
  });

  it("does not truncate the excerpt back down to the size that swallowed the verdict", () => {
    const headMatches = [...stripComments(step).matchAll(/head -(\d+)/g)].map((m) => Number(m[1]));
    expect(headMatches.length).toBeGreaterThan(0);
    for (const n of headMatches) {
      // A real run is 47 lines; -25 is the exact bound that cut the report
      // off mid-section last time. Anything at or below that reintroduces
      // the bug.
      expect(n).toBeGreaterThan(25);
    }
  });
});

describe("nightly-compliance.yml Detect drift step", () => {
  const step = stepNamed("Detect drift").run;

  it("does not weaken the ✗ contract that drift detection keys on", () => {
    expect(step).toMatch(/grep -q '✗' \/tmp\/report\.md/);
  });

  // Regression test: `grep -c` on zero matches still prints "0" but exits 1,
  // so `|| echo 0` fired on every clean run and printed a second "0" on its
  // own line, splitting the summary across two lines instead of one.
  it("does not use the || echo 0 fallback that double-printed the count", () => {
    expect(step).not.toMatch(/grep -c '[✗✓]' \/tmp\/report\.md \|\| echo 0/);
  });
});

describe("nightly-compliance.yml File meta-improvement issue if drift detected step (#5084)", () => {
  const step = stepNamed("File meta-improvement issue if drift detected").run;

  // Regression test for the bug this issue reports: the dedupe key used to
  // be keyed on `today` alone, so a persistent failure filed a fresh issue
  // every single night instead of being recognised as the same bug.
  it("no longer dedupes on the date alone", () => {
    expect(step).not.toMatch(/--dedupe-key "nightly-compliance-drift-\$\{today\}"/);
    expect(step).not.toMatch(/--search-text "\$title"/);
  });

  it("computes a stable signature via the shared signature module, not inline date logic", () => {
    expect(step).toMatch(/node scripts\/print-drift-signature\.mjs/);
    expect(step).toMatch(/--dedupe-key "nightly-compliance-drift-\$\{signature\}"/);
    expect(step).toMatch(/--search-text "\$signature"/);
  });

  it("embeds the signature as a machine-readable HTML-comment marker in the issue body", () => {
    expect(step).toMatch(/<!-- nightly-compliance-signature: \$\{signature\} -->/);
  });

  it("comments on a matched open issue instead of silently skipping", () => {
    expect(step).toMatch(/--comment-body-file \/tmp\/drift-comment\.md/);
  });

  it("still keeps the date in the title for readability", () => {
    expect(step).toMatch(/title="\[nightly-compliance \$\{today\}\] Drift detected"/);
  });

  it("captures the filed/matched issue number as a step output for the completion sweep", () => {
    expect(step).toMatch(/echo "issue-number=\$\{issue_number\}" >> "\$GITHUB_OUTPUT"/);
  });
});

describe("nightly-compliance.yml Close superseded nightly-compliance issues step (#5454)", () => {
  const closeStep = stepNamed("Close superseded nightly-compliance issues");
  const step = closeStep.run;

  // Regression test for the meta-issue this fixes: #5084 stopped duplicate
  // filing but nothing ever closed an OLDER superseded issue, so 8 near-
  // identical issues stayed open across 09-02 to 09-16.
  it("runs the sweep script, excluding this run's own filed/matched issue", () => {
    expect(step).toMatch(/node scripts\/sweep-nightly-compliance\.mjs/);
    expect(step).toMatch(/--exclude-issue "\$\{ISSUE_NUMBER\}"/);
    expect(closeStep.env.ISSUE_NUMBER).toBe("${{ steps.file-issue.outputs.issue-number }}");
  });

  it("links the sweep to the newest issue, not a silent close", () => {
    expect(step).toMatch(/--new-issue-url "\$new_issue_url"/);
  });

  it("only runs when drift was actually filed this run", () => {
    expect(closeStep.if).toMatch(/steps\.drift\.outputs\.drift == 'true'/);
    expect(closeStep.if).toMatch(/steps\.file-issue\.outputs\.issue-number != ''/);
  });
});

describe("nightly-compliance.yml concurrency (#8376)", () => {
  it("never lets a manual dispatch cancel the scheduled run", () => {
    // The health detector counts this workflow's `cancelled` runs as timeouts, so a
    // superseded scheduled run must be impossible: the group is split per event.
    const raw = readFileSync(resolve(ROOT, ".github/workflows/nightly-compliance.yml"), "utf8");
    const group = raw.match(/^concurrency:\n(?:\s+#.*\n)*\s+group:\s*(.+)$/m)?.[1] ?? "";
    expect(group).toContain("github.event_name");
  });
});
