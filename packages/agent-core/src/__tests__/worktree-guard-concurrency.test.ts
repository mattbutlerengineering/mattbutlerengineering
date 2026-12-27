/**
 * The guard runs many `git` reads before every parent step. Reads that do not
 * depend on each other run together, but the order between stages is a security
 * property: nothing looks at files until the config and nested repositories are
 * cleared.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ChildProcess from "node:child_process";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertWorktreeUntouched, forgetWorktree, trackWorktree } from "../worktree-guard.js";

const spawned = vi.hoisted(() => ({
  inFlight: 0,
  calls: [] as { args: string; startedAfter: number; inFlight: number }[],
  finished: 0,
}));

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof ChildProcess>();
  const { promisify } = await import("node:util");
  const run = promisify(actual.execFile);
  const recorded = async (file: string, args: string[], options: object) => {
    spawned.inFlight += 1;
    spawned.calls.push({
      args: args.join(" "),
      startedAfter: spawned.finished,
      inFlight: spawned.inFlight,
    });
    try {
      return await run(file, args, options);
    } finally {
      spawned.inFlight -= 1;
      spawned.finished += 1;
    }
  };
  return { ...actual, execFile: Object.assign(vi.fn(), { [promisify.custom]: recorded }) };
});

let repo: string;

const git = (...args: string[]): string => execFileSync("git", args, { cwd: repo }).toString();

beforeEach(async () => {
  vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  repo = mkdtempSync(join(tmpdir(), "guard-concurrency-"));
  writeFileSync(join(repo, "package.json"), "{}");
  git("init", "-q");
  git("add", "-A");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "init");
  await trackWorktree(repo);
  spawned.calls = [];
  spawned.finished = 0;
});

afterEach(() => {
  forgetWorktree(repo);
  vi.unstubAllEnvs();
  rmSync(repo, { recursive: true, force: true });
});

describe("assertWorktreeUntouched git reads", () => {
  it("runs each stage together, and only after the stage before it finished", async () => {
    await assertWorktreeUntouched(repo);

    // Config (2 reads), then gitlinks (3), then the changed-path reads (8).
    const stages = [spawned.calls.slice(0, 2), spawned.calls.slice(2, 5), spawned.calls.slice(5)];
    expect(stages.map((stage) => stage.map((call) => call.inFlight))).toEqual([
      [1, 2],
      [1, 2, 3],
      [1, 2, 3, 4, 5, 6, 7, 8],
    ]);
    expect(stages.map((stage) => [...new Set(stage.map((call) => call.startedAfter))])).toEqual([
      [0],
      [2],
      [5],
    ]);
    expect(stages[0]?.map((call) => call.args.split(" ")[0])).toEqual(["rev-parse", "config"]);
  });
});
