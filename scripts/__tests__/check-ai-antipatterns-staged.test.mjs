import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readGitBlobsBatch } from "../check-ai-antipatterns-staged.mjs";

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

  it("readGitBlobsBatch does not desync on a missing spec whose path contains a space", () => {
    // `git cat-file --batch`'s missing line is `<echoed spec> missing`, and
    // the echoed spec is the literal input string -- for a path containing a
    // space, a bare token-count check on that line misreads it as a present
    // 3-token "<sha> <type> <size>" header, corrupting every later entry in
    // the same batch call.
    writeFileSync(join(repo, "src", "new file.ts"), "export const spaced = 1;\n");
    git(repo, "add", "src/new file.ts");

    const results = readGitBlobsBatch(repo, [
      "HEAD:src/clean.ts",
      "HEAD:src/new file.ts", // missing: added file has no HEAD blob; path has a space
      ":src/new file.ts", // present: must not be corrupted by the missing entry above
    ]);

    expect(results[0]).toBe("export const a = 1;\n");
    expect(results[1]).toBeNull();
    expect(results[2]).toBe("export const spaced = 1;\n");
  });

  it("exits non-zero for a rename plus a new file in the same staged batch", () => {
    // Exercises one `git cat-file --batch` call carrying mixed spec kinds:
    // a HEAD-side rename source, a staged-side rename target, and a
    // staged-only addition with no HEAD counterpart.
    git(repo, "mv", "src/legacy.ts", "src/renamed.ts");
    writeFileSync(join(repo, "src", "renamed.ts"), "export const oldVal = val as any;\n");
    writeFileSync(join(repo, "src", "brandNew.ts"), "export const fresh = val as any;\n");
    git(repo, "add", "src/renamed.ts", "src/brandNew.ts");
    const res = runStaged();
    expect(res.status).not.toBe(0);
    expect(`${res.stdout}${res.stderr}`).toContain("anyType");
  });

  it("stays well under a per-file-git-spawn budget for a large staged set", () => {
    // Forcing function for the batched `git cat-file --batch` read: a
    // per-file `git show` spawn (the pre-fix shape) measured ~2.7s for 400
    // staged files on this machine, while the batched read measures ~130ms.
    // 1500ms leaves ample margin for the batched path on a slower CI runner
    // while still catching a regression back to one spawn per file.
    const N = 400;
    for (let i = 0; i < N; i++) {
      writeFileSync(join(repo, "src", `f${i}.ts`), `export const v${i} = ${i};\n`);
    }
    git(repo, "add", ".");
    git(repo, "commit", "-qm", "bulk base");
    for (let i = 0; i < N; i++) {
      writeFileSync(join(repo, "src", `f${i}.ts`), `export const v${i} = ${i + 1};\n`);
    }
    git(repo, "add", ".");

    const start = Date.now();
    const res = runStaged();
    const elapsed = Date.now() - start;

    expect(res.status).toBe(0);
    expect(elapsed, `took ${elapsed}ms for ${N} staged files`).toBeLessThan(1500);
  });

  it("is wired into .husky/pre-commit", () => {
    const hook = readFileSync(join(REPO_ROOT, ".husky", "pre-commit"), "utf8");
    expect(hook).toContain("scripts/check-ai-antipatterns-staged.mjs");
  });
});
