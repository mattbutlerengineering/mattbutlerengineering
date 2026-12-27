// How the main lookup calls git: retries, prompts and repository overrides.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { runGit, type RunGitOptions } from "../run-git.js";
import { fetchTrustedTip } from "../trusted-upstream.js";

vi.mock("../run-git.js", () => ({ runGit: vi.fn() }));

const TIP = "a".repeat(40);
const UPSTREAM = { url: "https://example.test/repo.git", branch: "main" };

/** Fails the first `failures` remote lookups, then answers. */
function fakeGit(failures: number): void {
  let remaining = failures;
  vi.mocked(runGit).mockImplementation(async (args) => {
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

    await expect(fetchTrustedTip("/worktree", UPSTREAM)).resolves.toBe(TIP);
    expect(callsTo("ls-remote")).toHaveLength(2);
  });

  it("gives up after the second failure", async () => {
    fakeGit(2);

    await expect(fetchTrustedTip("/worktree", UPSTREAM)).resolves.toBeUndefined();
    expect(callsTo("ls-remote")).toHaveLength(2);
  });

  it("never prompts, and ignores global config files", async () => {
    fakeGit(0);

    await fetchTrustedTip("/worktree", UPSTREAM);

    for (const options of [...callsTo("ls-remote"), ...callsTo("fetch")]) {
      expect(options?.env).toMatchObject({
        GIT_TERMINAL_PROMPT: "0",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
      });
    }
  });

  it("overrides the repository's commands on the fetch", async () => {
    fakeGit(0);

    await fetchTrustedTip("/worktree", UPSTREAM);

    const env = callsTo("fetch")[0]?.env ?? {};
    const settings = Array.from({ length: Number(env["GIT_CONFIG_COUNT"]) }, (_, index) => [
      env[`GIT_CONFIG_KEY_${index}`],
      env[`GIT_CONFIG_VALUE_${index}`],
    ]);
    expect(settings).toEqual(
      expect.arrayContaining([
        ["core.sshCommand", "ssh"],
        ["core.hooksPath", "/dev/null"],
        ["credential.helper", ""],
      ])
    );
  });
});
