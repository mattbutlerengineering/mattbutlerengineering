import { afterEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mergeOriginMain } from "../merge-origin-main.mjs";
import { getJob, loadWorkflow } from "../lib/workflow.mjs";

const dirs = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function makeRepos() {
  const root = mkdtempSync(join(tmpdir(), "merge-origin-main-"));
  dirs.push(root);
  const origin = join(root, "origin.git");
  const mainWork = join(root, "main");
  const prWork = join(root, "pr");
  execFileSync("git", ["init", "--bare", "--initial-branch=main", origin]);
  execFileSync("git", ["clone", origin, mainWork], { stdio: "pipe" });
  git(mainWork, "config", "user.name", "Test");
  git(mainWork, "config", "user.email", "test@example.com");
  writeFileSync(join(mainWork, "shared.txt"), "base\n");
  git(mainWork, "add", "shared.txt");
  git(mainWork, "commit", "-m", "base");
  git(mainWork, "push", "-u", "origin", "main");
  execFileSync("git", ["clone", "-b", "main", origin, prWork], { stdio: "pipe" });
  git(prWork, "checkout", "-b", "pr-branch");
  return { mainWork, prWork };
}

function silentLogger() {
  const logs = [];
  const errors = [];
  return {
    logs,
    errors,
    logger: { log: (m) => logs.push(m), error: (m) => errors.push(m) },
  };
}

describe("mergeOriginMain (#13166)", () => {
  it("no-ops when HEAD already contains origin/main", () => {
    const { prWork } = makeRepos();
    writeFileSync(join(prWork, "pr.txt"), "pr\n");
    git(prWork, "add", "pr.txt");
    git(prWork, "-c", "user.name=T", "-c", "user.email=t@e", "commit", "-m", "pr");
    const { logger } = silentLogger();
    expect(mergeOriginMain({ cwd: prWork, logger })).toEqual({
      merged: false,
      status: "up-to-date",
    });
  });

  it("merges diverged non-conflicting origin/main commits", () => {
    const { mainWork, prWork } = makeRepos();
    writeFileSync(join(prWork, "pr.txt"), "pr\n");
    git(prWork, "add", "pr.txt");
    git(prWork, "-c", "user.name=T", "-c", "user.email=t@e", "commit", "-m", "pr");
    writeFileSync(join(mainWork, "main.txt"), "main\n");
    git(mainWork, "add", "main.txt");
    git(mainWork, "commit", "-m", "main");
    git(mainWork, "push", "origin", "main");

    const { logger } = silentLogger();
    expect(mergeOriginMain({ cwd: prWork, logger })).toEqual({
      merged: true,
      status: "merged",
    });
    expect(existsSync(join(prWork, "main.txt"))).toBe(true);
    expect(existsSync(join(prWork, "pr.txt"))).toBe(true);
    expect(readFileSync(join(prWork, "main.txt"), "utf8")).toBe("main\n");
  });

  // The E2E checkouts are blobless, so a merge downloads main's files as it goes. In a large one,
  // git 2.56 also asks the remote for a file it has just combined itself, which is on no remote.
  it("merges a large main into a blobless checkout when both sides edited a file (#15088)", () => {
    const { mainWork, prWork } = makeRepos();
    const root = join(prWork, "..");
    const origin = join(root, "origin.git");
    const lines = (file, first, last) =>
      [first, ...Array.from({ length: 38 }, (_, n) => `${file}-${n}`), last].join("\n") + "\n";
    const write = (cwd, count, first, last) => {
      for (let file = 0; file < count; file += 1) {
        writeFileSync(join(cwd, `f${file}.txt`), lines(file, first, last));
      }
    };
    git(origin, "config", "uploadpack.allowFilter", "true");
    git(origin, "config", "uploadpack.allowAnySHA1InWant", "true");
    write(mainWork, 300, "base", "base");
    git(mainWork, "add", ".");
    git(mainWork, "commit", "-m", "files");
    git(mainWork, "push", "origin", "main");
    const blobless = join(root, "blobless");
    execFileSync("git", ["clone", "--filter=blob:none", `file://${origin}`, blobless], {
      stdio: "pipe",
    });
    git(blobless, "checkout", "-b", "pr-branch");
    write(blobless, 20, "pr", "base");
    git(blobless, "-c", "user.name=T", "-c", "user.email=t@e", "commit", "-am", "pr");
    write(mainWork, 300, "base", "main");
    for (let file = 0; file < 400; file += 1) {
      writeFileSync(join(mainWork, `new${file}.txt`), `new ${file}\n`);
    }
    git(mainWork, "add", ".");
    git(mainWork, "commit", "-m", "main");
    git(mainWork, "push", "origin", "main");

    const { logger } = silentLogger();
    expect(mergeOriginMain({ cwd: blobless, logger })).toEqual({ merged: true, status: "merged" });
    expect(readFileSync(join(blobless, "f0.txt"), "utf8")).toBe(lines(0, "pr", "main"));
  });

  it("aborts cleanly and reports ::error:: naming conflicted files", () => {
    const { mainWork, prWork } = makeRepos();
    writeFileSync(join(prWork, "shared.txt"), "pr\n");
    git(prWork, "add", "shared.txt");
    git(prWork, "-c", "user.name=T", "-c", "user.email=t@e", "commit", "-m", "pr");
    writeFileSync(join(mainWork, "shared.txt"), "main\n");
    git(mainWork, "add", "shared.txt");
    git(mainWork, "commit", "-m", "main");
    git(mainWork, "push", "origin", "main");

    const { logger, errors } = silentLogger();
    expect(() => mergeOriginMain({ cwd: prWork, logger })).toThrow(/::error::.*shared\.txt/);
    expect(errors.join("\n")).toMatch(/::error::.*shared\.txt/);
    expect(git(prWork, "status", "--porcelain")).toBe("");
  });
});

describe("e2e.yml merges origin/main before pnpm install (#13166)", () => {
  const E2E = loadWorkflow("e2e.yml");

  it.each(["hospitality-e2e", "marketing-e2e", "gen-e2e"])(
    "%s checks out full blobless history and merges before install",
    (jobId) => {
      const job = getJob(E2E, jobId);
      const checkoutIdx = job.steps.findIndex((s) => s.uses?.includes("actions/checkout"));
      const mergeIdx = job.steps.findIndex((s) =>
        s.run?.includes("node scripts/merge-origin-main.mjs")
      );
      const installIdx = job.steps.findIndex((s) => s.name === "Install dependencies");
      expect(checkoutIdx).toBeGreaterThanOrEqual(0);
      expect(job.steps[checkoutIdx].with).toMatchObject({
        "persist-credentials": false,
        "fetch-depth": 0,
        filter: "blob:none",
      });
      expect(mergeIdx).toBeGreaterThan(checkoutIdx);
      expect(mergeIdx).toBeLessThan(installIdx);
      expect(job.steps[mergeIdx].if).toBe("inputs.head_sha != ''");
    }
  );
});
