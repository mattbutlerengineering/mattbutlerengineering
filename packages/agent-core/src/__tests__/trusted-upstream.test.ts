// How the main lookup calls git: retries, prompts and repository overrides.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { runGit, type RunGitOptions } from "../run-git.js";
import { fetchTrustedTip } from "../trusted-upstream.js";
import { PUSH_AUTH_NAMES } from "../worktree-guard.js";

vi.mock("../run-git.js", () => ({ runGit: vi.fn() }));

const TIP = "a".repeat(40);
const BASE = "b".repeat(40);
const UPSTREAM = { url: "https://example.test/repo.git", branch: "main" };

/** Fails the first `failures` remote lookups, then answers. */
function fakeGit(failures: number): void {
  let remaining = failures;
  vi.mocked(runGit).mockImplementation(async (args) => {
    if (args.includes("--git-common-dir")) return "/common";
    if (!args.includes("ls-remote")) return "";
    if (remaining > 0) {
      remaining -= 1;
      throw new Error("network");
    }
    return `${TIP}\trefs/heads/main`;
  });
}

const callsTo = (command: string): readonly (RunGitOptions | undefined)[] =>
  vi
    .mocked(runGit)
    .mock.calls.filter(([args]) => args.includes(command))
    .map(([, options]) => options);

describe("fetchTrustedTip", () => {
  beforeEach(() => {
    vi.stubEnv("GIT_SSH", undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.mocked(runGit).mockReset();
  });

  it("retries a failed lookup once", async () => {
    fakeGit(1);

    await expect(fetchTrustedTip("/worktree", UPSTREAM, BASE)).resolves.toBe(TIP);
    expect(callsTo("ls-remote")).toHaveLength(2);
  });

  it("gives up after the second failure", async () => {
    fakeGit(2);

    await expect(fetchTrustedTip("/worktree", UPSTREAM, BASE)).resolves.toBeUndefined();
    expect(callsTo("ls-remote")).toHaveLength(2);
  });

  it("never prompts, and ignores global config files", async () => {
    fakeGit(0);

    await fetchTrustedTip("/worktree", UPSTREAM, BASE);

    for (const options of [...callsTo("ls-remote"), ...callsTo("fetch")]) {
      expect(options?.env).toMatchObject({
        GIT_TERMINAL_PROMPT: "0",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
      });
    }
  });

  it("fetches from the empty repository into the worktree's objects, without gc", async () => {
    fakeGit(0);

    await fetchTrustedTip("/worktree", UPSTREAM, BASE);

    const [fetch] = vi.mocked(runGit).mock.calls.filter(([args]) => args.includes("fetch"));
    expect(fetch?.[0]).toEqual(expect.arrayContaining(["--git-dir", "--no-auto-maintenance"]));
    expect(fetch?.[1]?.cwd).toBeUndefined();
    expect(fetch?.[1]?.env?.["GIT_OBJECT_DIRECTORY"]).toBe("/common/objects");
  });

  it("gives the two remote calls the push credentials", async () => {
    fakeGit(0);

    await fetchTrustedTip("/worktree", UPSTREAM, BASE);

    for (const options of [...callsTo("ls-remote"), ...callsTo("fetch")]) {
      expect(options?.credentials).toEqual(PUSH_AUTH_NAMES);
    }
    expect(callsTo("update-ref")[0]?.credentials).toBeUndefined();
  });

  it("keeps hooks and fsmonitor off, since these settings replace runGit's", async () => {
    fakeGit(0);

    await fetchTrustedTip("/worktree", UPSTREAM, BASE);

    const env = callsTo("fetch")[0]?.env ?? {};
    const settings = Array.from({ length: Number(env["GIT_CONFIG_COUNT"]) }, (_, index) => [
      env[`GIT_CONFIG_KEY_${index}`],
      env[`GIT_CONFIG_VALUE_${index}`],
    ]);
    expect(settings.slice(-2)).toEqual([
      ["core.hooksPath", "/dev/null"],
      ["core.fsmonitor", "false"],
    ]);
  });
});
