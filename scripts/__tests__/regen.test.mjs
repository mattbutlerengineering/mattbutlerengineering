import { describe, it, expect, vi, beforeEach } from "vitest";
import { spawnSync, execFile } from "node:child_process";

// regen.mjs's isClean() shells out via spawnSync, and its generator runs via
// execFile — mock both so tests control staleness/exit codes without
// touching the real git tree or spawning real generators.
vi.mock("node:child_process", () => ({
  spawnSync: vi.fn(),
  execFile: vi.fn(),
}));

const mockSpawnSync = vi.mocked(spawnSync);
const mockExecFile = vi.mocked(execFile);

/** Resolves (via execFile's callback) after `ms`, recording its own overlap window in `live`. */
function tracker(ms) {
  const live = { now: 0, peak: 0 };
  function impl(_cmd, _args, _options, callback) {
    live.now += 1;
    live.peak = Math.max(live.peak, live.now);
    setTimeout(() => {
      live.now -= 1;
      callback(null, "", "");
    }, ms);
  }
  return { live, impl };
}

describe("regen --check", () => {
  let logSpy;
  let errorSpy;
  let exitSpy;

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
    mockSpawnSync.mockReset();
    logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    exitSpy = vi.spyOn(process, "exit").mockImplementation(() => {});
  });

  async function loadRunCheck() {
    const mod = await import("../regen.mjs");
    return mod.runCheck;
  }

  it("exits 0 when every family is clean", async () => {
    mockSpawnSync.mockReturnValue({ status: 0 });

    const runCheck = await loadRunCheck();
    runCheck();

    expect(exitSpy).toHaveBeenCalledWith(0);
    expect(logSpy.mock.calls.flat().join("\n")).toContain("up to date");
  });

  it("flags a family whose committed output is dirty in git", async () => {
    mockSpawnSync.mockImplementation((cmd, args) => {
      if (cmd === "git" && args.some((a) => String(a).includes("generated-schemas.ts"))) {
        return { status: 1 }; // dirty in git
      }
      return { status: 0 };
    });

    const runCheck = await loadRunCheck();
    runCheck();

    expect(exitSpy).toHaveBeenCalledWith(1);
    const out = errorSpy.mock.calls.flat().join("\n");
    expect(out).toContain("rialto-catalog-schemas");
    expect(out).toContain("pnpm --filter @mbe/rialto-catalog generate");
  });

  it("never shells out to `mbe pack`", async () => {
    mockSpawnSync.mockReturnValue({ status: 0 });

    const runCheck = await loadRunCheck();
    runCheck();

    const packCalls = mockSpawnSync.mock.calls.filter(
      ([cmd, args]) => cmd === "pnpm" && args.includes("pack")
    );
    expect(packCalls).toHaveLength(0);
  });
});

describe("regen", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
    mockSpawnSync.mockReset();
    mockExecFile.mockReset();
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  it("runs every manifest family's generator command once", async () => {
    mockExecFile.mockImplementation((_cmd, _args, _options, callback) => callback(null, "", ""));
    const { FAMILIES } = await import("../regen-manifest.mjs");
    const { runRegen } = await import("../regen.mjs");

    await runRegen();

    expect(mockExecFile).toHaveBeenCalledTimes(FAMILIES.length);
  });

  it("throws naming the family when a generator fails", async () => {
    mockExecFile.mockImplementation((_cmd, _args, _options, callback) =>
      callback(Object.assign(new Error("boom"), { code: 2 }))
    );
    const { FAMILIES } = await import("../regen-manifest.mjs");
    const { runRegen } = await import("../regen.mjs");

    await expect(runRegen()).rejects.toThrow(`[${FAMILIES[0].id}] generator exited with code 2`);
  });

  it("runs every family's generator concurrently, not one at a time (#regen-speed)", async () => {
    // The defect: 9 families' generators ran strictly sequentially via a
    // `for` loop, summing to ~12s on every gated `git push`, even though
    // none of them reads another's output.
    const { live, impl } = tracker(5);
    mockExecFile.mockImplementation(impl);
    const { FAMILIES } = await import("../regen-manifest.mjs");
    const { runRegen } = await import("../regen.mjs");

    await runRegen();

    expect(live.peak).toBe(FAMILIES.length);
  });

  it("runs only the requested family ids when given a subset", async () => {
    mockExecFile.mockImplementation((_cmd, _args, _options, callback) => callback(null, "", ""));
    const { runRegen } = await import("../regen.mjs");

    await runRegen(["dep-graph-md", "cursorrules"]);

    expect(mockExecFile).toHaveBeenCalledTimes(2);
    const cmds = mockExecFile.mock.calls.map(([cmd, args]) => [cmd, ...args].join(" "));
    expect(cmds).toContain("pnpm graph");
    expect(cmds).toContain("pnpm --filter @mbe/cli start sync-rules");
  });

  it("runs no generator when given an empty family list", async () => {
    const stdoutSpy = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const { runRegen } = await import("../regen.mjs");

    await runRegen([]);

    expect(mockExecFile).not.toHaveBeenCalled();
    expect(stdoutSpy).toHaveBeenCalledWith(
      expect.stringMatching(/no affected generated artifacts/i)
    );
  });

  it("throws on an unknown family id", async () => {
    const { runRegen } = await import("../regen.mjs");
    await expect(runRegen(["does-not-exist"])).rejects.toThrow(/unknown regen family/i);
  });
});

describe("regen --changed-since", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
    mockSpawnSync.mockReset();
    mockExecFile.mockReset();
  });

  it("parses --changed-since in both space and equals forms", async () => {
    const { parseChangedSinceFlag } = await import("../regen.mjs");
    expect(parseChangedSinceFlag(["--changed-since", "origin/main"])).toBe("origin/main");
    expect(parseChangedSinceFlag(["--changed-since=origin/main"])).toBe("origin/main");
    expect(parseChangedSinceFlag(["--families=cursorrules"])).toBeNull();
  });

  it("gives --families precedence over --changed-since without running git diff", async () => {
    const { resolveRequestedFamilies } = await import("../regen.mjs");

    expect(
      resolveRequestedFamilies(["--families=cursorrules", "--changed-since=origin/main"])
    ).toEqual(["cursorrules"]);
    expect(
      resolveRequestedFamilies([
        "--changed-since",
        "origin/main",
        "--families",
        "dep-graph-md,cursorrules",
      ])
    ).toEqual(["dep-graph-md", "cursorrules"]);
    expect(resolveRequestedFamilies(["--families="])).toEqual([]);
    expect(mockSpawnSync).not.toHaveBeenCalled();
  });

  it("returns null when neither --families nor --changed-since is passed", async () => {
    const { resolveRequestedFamilies } = await import("../regen.mjs");
    expect(resolveRequestedFamilies([])).toBeNull();
    expect(mockSpawnSync).not.toHaveBeenCalled();
  });

  it("returns only affected family ids from a blob-free git diff", async () => {
    mockSpawnSync.mockReturnValue({
      status: 0,
      stdout: "AGENTS.md\napps/hospitality/src/pages/HomePage.tsx\n",
    });
    const { resolveChangedSinceFamilies } = await import("../regen.mjs");

    const ids = resolveChangedSinceFamilies("origin/main");

    expect(ids).toEqual(["cursorrules"]);
    expect(mockSpawnSync).toHaveBeenCalledWith(
      "git",
      ["diff", "--name-only", "--no-renames", "--end-of-options", "origin/main...HEAD"],
      expect.objectContaining({ encoding: "utf8" })
    );
  });

  it("rejects baseRef values starting with '-' or empty strings without running git", async () => {
    const { resolveChangedSinceFamilies } = await import("../regen.mjs");

    for (const badRef of ["--output=/tmp/evil", "-U0", "-"]) {
      expect(() => resolveChangedSinceFamilies(badRef), badRef).toThrow(/invalid/i);
    }
    expect(() => resolveChangedSinceFamilies("")).toThrow(/invalid/i);
    expect(mockSpawnSync).not.toHaveBeenCalled();
  });

  it("returns an empty list when no regen-relevant files changed", async () => {
    mockSpawnSync.mockReturnValue({
      status: 0,
      stdout:
        "apps/hospitality/src/pages/HomePage.tsx\nscripts/__tests__/run-repo-audit.test.mjs\n",
    });
    const { resolveChangedSinceFamilies } = await import("../regen.mjs");

    expect(resolveChangedSinceFamilies("origin/main")).toEqual([]);
  });

  it("fails closed (returns null -> run all families) when git diff exits non-zero", async () => {
    const stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    mockSpawnSync.mockReturnValue({ status: 128, stdout: "", stderr: "unknown revision" });
    const { resolveChangedSinceFamilies } = await import("../regen.mjs");

    expect(resolveChangedSinceFamilies("origin/main")).toBeNull();
    expect(stderrSpy).toHaveBeenCalled();
  });
});
