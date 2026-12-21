import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const SCRIPT_PATH = join(REPO_ROOT, "scripts", "check-ai-antipatterns-staged.mjs");

const GIT_ENV = {
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
};

function git(cwd, ...args) {
  execFileSync("git", args, {
    cwd,
    env: { ...process.env, ...GIT_ENV },
    stdio: "ignore",
  });
}

describe("check-ai-antipatterns-staged", () => {
  let repo;

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "antipattern-staged-"));
    git(repo, "init", "-q", "-b", "main");
    mkdirSync(join(repo, "src"), { recursive: true });
    writeFileSync(join(repo, "src", "clean.ts"), "export const a = 1;\n");
    writeFileSync(join(repo, "src", "legacy.ts"), "export const oldVal = x as any;\n");
    git(repo, "add", ".");
    git(repo, "commit", "-qm", "base");
  });

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
  });

  const runStaged = () =>
    spawnSync("node", [SCRIPT_PATH], {
      cwd: repo,
      encoding: "utf8",
      timeout: 15_000,
    });

  it("exits 0 immediately when no code files are staged", () => {
    writeFileSync(join(repo, "README.md"), "# docs\n");
    git(repo, "add", "README.md");
    const res = runStaged();
    expect(res.status).toBe(0);
  });

  it("exits 0 when a staged code change adds no new antipatterns", () => {
    writeFileSync(join(repo, "src", "clean.ts"), "export const a = 2;\n");
    git(repo, "add", "src/clean.ts");
    const res = runStaged();
    expect(res.status).toBe(0);
  });

  it("exits non-zero when a staged change introduces a new antipattern", () => {
    writeFileSync(join(repo, "src", "clean.ts"), "export const a = val as any;\n");
    git(repo, "add", "src/clean.ts");
    const res = runStaged();
    expect(res.status).not.toBe(0);
    expect(`${res.stdout}${res.stderr}`).toContain("anyType");
  });

  it("exits 0 when a staged change moves/replaces an antipattern with net delta 0", () => {
    writeFileSync(join(repo, "src", "legacy.ts"), "export const oldVal = 1;\n");
    writeFileSync(join(repo, "src", "clean.ts"), "export const a = val as any;\n");
    git(repo, "add", "src/legacy.ts", "src/clean.ts");
    const res = runStaged();
    expect(res.status).toBe(0);
  });

  it("exits 0 when a staged change deletes a file containing antipatterns", () => {
    git(repo, "rm", "-q", "src/legacy.ts");
    const res = runStaged();
    expect(res.status).toBe(0);
  });

  it("is wired into .husky/pre-commit", () => {
    const hook = readFileSync(join(REPO_ROOT, ".husky", "pre-commit"), "utf8");
    expect(hook).toContain("scripts/check-ai-antipatterns-staged.mjs");
  });
});
