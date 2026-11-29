/**
 * Contract tests for scripts/check-dep-sync.mjs — the `Dependency Sync` CI
 * gate (a step of ci.yml job `static-checks`, #10010).
 *
 * The defect class under test: fail-open accounting. `totalGaps` was only
 * incremented in the success branch, so a run where depcheck failed for every
 * package (registry blip, npx resolution failure, non-zero exit with empty
 * stdout) printed one ⚠️ per package and then `✅ Workspace dependency sync
 * verified.` with exit 0 — indistinguishable from a run that audited all 28
 * packages and found nothing.
 *
 * Style follows hook-input.test.mjs: execute the real script inside a
 * throwaway sandbox with a stub `npx` on PATH, rather than asserting on
 * source text.
 */

import { describe, it, expect, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  classifyDepcheckResult,
  evaluateDepSync,
  auditPackages,
  parseResolvedBin,
  resolveAuditScope,
  parseScopeEnv,
  AUDIT_CONCURRENCY,
} from "../check-dep-sync.mjs";

const REPO_ROOT = resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const SCRIPT = join(REPO_ROOT, "scripts", "check-dep-sync.mjs");

const cleanups = [];
afterEach(() => {
  while (cleanups.length) rmSync(cleanups.pop(), { recursive: true, force: true });
});

/** The shape a healthy depcheck emits for a package with no findings. */
const CLEAN_PAYLOAD =
  '{"dependencies":[],"devDependencies":[],"missing":{},"using":{},"invalidFiles":{},"invalidDirs":{}}';

/** A depcheck run that never produces output — registry blip / npx failure. */
const STUB_SPAWN_FAILURE = `#!/bin/sh
case "$*" in *--package*) echo "$DEP_SYNC_STUB_DEPCHECK"; exit 0 ;; esac
echo "npm ERR! ECONNRESET registry unreachable" >&2
exit 1
`;

/** Fails every invocation, including the priming `--version` call. */
const STUB_SPAWN_FAILURE_ALWAYS = `#!/bin/sh
echo "npm ERR! ECONNRESET registry unreachable" >&2
exit 1
`;

/** Answers clean for every package. */
const STUB_ALL_CLEAN = `#!/bin/sh
case "$*" in *--package*) echo "$DEP_SYNC_STUB_DEPCHECK"; exit 0 ;; esac
echo '${CLEAN_PAYLOAD}'
`;

/** Clean for apps/site, spawn failure for everything else. */
const STUB_MIXED = `#!/bin/sh
case "$*" in
  *--package*) echo "$DEP_SYNC_STUB_DEPCHECK" ;;
  *apps/site*) echo '${CLEAN_PAYLOAD}' ;;
  *) echo "npm ERR! ECONNRESET registry unreachable" >&2; exit 1 ;;
esac
`;

/** Reports two missing dependencies (depcheck itself exits non-zero then). */
const STUB_MISSING_DEPS = `#!/bin/sh
case "$*" in *--package*) echo "$DEP_SYNC_STUB_DEPCHECK"; exit 0 ;; esac
echo '{"dependencies":[],"devDependencies":[],"missing":{"lodash":["src/a.js"],"zod":["src/b.js"]},"using":{},"invalidFiles":{},"invalidDirs":{}}'
exit 255
`;

/**
 * Valid JSON with no \`missing\` key at all — the shape a future depcheck
 * major that restructures its output would produce. Must never read as clean.
 */
const STUB_SHAPE_DRIFT = `#!/bin/sh
case "$*" in *--package*) echo "$DEP_SYNC_STUB_DEPCHECK"; exit 0 ;; esac
echo '{"issues":{"missing":{}}}'
`;

/**
 * Records one `start`/`end` line per invocation in $DEP_SYNC_STUB_LOG while
 * holding the slot open, so a test can tell an overlapping fan-out from a
 * serial one by reading the interleaving.
 */
const STUB_RECORDS_OVERLAP = `#!/bin/sh
case "$*" in *--package*)
  echo "prime-start" >> "$DEP_SYNC_STUB_LOG"
  sleep 0.2
  echo "prime-end" >> "$DEP_SYNC_STUB_LOG"
  echo "$DEP_SYNC_STUB_DEPCHECK"
  exit 0 ;;
esac
echo "start" >> "$DEP_SYNC_STUB_LOG"
sleep 0.4
echo "end" >> "$DEP_SYNC_STUB_LOG"
echo '${CLEAN_PAYLOAD}'
`;

/**
 * Logs the basename of the program it was invoked as, one line per
 * invocation, in $DEP_SYNC_STUB_LOG. Installed as both `npx` and `depcheck`,
 * so the log distinguishes "resolved once, then ran depcheck directly" from
 * "shelled out to npx per package".
 */
const STUB_LOGS_PROGRAM = `#!/bin/sh
basename "$0" >> "$DEP_SYNC_STUB_LOG"
case "$*" in *--package*) echo "$DEP_SYNC_STUB_DEPCHECK"; exit 0 ;; esac
case "$*" in *--version*) echo "1.4.7"; exit 0 ;; esac
echo '${CLEAN_PAYLOAD}'
`;

/** Resolves to a path that does not exist — the gate must fail closed. */
const STUB_RESOLVES_MISSING = `#!/bin/sh
case "$*" in *--package*) echo "/nonexistent/depcheck"; exit 0 ;; esac
echo '${CLEAN_PAYLOAD}'
`;

/** Resolves to nothing at all (exit 0, empty stdout) — also fail closed. */
const STUB_RESOLVES_NOTHING = `#!/bin/sh
case "$*" in *--package*) exit 0 ;; esac
echo '${CLEAN_PAYLOAD}'
`;

/**
 * Build a sandbox workspace: `packages` are workspace-relative dirs (each gets
 * a package.json so the walk discovers it), `npxStub` is the shell script that
 * will shadow the real npx for the script's depcheck spawns.
 */
function makeFixture({ packages, npxStub }) {
  const root = mkdtempSync(join(tmpdir(), "dep-sync-"));
  cleanups.push(root);
  for (const pkg of packages) {
    const dir = join(root, pkg);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: pkg.replace(/\//g, "-") }));
  }
  const bin = join(root, "stub-bin");
  mkdirSync(bin);
  // The same script serves as both the `npx` that answers the one resolution
  // call and the `depcheck` that resolution points at, so a stub describes one
  // behaviour and the log tells the two invocation paths apart.
  for (const name of ["npx", "depcheck"]) {
    writeFileSync(join(bin, name), npxStub);
    chmodSync(join(bin, name), 0o755);
  }
  return { root, bin, depcheck: join(bin, "depcheck") };
}

function runScript({ root, bin }, extraEnv = {}) {
  return spawnSync(process.execPath, [SCRIPT], {
    cwd: root,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      DEP_SYNC_STUB_DEPCHECK: join(bin, "depcheck"),
      ...extraEnv,
    },
  });
}

describe("check-dep-sync gate accounting", () => {
  it("fails the gate when every package fails to audit (never a hollow green)", () => {
    const fixture = makeFixture({
      packages: ["apps/site", "packages/lib"],
      npxStub: STUB_SPAWN_FAILURE,
    });
    const run = runScript(fixture);

    // A gate that audited zero packages must never report success.
    expect(run.status).toBe(1);
    expect(run.stdout).not.toContain("Workspace dependency sync verified");
  });

  it("fails when some packages audit and some fail", () => {
    const fixture = makeFixture({
      packages: ["apps/site", "packages/lib"],
      npxStub: STUB_MIXED,
    });
    const run = runScript(fixture);

    expect(run.status).toBe(1);
    expect(run.stdout).not.toContain("Workspace dependency sync verified");
    expect(run.stderr).toContain("could not be audited");
  });

  it("fails when zero packages are discovered (never a silent pass)", () => {
    const fixture = makeFixture({ packages: [], npxStub: STUB_ALL_CLEAN });
    const run = runScript(fixture);

    expect(run.status).toBe(1);
    expect(run.stdout).not.toContain("Workspace dependency sync verified");
    expect(run.stderr).toContain("No workspace packages discovered");
  });

  it("passes and prints the success line when every package audits cleanly", () => {
    const fixture = makeFixture({
      packages: ["apps/site", "packages/lib", "services/api", "tools/cli"],
      npxStub: STUB_ALL_CLEAN,
    });
    const run = runScript(fixture);

    expect(run.status).toBe(0);
    expect(run.stdout).toContain("✅ Workspace dependency sync verified.");
  });

  it("fails with the count when a package has missing dependencies", () => {
    const fixture = makeFixture({
      packages: ["apps/site"],
      npxStub: STUB_MISSING_DEPS,
    });
    const run = runScript(fixture);

    expect(run.status).toBe(1);
    expect(run.stderr).toContain("Total dependency gaps found: 2");
    expect(run.stderr).toContain("lodash");
    expect(run.stderr).toContain("zod");
  });

  it("treats a payload without a `missing` key as failed-to-audit, never clean", () => {
    const fixture = makeFixture({
      packages: ["apps/site"],
      npxStub: STUB_SHAPE_DRIFT,
    });
    const run = runScript(fixture);

    expect(run.status).toBe(1);
    expect(run.stdout).not.toContain("All imports matched");
    expect(run.stdout).not.toContain("Workspace dependency sync verified");
  });
});

describe("classifyDepcheckResult", () => {
  it("classifies empty stdout as failed", () => {
    expect(classifyDepcheckResult("").outcome).toBe("failed");
  });

  it("classifies the no-missing-key drift shape as failed", () => {
    expect(classifyDepcheckResult('{"issues":{}}').outcome).toBe("failed");
    expect(classifyDepcheckResult('{"missing":null}').outcome).toBe("failed");
    expect(classifyDepcheckResult('{"missing":["lodash"]}').outcome).toBe("failed");
  });

  it("classifies an empty missing object as clean and a populated one as gaps", () => {
    expect(classifyDepcheckResult(CLEAN_PAYLOAD).outcome).toBe("clean");
    expect(classifyDepcheckResult('{"missing":{"lodash":["src/a.js"]}}')).toEqual({
      outcome: "gaps",
      missing: ["lodash"],
    });
  });
});

describe("depcheck tool pin", () => {
  // Same class as the Pulumi runner-image float (gotchas.md § Pulumi / R2,
  // pulumi-cli-pin.test.mjs): an unpinned `npx depcheck` runs whatever the
  // registry serves today. A future major that restructures its JSON would
  // make every package read as failed-to-audit at best — pin exactly.
  it("pins depcheck to an exact version, not a range or a bare name", async () => {
    const { DEPCHECK_SPEC } = await import("../check-dep-sync.mjs");
    expect(DEPCHECK_SPEC).toMatch(/^depcheck@\d+\.\d+\.\d+$/);
  });

  it("resolves depcheck through the pinned spec", async () => {
    const { RESOLVE_ARGS, DEPCHECK_SPEC } = await import("../check-dep-sync.mjs");
    expect(RESOLVE_ARGS).toContain(DEPCHECK_SPEC);
  });
});

describe("static-checks job (hosts Dependency Sync, #10012) in ci.yml", () => {
  // Parsed textually rather than with a YAML library, matching the precedent
  // in ci-node-matrix.test.mjs and pulumi-cli-pin.test.mjs.
  it("declares timeout-minutes", () => {
    const workflow = readFileSync(join(REPO_ROOT, ".github", "workflows", "ci.yml"), "utf8");
    const jobStart = workflow.indexOf("\n  static-checks:");
    expect(jobStart).toBeGreaterThan(-1);
    const rest = workflow.slice(jobStart + 1);
    const nextJob = rest.slice(1).search(/\n {2}[\w-]+:/);
    const jobBlock = nextJob === -1 ? rest : rest.slice(0, nextJob + 1);
    expect(jobBlock).toMatch(/^\s+timeout-minutes:\s*\d+$/m);
  });
});

describe("parseResolvedBin", () => {
  it("takes the last non-empty line, so npm notices above the path are ignored", () => {
    expect(parseResolvedBin("npm warn exec\n/tmp/x/node_modules/depcheck/bin/depcheck.js\n")).toBe(
      "/tmp/x/node_modules/depcheck/bin/depcheck.js"
    );
  });

  it("returns null for empty output or a relative path, never a guess", () => {
    expect(parseResolvedBin("")).toBe(null);
    expect(parseResolvedBin("\n  \n")).toBe(null);
    expect(parseResolvedBin("node_modules/depcheck/bin/depcheck.js")).toBe(null);
  });
});

describe("evaluateDepSync", () => {
  it("is only ok with a positive discovered count, zero failures, zero gaps", () => {
    expect(evaluateDepSync([]).ok).toBe(false);
    expect(evaluateDepSync([{ outcome: "clean" }, { outcome: "failed" }]).ok).toBe(false);
    expect(evaluateDepSync([{ outcome: "gaps", missing: ["a"] }]).ok).toBe(false);
    expect(evaluateDepSync([{ outcome: "clean" }, { outcome: "clean" }]).ok).toBe(true);
  });

  it("reports audited as discovered minus failed-to-audit", () => {
    const verdict = evaluateDepSync([
      { outcome: "clean" },
      { outcome: "failed" },
      { outcome: "gaps", missing: ["a", "b"] },
    ]);
    expect(verdict).toEqual({
      discovered: 3,
      audited: 2,
      clean: 1,
      failed: 1,
      gaps: 2,
      ok: false,
    });
  });
});

describe("auditPackages fan-out", () => {
  /** Resolves after `ms`, recording its own overlap window in `live`. */
  function tracker(ms) {
    const live = { now: 0, peak: 0 };
    const audit = () =>
      new Promise((resolveAudit) => {
        live.now += 1;
        live.peak = Math.max(live.peak, live.now);
        setTimeout(() => {
          live.now -= 1;
          resolveAudit({ outcome: "clean" });
        }, ms);
      });
    return { live, audit };
  }

  it("runs audits concurrently rather than one package at a time", async () => {
    // The defect: 28 packages x one blocking `npx depcheck` each, in series,
    // measured 2m29s locally and ~1m52s as the `Dependency Sync` CI step.
    const { live, audit } = tracker(5);
    await auditPackages(["a", "b", "c", "d"], audit, 4);
    expect(live.peak).toBeGreaterThan(1);
  });

  it("never exceeds the concurrency bound", async () => {
    const { live, audit } = tracker(5);
    await auditPackages(["a", "b", "c", "d", "e", "f", "g"], audit, 3);
    expect(live.peak).toBe(3);
  });

  it("returns one outcome per package, in the order the packages were given", async () => {
    const outcomes = await auditPackages(
      ["a", "b", "c"],
      // Finishes in reverse order, so an implementation that pushes on
      // completion rather than by index would scramble the association.
      async (pkg) => {
        const delay = { a: 15, b: 10, c: 1 }[pkg];
        await new Promise((r) => setTimeout(r, delay));
        return { outcome: "gaps", missing: [pkg] };
      },
      3
    );
    expect(outcomes.map((o) => o.missing[0])).toEqual(["a", "b", "c"]);
  });

  it("audits more than one package at a time with the shipped bound", () => {
    expect(AUDIT_CONCURRENCY).toBeGreaterThan(1);
  });
});

describe("check-dep-sync fan-out wiring", () => {
  it("overlaps its depcheck invocations instead of serialising them", () => {
    const fixture = makeFixture({
      packages: ["apps/a", "apps/b", "packages/c", "packages/d"],
      npxStub: STUB_RECORDS_OVERLAP,
    });
    const log = join(fixture.root, "stub.log");
    const run = runScript(fixture, { DEP_SYNC_STUB_LOG: log });

    expect(run.status).toBe(0);
    const lines = readFileSync(log, "utf8")
      .trim()
      .split("\n")
      .filter((line) => !line.startsWith("prime-"));
    expect(lines).toHaveLength(8);
    // Serial execution can only ever produce start,end,start,end,...
    const overlapped = lines.some((line, i) => line === "start" && lines[i + 1] === "start");
    expect(overlapped).toBe(true);
  });

  it("resolves depcheck once, to completion, before the first concurrent audit starts (#10226)", () => {
    const fixture = makeFixture({
      packages: ["apps/a", "apps/b", "packages/c", "packages/d"],
      npxStub: STUB_RECORDS_OVERLAP,
    });
    const log = join(fixture.root, "stub.log");
    const run = runScript(fixture, { DEP_SYNC_STUB_LOG: log });

    expect(run.status).toBe(0);
    const lines = readFileSync(log, "utf8").trim().split("\n");
    expect(lines.slice(0, 2)).toEqual(["prime-start", "prime-end"]);
    expect(lines.filter((line) => line.startsWith("prime-"))).toHaveLength(2);
  });

  it("resolves depcheck once and then runs it directly, not npx per package (#10009)", () => {
    // The defect: one `npx` per package. `npx depcheck@1.4.7 --help` alone is
    // 4.7s of npm resolution on this machine against 4.4s for the whole
    // audit, so 28 packages paid ~2x their own work in npx startup.
    const fixture = makeFixture({
      packages: ["apps/a", "apps/b", "packages/c", "packages/d"],
      npxStub: STUB_LOGS_PROGRAM,
    });
    const log = join(fixture.root, "stub.log");
    const run = runScript(fixture, { DEP_SYNC_STUB_LOG: log });

    expect(run.status).toBe(0);
    const programs = readFileSync(log, "utf8").trim().split("\n");
    expect(programs.filter((name) => name === "npx")).toHaveLength(1);
    expect(programs.filter((name) => name === "depcheck")).toHaveLength(4);
  });

  it("fails closed when resolution points at a path that does not exist", () => {
    const fixture = makeFixture({ packages: ["apps/a"], npxStub: STUB_RESOLVES_MISSING });
    const run = runScript(fixture);

    expect(run.status).toBe(1);
    expect(run.stderr).toContain("Could not resolve depcheck@");
    expect(run.stdout).not.toContain("Auditing");
  });

  it("fails closed when resolution prints no path", () => {
    const fixture = makeFixture({ packages: ["apps/a"], npxStub: STUB_RESOLVES_NOTHING });
    const run = runScript(fixture);

    expect(run.status).toBe(1);
    expect(run.stderr).toContain("Could not resolve depcheck@");
    expect(run.stdout).not.toContain("Auditing");
  });

  it("fails the script with a clear message when the priming call fails (#10226)", () => {
    const fixture = makeFixture({ packages: ["apps/a"], npxStub: STUB_SPAWN_FAILURE_ALWAYS });
    const run = runScript(fixture);

    expect(run.status).toBe(1);
    expect(run.stderr).toContain("Could not resolve depcheck@");
    expect(run.stderr).toContain("ECONNRESET");
    expect(run.stdout).not.toContain("Auditing");
  });
});

// #10009: the audit is CPU-bound (30s of a 131s `Static Checks` job on CI) and
// a package untouched by a pull request's diff cannot have become out of sync
// -- its package.json and its sources are the ones `main` already audited. The
// scope helpers below decide which packages a diff can have changed. Both fail
// CLOSED: anything they cannot account for widens the scope back to every
// package, never narrows it.
const PACKAGES = ["apps/hospitality", "apps/marketing", "packages/rialto", "services/users"];

describe("resolveAuditScope", () => {
  it("scopes to the packages the diff touches", () => {
    expect(
      resolveAuditScope(["apps/hospitality/src/App.tsx", "packages/rialto/src/index.ts"], PACKAGES)
    ).toEqual({ scope: "subset", labels: ["apps/hospitality", "packages/rialto"] });
  });

  it("returns each touched package once, in the discovery order", () => {
    const scope = resolveAuditScope(
      ["packages/rialto/src/b.ts", "apps/hospitality/a.ts", "packages/rialto/package.json"],
      PACKAGES
    );
    expect(scope).toEqual({ scope: "subset", labels: ["apps/hospitality", "packages/rialto"] });
  });

  it("ignores paths that cannot change any package's declared-vs-imported state", () => {
    // Neither docs nor the workflows nor an unrelated script is an input to
    // depcheck's verdict for any workspace package.
    expect(
      resolveAuditScope(
        ["docs/adr/ADR-036.md", ".github/workflows/e2e.yml", "scripts/dev-speed-report.mjs"],
        PACKAGES
      )
    ).toEqual({ scope: "subset", labels: [] });
  });

  it("widens to every package when the workspace shape or the pin could have moved", () => {
    for (const file of [
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
      "package.json",
      "scripts/check-dep-sync.mjs",
    ]) {
      const scope = resolveAuditScope([file], PACKAGES);
      expect(scope.scope, file).toBe("all");
    }
  });

  it("widens on a git-quoted path, which it cannot turn into a package label", () => {
    // `git diff --name-only` quotes any path with a non-ASCII byte because
    // `core.quotePath` defaults to true: `apps/hospitality/src/café.tsx`
    // arrives as `"apps/hospitality/src/caf\303\251.tsx"`. Skipping it would
    // let a PR adding only an accented-name source file with an undeclared
    // import pass the gate. This repo ships es-MX and fr-CA, so the case is
    // not hypothetical.
    const quoted = String.raw`"apps/hospitality/src/caf\303\251.tsx"`;
    expect(resolveAuditScope([quoted], PACKAGES).scope).toBe("all");
    // A known package, so the unknown-package branch cannot satisfy this:
    // only the escape guard can widen it.
    expect(resolveAuditScope([String.raw`apps/hospitality/src/x\tty.ts`], PACKAGES).scope).toBe(
      "all"
    );
  });

  it("widens on a root depcheck config, which re-verdicts every package", () => {
    // depcheck resolves its config with cosmiconfig `search(<package dir>)`,
    // which ascends to the repo root, so a root rc file applies workspace-wide
    // however few packages the diff touches.
    // cosmiconfig 7.1.0's whole `searchPlaces` set for moduleName `depcheck`,
    // minus `package.json` (already a widening path). Pinned in full so a
    // depcheck or cosmiconfig bump that adds a search place fails here.
    for (const file of [
      ".depcheckrc",
      ".depcheckrc.json",
      ".depcheckrc.yaml",
      ".depcheckrc.yml",
      ".depcheckrc.js",
      ".depcheckrc.cjs",
      ".config/depcheckrc",
      ".config/depcheckrc.json",
      ".config/depcheckrc.yaml",
      ".config/depcheckrc.yml",
      ".config/depcheckrc.js",
      ".config/depcheckrc.cjs",
      "depcheck.config.js",
      "depcheck.config.cjs",
    ]) {
      expect(resolveAuditScope([file], PACKAGES).scope, file).toBe("all");
    }
  });

  it.each(["apps", "packages", "services", "tools"])(
    "widens on a depcheck config in the %s/ parent directory, which cosmiconfig ascends to",
    (root) => {
      for (const name of [
        ".depcheckrc",
        ".depcheckrc.json",
        ".depcheckrc.yml",
        ".depcheckrc.cjs",
        ".config/depcheckrc",
        ".config/depcheckrc.json",
        ".config/depcheckrc.yaml",
        "depcheck.config.js",
        "depcheck.config.cjs",
      ]) {
        const file = `${root}/${name}`;
        expect(resolveAuditScope([file], PACKAGES).scope, file).toBe("all");
      }
    }
  );

  it("widens on a depcheck config nested at any deeper depth", () => {
    expect(resolveAuditScope(["apps/hospitality/.depcheckrc.json"], PACKAGES).scope).toBe("all");
    expect(resolveAuditScope(["apps/hospitality/src/.depcheckrc"], PACKAGES).scope).toBe("all");
  });

  it("does not widen on a look-alike file name", () => {
    expect(resolveAuditScope(["apps/hospitality/src/my.depcheckrc.json"], PACKAGES).scope).toBe(
      "subset"
    );
  });

  it("widens to every package when a path names a package it does not know", () => {
    // A package added or removed by the diff itself: discovery on this commit
    // cannot be trusted to describe the audit the diff needs.
    expect(resolveAuditScope(["packages/brand-new/src/index.ts"], PACKAGES).scope).toBe("all");
  });

  it("widens to every package when no diff was supplied", () => {
    expect(resolveAuditScope([], PACKAGES).scope).toBe("all");
    expect(resolveAuditScope(null, PACKAGES).scope).toBe("all");
  });
});

describe("parseScopeEnv", () => {
  it("treats an absent, empty or `all` value as the full audit", () => {
    for (const value of [undefined, "", "   ", "all", "ALL"]) {
      expect(parseScopeEnv(value, PACKAGES), String(value)).toEqual({
        scope: "all",
        reason: expect.any(String),
      });
    }
  });

  it("reads a comma-separated label list", () => {
    expect(parseScopeEnv("apps/hospitality,packages/rialto", PACKAGES)).toEqual({
      scope: "subset",
      labels: ["apps/hospitality", "packages/rialto"],
    });
  });

  it("reads `none` as an empty, deliberate scope", () => {
    expect(parseScopeEnv("none", PACKAGES)).toEqual({ scope: "subset", labels: [] });
  });

  it("fails closed on a label no discovered package carries", () => {
    // A renamed package would otherwise silently drop out of the audit.
    expect(parseScopeEnv("apps/hospitality,packages/gone", PACKAGES).scope).toBe("all");
  });
});

describe("check-dep-sync scope wiring", () => {
  function runWithArgs({ root, bin }, args, extraEnv = {}) {
    return spawnSync(process.execPath, [SCRIPT, ...args], {
      cwd: root,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        DEP_SYNC_STUB_DEPCHECK: join(bin, "depcheck"),
        ...extraEnv,
      },
    });
  }

  it("audits only the scoped packages, and reports the full denominator", () => {
    const fixture = makeFixture({
      packages: ["apps/a", "apps/b", "packages/c", "packages/d"],
      npxStub: STUB_LOGS_PROGRAM,
    });
    const log = join(fixture.root, "stub.log");
    const run = runScript(fixture, { DEP_SYNC_STUB_LOG: log, DEP_SYNC_SCOPE: "apps/a,packages/c" });

    expect(run.status).toBe(0);
    expect(
      readFileSync(log, "utf8")
        .trim()
        .split("\n")
        .filter((n) => n === "depcheck")
    ).toHaveLength(2);
    // The log must never let a scoped run read as a full one.
    expect(run.stdout).toContain("2 of 4 packages");
    expect(run.stdout).toContain("packages audited:  2 of 4");
  });

  it("skips the depcheck resolution entirely on an empty scope", () => {
    const fixture = makeFixture({
      packages: ["apps/a", "packages/c"],
      npxStub: STUB_LOGS_PROGRAM,
    });
    const log = join(fixture.root, "stub.log");
    const run = runScript(fixture, { DEP_SYNC_STUB_LOG: log, DEP_SYNC_SCOPE: "none" });

    expect(run.status).toBe(0);
    expect(run.stdout).toContain("packages audited:  0 of 2");
    // `npx depcheck@1.4.7 --help` is 4.7s of npm startup; an empty scope must
    // not pay it.
    expect(() => readFileSync(log, "utf8")).toThrow();
  });

  it("falls back to the full audit when a label is unknown, and says why", () => {
    const fixture = makeFixture({ packages: ["apps/a"], npxStub: STUB_LOGS_PROGRAM });
    const run = runScript(fixture, {
      DEP_SYNC_STUB_LOG: join(fixture.root, "stub.log"),
      DEP_SYNC_SCOPE: "apps/gone",
    });

    expect(run.status).toBe(0);
    expect(run.stdout).toContain("every workspace package");
    expect(run.stdout).toContain("apps/gone");
    expect(run.stdout).toContain("packages audited:  1 of 1");
  });

  it("--scope-from prints the diff's scope, audits nothing, and never fails the step", () => {
    const fixture = makeFixture({ packages: ["apps/a", "packages/c"], npxStub: STUB_LOGS_PROGRAM });
    const diff = join(fixture.root, "changed.txt");
    writeFileSync(diff, "apps/a/src/x.ts\ndocs/readme.md\n");

    const run = runWithArgs(fixture, ["--scope-from", diff]);
    expect(run.status).toBe(0);
    expect(run.stdout.trim()).toBe("apps/a");

    writeFileSync(diff, "docs/readme.md\n");
    expect(runWithArgs(fixture, ["--scope-from", diff]).stdout.trim()).toBe("none");

    // An unreadable diff must widen to the full audit, not skip it.
    const missing = runWithArgs(fixture, ["--scope-from", join(fixture.root, "nope.txt")]);
    expect(missing.status).toBe(0);
    expect(missing.stdout.trim()).toBe("all");
  });
});

describe("ci.yml dependency-sync scope wiring", () => {
  const ci = readFileSync(join(REPO_ROOT, ".github/workflows/ci.yml"), "utf8");

  it("computes the scope in `prepare`, the only job with full history", () => {
    // `git diff <base>...HEAD` needs the merge base, and every other job
    // checks out at the default depth.
    const prepare = ci.slice(ci.indexOf("  prepare:"), ci.indexOf("  static-checks:"));
    expect(prepare).toContain("fetch-depth: 0");
    expect(prepare).toContain("--scope-from /tmp/dep-sync-changed.txt");
    expect(prepare).toContain("dep_sync_scope: ${{ steps.dep-sync-scope.outputs.scope }}");
    // pull_request-only, so a push to `main` leaves the output empty and the
    // audit reads that as the full sweep.
    expect(prepare).toContain(
      "if: github.event_name == 'pull_request' && steps.filter.outputs.has_code == 'true'"
    );
  });

  it("hands the scope to the audit step rather than letting it guess", () => {
    const step = ci.slice(ci.indexOf("      - name: Dependency Sync"));
    expect(step.slice(0, 400)).toContain(
      "DEP_SYNC_SCOPE: ${{ needs.prepare.outputs.dep_sync_scope }}"
    );
  });
});
