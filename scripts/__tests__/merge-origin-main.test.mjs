import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getJob, loadWorkflow } from "../lib/workflow.mjs";
import { mergeOriginMain } from "../merge-origin-main.mjs";

const dirs = [];
function makeTmp(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

function git(cwd, ...args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function initRemoteRepo() {
  const base = makeTmp("merge-origin-main-");
  const remote = join(base, "origin.git");
  const seed = join(base, "seed");
  git(base, "init", "--bare", "--initial-branch=main", remote);
  git(base, "clone", remote, seed);
  git(seed, "config", "user.name", "Test");
  git(seed, "config", "user.email", "test@example.com");
  writeFileSync(join(seed, "shared.txt"), "line1\n");
  git(seed, "add", ".");
  git(seed, "commit", "-m", "initial");
  git(seed, "push", "-u", "origin", "main");
  return { base, remote, seed };
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("mergeOriginMain (ADR-074, #13166)", () => {
  it("is a no-op when HEAD already includes origin/main", () => {
    const { base, remote } = initRemoteRepo();
    const pr = join(base, "pr");
    git(base, "clone", remote, pr);
    git(pr, "checkout", "-b", "feat/x");
    git(pr, "config", "user.name", "Test");
    git(pr, "config", "user.email", "test@example.com");
    writeFileSync(join(pr, "feat.txt"), "hello\n");
    git(pr, "add", ".");
    git(pr, "commit", "-m", "feat");
    const before = git(pr, "rev-parse", "HEAD");

    const result = mergeOriginMain({ cwd: pr, log: () => {}, logError: () => {} });
    expect(result).toEqual({ status: "already-up-to-date", files: [] });
    expect(git(pr, "rev-parse", "HEAD")).toBe(before);
  });

  it("merges non-overlapping origin/main commits into PR head", () => {
    const { base, remote, seed } = initRemoteRepo();
    const pr = join(base, "pr");
    git(base, "clone", remote, pr);
    git(pr, "checkout", "-b", "feat/x");
    git(pr, "config", "user.name", "Test");
    git(pr, "config", "user.email", "test@example.com");
    writeFileSync(join(pr, "feat.txt"), "from pr\n");
    git(pr, "add", ".");
    git(pr, "commit", "-m", "pr commit");

    writeFileSync(join(seed, "main-only.txt"), "from main\n");
    git(seed, "add", ".");
    git(seed, "commit", "-m", "main advance");
    git(seed, "push", "origin", "main");

    const before = git(pr, "rev-parse", "HEAD");
    const result = mergeOriginMain({ cwd: pr, log: () => {}, logError: () => {} });
    expect(result).toEqual({ status: "merged", files: [] });
    expect(git(pr, "rev-parse", "HEAD")).not.toBe(before);
    expect(readFileSync(join(pr, "main-only.txt"), "utf8")).toBe("from main\n");
    expect(readFileSync(join(pr, "feat.txt"), "utf8")).toBe("from pr\n");
  });

  it("unshallows and merges cleanly when clone is shallow", () => {
    const { base, remote, seed } = initRemoteRepo();
    const pr = join(base, "pr");
    git(base, "clone", `file://${remote}`, pr);
    git(pr, "checkout", "-b", "feat/x");
    git(pr, "config", "user.name", "Test");
    git(pr, "config", "user.email", "test@example.com");
    writeFileSync(join(pr, "feat.txt"), "from pr\n");
    git(pr, "add", ".");
    git(pr, "commit", "-m", "pr commit");
    git(pr, "push", "-u", "origin", "feat/x");

    writeFileSync(join(seed, "main-1.txt"), "m1\n");
    git(seed, "add", ".");
    git(seed, "commit", "-m", "main 1");
    writeFileSync(join(seed, "main-2.txt"), "m2\n");
    git(seed, "add", ".");
    git(seed, "commit", "-m", "main 2");
    git(seed, "push", "origin", "main");

    const shallow = join(base, "shallow");
    git(base, "clone", "--depth=1", "--branch", "feat/x", `file://${remote}`, shallow);
    expect(git(shallow, "rev-parse", "--is-shallow-repository")).toBe("true");

    const result = mergeOriginMain({ cwd: shallow, log: () => {}, logError: () => {} });
    expect(result).toEqual({ status: "merged", files: [] });
    expect(readFileSync(join(shallow, "main-2.txt"), "utf8")).toBe("m2\n");
    expect(readFileSync(join(shallow, "feat.txt"), "utf8")).toBe("from pr\n");
  });

  it("aborts cleanly and reports conflicting files on merge conflict", () => {
    const { base, remote, seed } = initRemoteRepo();
    const pr = join(base, "pr");
    git(base, "clone", remote, pr);
    git(pr, "checkout", "-b", "feat/conflict");
    git(pr, "config", "user.name", "Test");
    git(pr, "config", "user.email", "test@example.com");
    writeFileSync(join(pr, "shared.txt"), "pr change\n");
    git(pr, "add", ".");
    git(pr, "commit", "-m", "pr edit");

    writeFileSync(join(seed, "shared.txt"), "main change\n");
    git(seed, "add", ".");
    git(seed, "commit", "-m", "main edit");
    git(seed, "push", "origin", "main");

    const errors = [];
    const result = mergeOriginMain({
      cwd: pr,
      log: () => {},
      logError: (m) => errors.push(m),
    });
    expect(result).toEqual({ status: "conflict", files: ["shared.txt"] });
    expect(errors.join("\n")).toContain("::error::");
    expect(errors.join("\n")).toContain("shared.txt");
    expect(git(pr, "status", "--porcelain")).toBe("");
  });
});

describe("e2e.yml merges origin/main before install (ADR-074)", () => {
  const E2E = loadWorkflow("e2e.yml");

  it.each(["hospitality-e2e", "marketing-e2e", "gen-e2e"])(
    "%s merges origin/main when inputs.head_sha is set, before pnpm install",
    (jobId) => {
      const steps = getJob(E2E, jobId).steps;
      const mergeIdx = steps.findIndex((s) =>
        String(s.run ?? "").includes("node scripts/merge-origin-main.mjs")
      );
      const installIdx = steps.findIndex((s) =>
        String(s.run ?? "").includes("pnpm install --frozen-lockfile")
      );
      expect(mergeIdx, `${jobId} missing merge-origin-main step`).toBeGreaterThan(-1);
      expect(installIdx, `${jobId} missing pnpm install step`).toBeGreaterThan(mergeIdx);
      expect(steps[mergeIdx].if).toBe("inputs.head_sha != ''");
    }
  );
});
