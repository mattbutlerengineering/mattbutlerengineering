import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getSessionDiff } from "../session-diff.js";

let templateDir: string;
let dir: string;
const shIn = (cwd: string, ...args: string[]): string =>
  execFileSync("git", args, { cwd, encoding: "utf8" });
const sh = (...args: string[]): string => shIn(dir, ...args);

// Seed one base repo once in beforeAll and copy per test (7 git spawns instead of 35).
beforeAll(() => {
  templateDir = mkdtempSync(join(tmpdir(), "session-diff-tpl-"));
  shIn(templateDir, "init", "-q", "-b", "main");
  shIn(templateDir, "config", "user.email", "t@t.t");
  shIn(templateDir, "config", "user.name", "t");
  shIn(templateDir, "config", "commit.gpgsign", "false");
  // Its lock file can vanish while the template is copied.
  shIn(templateDir, "config", "maintenance.auto", "false");
  mkdirSync(join(templateDir, "src"));
  writeFileSync(join(templateDir, "src/a.ts"), "export const a = 1;\n");
  shIn(templateDir, "add", ".");
  shIn(templateDir, "commit", "-q", "-m", "base");
  shIn(templateDir, "checkout", "-q", "-b", "agent/x");
});

afterAll(() => rmSync(templateDir, { recursive: true, force: true }));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "session-diff-"));
  cpSync(templateDir, dir, { recursive: true });
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("getSessionDiff", () => {
  it("is empty (captured, not undefined) when the agent changed nothing", async () => {
    expect(await getSessionDiff(dir, "main")).toBe("");
  });

  it("includes a production change committed mid-session even when the last commit is tests only", async () => {
    writeFileSync(join(dir, "src/a.ts"), "export const a = 2;\n");
    sh("commit", "-q", "-am", "prod");
    writeFileSync(join(dir, "src/a.test.ts"), "// test\n");
    sh("add", ".");
    sh("commit", "-q", "-m", "tests");
    const diff = await getSessionDiff(dir, "main");
    expect(diff).toContain("src/a.ts");
    expect(diff).toContain("+export const a = 2;");
    expect(diff).toContain("src/a.test.ts");
  });

  it("includes uncommitted and untracked changes", async () => {
    writeFileSync(join(dir, "src/a.ts"), "export const a = 3;\n");
    writeFileSync(join(dir, "src/new.ts"), "export const n = 1;\n");
    const diff = await getSessionDiff(dir, "main");
    expect(diff).toContain("+export const a = 3;");
    expect(diff).toContain("src/new.ts");
  });

  it("captures a diff larger than Node's 1 MiB default buffer", async () => {
    writeFileSync(join(dir, "big.txt"), "x".repeat(100) + "\n".repeat(1) + "y".repeat(1_500_000));
    const diff = await getSessionDiff(dir, "main");
    expect(diff).toBeDefined();
    expect(diff!.length).toBeGreaterThan(1_048_576);
  });

  it("returns undefined (could not capture) when git fails", async () => {
    expect(await getSessionDiff(dir, "no-such-branch")).toBeUndefined();
    expect(await getSessionDiff(join(dir, "missing"), "main")).toBeUndefined();
  });
});
