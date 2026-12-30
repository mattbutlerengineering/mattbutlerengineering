import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import {
  buildLanes,
  computeWorkingTreeHash,
  envForLane,
  needsCliBuild,
  parseArgs,
  recordPrecheckPassStamp,
  runLanes,
} from "../precheck.mjs";

const names = (argv) => buildLanes(parseArgs(argv)).map((l) => l.name);
const BUILD_CLI_CMD = "pnpm build --filter '@mbe/cli...'";

describe("precheck lanes", () => {
  it("default run covers every CI-blocking lane except tests", () => {
    expect(names([])).toEqual([
      "lint+typecheck",
      "knip",
      "arch-audit",
      "drift",
      "size",
      "repo-audit",
    ]);
  });

  it("--skip-knip and --skip-size drop those lanes", () => {
    expect(names(["--skip-knip", "--skip-size"])).toEqual([
      "lint+typecheck",
      "arch-audit",
      "drift",
      "repo-audit",
    ]);
  });

  it("--include-tests adds the tests lane with the scripts suite and affected packages", () => {
    const lane = buildLanes(parseArgs(["--include-tests"])).find((l) => l.name === "tests");
    expect(lane.cmd).toContain("pnpm --dir scripts test");
    expect(lane.cmd).toContain("--filter='...[origin/main]'");
  });

  it("--typecheck-only and --lint-only run one turbo task", () => {
    expect(buildLanes(parseArgs(["--typecheck-only"]))).toEqual([
      { name: "typecheck", cmd: "pnpm turbo run typecheck --continue" },
    ]);
    expect(buildLanes(parseArgs(["--lint-only"]))).toEqual([
      { name: "lint", cmd: "pnpm turbo run lint --continue" },
    ]);
  });

  it("--drift-only runs just the drift lane", () => {
    expect(names(["--drift-only"])).toEqual(["drift"]);
  });

  it("rejects unknown flags", () => {
    expect(() => parseArgs(["--bogus"])).toThrow(/unknown flag/i);
  });

  it("never builds @mbe/cli inside more than one lane (arch-audit and drift both need it, #12763)", () => {
    for (const argv of [[], ["--drift-only"], ["--skip-knip", "--skip-size"]]) {
      const lanes = buildLanes(parseArgs(argv));
      const buildCount = lanes.filter((l) => l.cmd.includes(BUILD_CLI_CMD)).length;
      expect(buildCount).toBeLessThanOrEqual(1);
    }
  });

  it("needsCliBuild is true whenever a lane needing the build runs, so main() builds it once up front", () => {
    expect(needsCliBuild(parseArgs([]))).toBe(true);
    expect(needsCliBuild(parseArgs(["--drift-only"]))).toBe(true);
    expect(needsCliBuild(parseArgs(["--typecheck-only"]))).toBe(false);
    expect(needsCliBuild(parseArgs(["--lint-only"]))).toBe(false);
  });

  it("--affected scopes lint and typecheck to packages changed since origin/main", () => {
    const lane = buildLanes(parseArgs(["--affected"])).find((l) => l.name === "lint+typecheck");
    expect(lane.cmd).toBe(
      "pnpm turbo run lint typecheck --continue --concurrency=3 --filter='...[origin/main]'"
    );

    expect(buildLanes(parseArgs(["--affected", "--typecheck-only"]))).toEqual([
      { name: "typecheck", cmd: "pnpm turbo run typecheck --continue --filter='...[origin/main]'" },
    ]);
    expect(buildLanes(parseArgs(["--affected", "--lint-only"]))).toEqual([
      { name: "lint", cmd: "pnpm turbo run lint --continue --filter='...[origin/main]'" },
    ]);
  });

  it("--targeted-tests runs path-matched script pin tests plus each affected package's related tests", () => {
    const lane = buildLanes(parseArgs(["--targeted-tests"])).find(
      (l) => l.name === "targeted-tests"
    );
    expect(lane).toBeDefined();
    expect(lane.cmd).toContain("node scripts/select-targeted-pin-tests.mjs --run");
    expect(lane.cmd).toContain("node scripts/select-related-tests.mjs --run");
    expect(lane.cmd).not.toContain("pnpm --dir scripts test");
  });

  it("runs repo-audit and its manifest pin test in the repo-audit lane", () => {
    const lane = buildLanes(parseArgs([])).find((l) => l.name === "repo-audit");
    expect(lane).toBeDefined();
    expect(lane.cmd).toContain("pnpm repo-audit");
    expect(lane.cmd).toContain("scripts/__tests__/run-repo-audit.test.mjs");
  });

  it("recordPrecheckPassStamp does not write a stamp when --skip-knip is passed", () => {
    const dir = mkdtempSync(join(tmpdir(), "precheck-stamp-skip-knip-"));
    const env = {
      ...process.env,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@example.com",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@example.com",
    };
    const git = (...args) => {
      const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", env });
      if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
      return r.stdout.trim();
    };
    try {
      git("init", "--initial-branch=main");
      writeFileSync(join(dir, "a.ts"), "export const a = 1;\n");
      git("add", "a.ts");
      git("commit", "-m", "init");
      git("update-ref", "refs/remotes/origin/main", "HEAD");

      recordPrecheckPassStamp(
        buildLanes(parseArgs(["--affected", "--targeted-tests", "--skip-knip"])),
        dir
      );
      const gitDir = git("rev-parse", "--path-format=absolute", "--git-dir");
      expect(existsSync(join(gitDir, "precheck-pass-sha"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("recordPrecheckPassStamp writes a working-tree hash stamp even before git commit that matches HEAD^{tree} after commit", () => {
    const dir = mkdtempSync(join(tmpdir(), "precheck-stamp-"));
    const env = {
      ...process.env,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@example.com",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@example.com",
    };
    const git = (...args) => {
      const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", env });
      if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
      return r.stdout.trim();
    };
    try {
      git("init", "--initial-branch=main");
      writeFileSync(join(dir, "a.ts"), "export const a = 1;\n");
      git("add", "a.ts");
      git("commit", "-m", "init");
      git("update-ref", "refs/remotes/origin/main", "HEAD");

      // Dirty working tree before commit (the worker Step 4 workflow)
      writeFileSync(join(dir, "a.ts"), "export const a = 2;\n");
      const preCommitTree = computeWorkingTreeHash(dir);
      expect(preCommitTree).toMatch(/^[0-9a-f]{40}$/);

      recordPrecheckPassStamp(buildLanes(parseArgs(["--affected", "--targeted-tests"])), dir);
      const gitDir = git("rev-parse", "--path-format=absolute", "--git-dir");
      const stamp = readFileSync(join(gitDir, "precheck-pass-sha"), "utf8");
      const baseSha = git("rev-parse", "origin/main");
      expect(stamp).toContain(`tree:${preCommitTree}|${baseSha}`);

      // Committing the exact verified working tree yields the exact same HEAD^{tree}
      git("add", "a.ts");
      git("commit", "-m", "feat: change a");
      expect(git("rev-parse", "HEAD^{tree}")).toBe(preCommitTree);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("envForLane", () => {
  it("sets --max-old-space-size=4096 for knip when NODE_OPTIONS is unset or lacks it", () => {
    expect(envForLane({ name: "knip" }, {}).NODE_OPTIONS).toBe("--max-old-space-size=4096");
    expect(
      envForLane({ name: "knip" }, { NODE_OPTIONS: "--enable-source-maps" }).NODE_OPTIONS
    ).toBe("--enable-source-maps --max-old-space-size=4096");
  });

  it("preserves an existing --max-old-space-size flag for knip", () => {
    const base = { NODE_OPTIONS: "--max-old-space-size=8192" };
    expect(envForLane({ name: "knip" }, base).NODE_OPTIONS).toBe("--max-old-space-size=8192");
  });

  it("returns baseEnv unchanged for non-knip lanes", () => {
    const base = { FOO: "bar" };
    expect(envForLane({ name: "lint+typecheck" }, base)).toBe(base);
    expect(envForLane({ name: "repo-audit" }, base)).toBe(base);
  });
});

describe("runLanes", () => {
  it("waits for lint+typecheck to settle before starting knip and size while running other lanes in parallel", async () => {
    const started = [];
    let releaseLint;
    const lintDone = new Promise((resolve) => {
      releaseLint = resolve;
    });
    const lanes = [
      { name: "lint+typecheck", cmd: "lint" },
      { name: "knip", cmd: "knip" },
      { name: "size", cmd: "size" },
      { name: "repo-audit", cmd: "audit" },
    ];

    const promise = runLanes(lanes, async (lane) => {
      started.push(lane.name);
      if (lane.name === "lint+typecheck") {
        await lintDone;
        return { name: lane.name, ok: false };
      }
      return { name: lane.name, ok: true };
    });

    await Promise.resolve();
    expect(started).toContain("lint+typecheck");
    expect(started).not.toContain("knip");
    expect(started).toContain("repo-audit");
    expect(started).not.toContain("size");

    releaseLint();
    const results = await promise;
    expect(started).toContain("knip");
    expect(started).toContain("size");
    expect(results.map((r) => [r.name, r.ok])).toEqual([
      ["lint+typecheck", false],
      ["knip", true],
      ["size", true],
      ["repo-audit", true],
    ]);
  });

  it("starts size immediately when lint+typecheck is not present", async () => {
    const started = [];
    const results = await runLanes(
      [
        { name: "size", cmd: "size" },
        { name: "repo-audit", cmd: "audit" },
      ],
      async (lane) => {
        started.push(lane.name);
        return { name: lane.name, ok: true };
      }
    );
    expect(started).toEqual(["size", "repo-audit"]);
    expect(results).toHaveLength(2);
  });
});
