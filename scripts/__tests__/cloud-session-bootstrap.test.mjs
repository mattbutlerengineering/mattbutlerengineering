import { describe, test, expect, vi } from "vitest";
import {
  CLOUD_BOOTSTRAP_COMMANDS,
  isShebanglessPlaceholder,
  repairPnpmNativeBinary,
  runCloudSessionBootstrap,
  runMetricsDataPull,
  runMetricsDataPush,
  shouldBootstrapCloudSession,
} from "../cloud-session-bootstrap.mjs";

const PACKAGE_JSON_PINNED = JSON.stringify({ packageManager: "pnpm@12.31.0" });
const PLACEHOLDER_BYTES = Buffer.from("# pnpm's native binary replaces this file\n");
const ELF_BYTES = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00]);
const SHEBANG_BYTES = Buffer.from('#!/bin/sh\nexec node ./bin/pnpm.mjs "$@"\n');

describe("shouldBootstrapCloudSession", () => {
  test("cloud session without node_modules → true", () => {
    expect(
      shouldBootstrapCloudSession({ env: { CLAUDE_CODE_REMOTE: "true" }, hasNodeModules: false })
    ).toBe(true);
  });

  // Presence alone no longer settles it: the container image ships a pre-baked
  // `node_modules`, so an unstated provenance has to repair, not trust.
  test("cloud session with node_modules but no stated provenance → true", () => {
    expect(
      shouldBootstrapCloudSession({ env: { CLAUDE_CODE_REMOTE: "true" }, hasNodeModules: true })
    ).toBe(true);
  });

  test("local session (var unset or not 'true') → false even without node_modules", () => {
    expect(shouldBootstrapCloudSession({ env: {}, hasNodeModules: false })).toBe(false);
    expect(
      shouldBootstrapCloudSession({ env: { CLAUDE_CODE_REMOTE: "false" }, hasNodeModules: false })
    ).toBe(false);
    expect(
      shouldBootstrapCloudSession({ env: { CLAUDE_CODE_REMOTE: "" }, hasNodeModules: false })
    ).toBe(false);
  });

  test("cloud session whose node_modules was installed from another lockfile -> true", () => {
    expect(
      shouldBootstrapCloudSession({
        env: { CLAUDE_CODE_REMOTE: "true" },
        hasNodeModules: true,
        installedLockfileMatches: false,
      })
    ).toBe(true);
  });

  test("cloud session installed from this checkout's lockfile -> false", () => {
    expect(
      shouldBootstrapCloudSession({
        env: { CLAUDE_CODE_REMOTE: "true" },
        hasNodeModules: true,
        installedLockfileMatches: true,
      })
    ).toBe(false);
  });

  test("unknown provenance repairs rather than trusting the tree", () => {
    expect(
      shouldBootstrapCloudSession({
        env: { CLAUDE_CODE_REMOTE: "true" },
        hasNodeModules: true,
        installedLockfileMatches: undefined,
      })
    ).toBe(true);
  });

  test("local session is still a no-op even on a lockfile mismatch", () => {
    expect(
      shouldBootstrapCloudSession({
        env: {},
        hasNodeModules: true,
        installedLockfileMatches: false,
      })
    ).toBe(false);
  });

  test("non-boolean hasNodeModules throws (fail closed)", () => {
    expect(() => shouldBootstrapCloudSession({ env: {}, hasNodeModules: undefined })).toThrow(
      TypeError
    );
  });
});

describe("runCloudSessionBootstrap", () => {
  const base = { repoRoot: "/repo", log: () => {} };

  test("local session spawns nothing", () => {
    const exec = vi.fn();
    const result = runCloudSessionBootstrap({ ...base, env: {}, exists: () => false, exec });
    expect(result).toEqual({ ran: false, ok: true });
    expect(exec).not.toHaveBeenCalled();
  });

  // A matching lockfile proves third-party deps are current; it says nothing
  // about whether a pre-baked workspace package `dist/` (e.g. `@mbe/types`)
  // was built from this checkout's own commit. Measured 2026-12-11: a
  // session's baked `@mbe/types/dist` predated a merged schema change with
  // no lockfile diff, so `shouldBootstrapCloudSession` skipped the build
  // entirely and every reservations route serving that schema 500'd. The
  // build still runs here — turbo's content-hash cache makes a no-op rebuild
  // near-instant ("FULL TURBO", ~100ms measured), so skipping install when
  // the lockfile matches stays cheap while the build keeps checking freshness.
  test("cloud session installed from this checkout's lockfile still refreshes the build", () => {
    const exec = vi.fn();
    const result = runCloudSessionBootstrap({
      ...base,
      env: { CLAUDE_CODE_REMOTE: "true" },
      exists: () => true,
      readText: () => "lockfile-A",
      exec,
    });
    expect(result).toEqual({ ran: true, ok: true });
    expect(exec.mock.calls.map(([cmd, args]) => [cmd, ...args].join(" "))).toEqual([
      "pnpm build --filter @mbe/cli...",
    ]);
  });

  // #8169 gated the install on `node_modules` being absent. The container
  // image ships a pre-baked `node_modules`, so a cloud session whose checkout
  // moved past the image skipped the install and ran its gates against a stale
  // tree: `pnpm lint` and `pnpm typecheck` both failed with 13 TS2307s in
  // `services/agent`, whose `@modelcontextprotocol/sdk` dependency arrived in
  // 01373cd (#9734) after the image was baked.
  test("cloud session with a stale pre-baked node_modules installs and builds", () => {
    const exec = vi.fn();
    const log = vi.fn();
    const result = runCloudSessionBootstrap({
      ...base,
      log,
      env: { CLAUDE_CODE_REMOTE: "true" },
      exists: () => true,
      readText: (path) => (path.includes("node_modules") ? "lockfile-OLD" : "lockfile-NEW"),
      exec,
    });
    expect(result).toEqual({ ran: true, ok: true });
    expect(exec.mock.calls.map(([cmd, args]) => [cmd, ...args].join(" "))).toEqual([
      "pnpm install --frozen-lockfile",
      "pnpm build --filter @mbe/cli...",
    ]);
    expect(log.mock.calls[0][0]).toContain("lockfile");
  });

  test("an unreadable last-install lockfile repairs rather than trusting the tree", () => {
    const exec = vi.fn();
    const result = runCloudSessionBootstrap({
      ...base,
      env: { CLAUDE_CODE_REMOTE: "true" },
      exists: () => true,
      readText: () => {
        throw new Error("ENOENT");
      },
      exec,
    });
    expect(result).toEqual({ ran: true, ok: true });
    expect(exec).toHaveBeenCalledTimes(2);
  });

  test("cloud session without node_modules runs install then cli build in the repo root", () => {
    const exec = vi.fn();
    const result = runCloudSessionBootstrap({
      ...base,
      env: { CLAUDE_CODE_REMOTE: "true" },
      exists: () => false,
      readText: () => "unused",
      exec,
    });
    expect(result).toEqual({ ran: true, ok: true });
    expect(exec.mock.calls.map(([cmd, args]) => [cmd, ...args].join(" "))).toEqual([
      "pnpm install --frozen-lockfile",
      "pnpm build --filter @mbe/cli...",
    ]);
    expect(exec.mock.calls.every(([, , opts]) => opts.cwd === "/repo")).toBe(true);
    expect(CLOUD_BOOTSTRAP_COMMANDS).toHaveLength(2);
  });

  test("a failing step is logged, stops the sequence, and does not throw", () => {
    const exec = vi.fn(() => {
      throw new Error("boom");
    });
    const log = vi.fn();
    const result = runCloudSessionBootstrap({
      repoRoot: "/repo",
      log,
      env: { CLAUDE_CODE_REMOTE: "true" },
      exists: () => false,
      exec,
    });
    expect(result).toEqual({ ran: true, ok: false });
    expect(exec).toHaveBeenCalledTimes(1);
    expect(log.mock.calls.at(-1)[0]).toContain("boom");
  });

  // #14035: turbo's Rust process spawner has no ENOEXEC-under-a-shell retry,
  // so a left-over pnpm self-managed placeholder silently breaks every build
  // step here. `repairPnpm` runs before the command sequence so a repair
  // attempt happens on every cloud session, not just ones that also install.
  test("runs the injected repairPnpm step before the command sequence", () => {
    const exec = vi.fn();
    const calls = [];
    const repairPnpm = vi.fn(() => {
      calls.push("repair");
      return { ran: true, ok: true };
    });
    exec.mockImplementation(() => calls.push("exec"));
    const result = runCloudSessionBootstrap({
      ...base,
      env: { CLAUDE_CODE_REMOTE: "true" },
      exists: () => true,
      readText: () => "lockfile-A",
      exec,
      repairPnpm,
    });
    expect(result).toEqual({ ran: true, ok: true });
    expect(repairPnpm).toHaveBeenCalledOnce();
    expect(calls).toEqual(["repair", "exec"]);
  });

  test("a throwing repairPnpm is logged but does not stop the command sequence", () => {
    const exec = vi.fn();
    const log = vi.fn();
    const repairPnpm = () => {
      throw new Error("no package.json");
    };
    const result = runCloudSessionBootstrap({
      ...base,
      log,
      env: { CLAUDE_CODE_REMOTE: "true" },
      exists: () => true,
      readText: () => "lockfile-A",
      exec,
      repairPnpm,
    });
    expect(result).toEqual({ ran: true, ok: true });
    expect(exec).toHaveBeenCalledTimes(1);
    expect(log.mock.calls.flat().join("\n")).toContain("no package.json");
  });

  test("with no repairPnpm given, the default is a no-op (existing behavior unchanged)", () => {
    const exec = vi.fn();
    const result = runCloudSessionBootstrap({
      ...base,
      env: { CLAUDE_CODE_REMOTE: "true" },
      exists: () => true,
      readText: () => "lockfile-A",
      exec,
    });
    expect(result).toEqual({ ran: true, ok: true });
  });
});

describe("isShebanglessPlaceholder", () => {
  test("an ELF native binary is not the placeholder", () => {
    expect(isShebanglessPlaceholder("/bin", () => ELF_BYTES)).toBe(false);
  });

  test("a real shebang script is not the placeholder", () => {
    expect(isShebanglessPlaceholder("/bin", () => SHEBANG_BYTES)).toBe(false);
  });

  test("pnpm's shebang-less self-install stub is the placeholder", () => {
    expect(isShebanglessPlaceholder("/bin", () => PLACEHOLDER_BYTES)).toBe(true);
  });

  test("an unreadable path is not the placeholder (fail closed on repair)", () => {
    expect(
      isShebanglessPlaceholder("/bin", () => {
        throw new Error("ENOENT");
      })
    ).toBe(false);
  });
});

describe("repairPnpmNativeBinary", () => {
  const basePaths = {
    repoRoot: "/repo",
    env: { PNPM_HOME: "/pnpm-home" },
    readText: () => PACKAGE_JSON_PINNED,
    log: () => {},
  };
  const installJsPath = "/pnpm-home/.tools/pnpm/12.31.0/node_modules/pnpm/install.js";

  test("replays install.js when the self-managed binary is the shebang-less placeholder", () => {
    const exec = vi.fn();
    const result = repairPnpmNativeBinary({
      ...basePaths,
      exists: () => true,
      readBytes: () => PLACEHOLDER_BYTES,
      exec,
    });
    expect(result).toEqual({ ran: true, ok: true });
    expect(exec).toHaveBeenCalledWith(
      "node",
      [installJsPath],
      expect.objectContaining({ cwd: "/pnpm-home/.tools/pnpm/12.31.0/node_modules/pnpm" })
    );
  });

  test("leaves an already-repaired native binary alone", () => {
    const exec = vi.fn();
    const result = repairPnpmNativeBinary({
      ...basePaths,
      exists: () => true,
      readBytes: () => ELF_BYTES,
      exec,
    });
    expect(result).toEqual({ ran: false, ok: true });
    expect(exec).not.toHaveBeenCalled();
  });

  test("does nothing when package.json pins no packageManager", () => {
    const exec = vi.fn();
    const exists = vi.fn(() => true);
    const result = repairPnpmNativeBinary({
      ...basePaths,
      readText: () => JSON.stringify({}),
      exists,
      readBytes: () => PLACEHOLDER_BYTES,
      exec,
    });
    expect(result).toEqual({ ran: false, ok: true });
    expect(exists).not.toHaveBeenCalled();
    expect(exec).not.toHaveBeenCalled();
  });

  test("an unreadable or malformed package.json does not throw (never-throws contract)", () => {
    const exec = vi.fn();
    const exists = vi.fn(() => true);
    const result = repairPnpmNativeBinary({
      ...basePaths,
      readText: () => {
        throw new Error("ENOENT: package.json");
      },
      exists,
      readBytes: () => PLACEHOLDER_BYTES,
      exec,
    });
    expect(result).toEqual({ ran: false, ok: true });
    expect(exists).not.toHaveBeenCalled();
    expect(exec).not.toHaveBeenCalled();
  });

  // #14097: a fresh container has not downloaded the pinned version yet, so
  // there is nothing to repair until some `pnpm` call fetches it. That first
  // call has to happen here, or the placeholder arrives after the repair ran.
  test("downloads the pinned version first, then repairs the placeholder it leaves", () => {
    let downloaded = false;
    const exec = vi.fn((cmd) => {
      if (cmd === "pnpm") downloaded = true;
    });
    const result = repairPnpmNativeBinary({
      ...basePaths,
      exists: () => downloaded,
      readBytes: () => PLACEHOLDER_BYTES,
      exec,
    });
    expect(result).toEqual({ ran: true, ok: true });
    expect(exec.mock.calls.map(([cmd, args]) => [cmd, ...args])).toEqual([
      ["pnpm", "--version"],
      ["node", installJsPath],
    ]);
    expect(exec.mock.calls[0][2]).toEqual(expect.objectContaining({ cwd: "/repo" }));
  });

  // pnpm 10 on macOS downloads the placeholder, then fails to spawn it: the
  // call throws although the download succeeded, so the repair must still run.
  test("repairs the placeholder even when the downloading call throws", () => {
    let downloaded = false;
    const exec = vi.fn((cmd) => {
      if (cmd !== "pnpm") return;
      downloaded = true;
      throw new Error("spawnSync pnpm ENOEXEC");
    });
    const result = repairPnpmNativeBinary({
      ...basePaths,
      exists: () => downloaded,
      readBytes: () => PLACEHOLDER_BYTES,
      exec,
    });
    expect(result).toEqual({ ran: true, ok: true });
    expect(exec).toHaveBeenCalledTimes(2);
  });

  test("does nothing more when the download leaves no self-managed binary", () => {
    const exec = vi.fn();
    const result = repairPnpmNativeBinary({
      ...basePaths,
      exists: () => false,
      readBytes: () => PLACEHOLDER_BYTES,
      exec,
    });
    expect(result).toEqual({ ran: false, ok: true });
    expect(exec).toHaveBeenCalledTimes(1);
  });

  test("a failing download is logged and does not throw", () => {
    const log = vi.fn();
    const result = repairPnpmNativeBinary({
      ...basePaths,
      log,
      exists: () => false,
      exec: () => {
        throw new Error("offline");
      },
    });
    expect(result).toEqual({ ran: false, ok: true });
    expect(log.mock.calls.flat().join("\n")).toContain("offline");
  });

  test("logs and reports failure without throwing when install.js itself fails", () => {
    const log = vi.fn();
    const exec = vi.fn(() => {
      throw new Error("ENOENT: node not found");
    });
    const result = repairPnpmNativeBinary({
      ...basePaths,
      log,
      exists: () => true,
      readBytes: () => PLACEHOLDER_BYTES,
      exec,
    });
    expect(result).toEqual({ ran: true, ok: false });
    expect(log.mock.calls.flat().join("\n")).toContain("ENOENT: node not found");
  });

  test("falls back to ~/.local/share/pnpm when PNPM_HOME and XDG_DATA_HOME are unset", () => {
    const exists = vi.fn(() => true);
    repairPnpmNativeBinary({
      ...basePaths,
      env: { HOME: "/home/user" },
      homedir: () => "/home/user",
      exists,
      readBytes: () => ELF_BYTES,
      exec: vi.fn(),
    });
    expect(exists).toHaveBeenCalledWith(
      "/home/user/.local/share/pnpm/.tools/pnpm/12.31.0/bin/pnpm"
    );
  });
});

describe("runMetricsDataPull", () => {
  test("pulls the metrics-data checkout in a cloud session", () => {
    const pull = vi.fn();
    expect(
      runMetricsDataPull({ env: { CLAUDE_CODE_REMOTE: "true" }, pull, log: () => {} })
    ).toEqual({ ran: true, ok: true });
    expect(pull).toHaveBeenCalledOnce();
  });

  test("does nothing in a local session", () => {
    const pull = vi.fn();
    expect(runMetricsDataPull({ env: {}, pull, log: () => {} })).toEqual({ ran: false, ok: true });
    expect(pull).not.toHaveBeenCalled();
  });

  test("logs and reports a failed pull without throwing", () => {
    const log = vi.fn();
    const pull = () => {
      throw new Error("couldn't find remote ref metrics-data");
    };
    expect(runMetricsDataPull({ env: { CLAUDE_CODE_REMOTE: "true" }, pull, log })).toEqual({
      ran: true,
      ok: false,
    });
    expect(log.mock.calls.flat().join("\n")).toMatch(/metrics-data\.mjs pull/);
  });
});

describe("runMetricsDataPush (Stop-hook safety net)", () => {
  test("pushes unpushed metric rows in a cloud session that has a checkout", () => {
    const push = vi.fn(() => ({ pushed: true, attempts: 1 }));
    expect(
      runMetricsDataPush({
        env: { CLAUDE_CODE_REMOTE: "true" },
        hasCheckout: true,
        push,
        log: () => {},
      })
    ).toEqual({ ran: true, ok: true });
    expect(push).toHaveBeenCalledWith(expect.stringMatching(/^chore\(metrics\): cloud session /));
  });

  test("does nothing locally or without a checkout", () => {
    const push = vi.fn();
    expect(runMetricsDataPush({ env: {}, hasCheckout: true, push, log: () => {} }).ran).toBe(false);
    expect(
      runMetricsDataPush({
        env: { CLAUDE_CODE_REMOTE: "true" },
        hasCheckout: false,
        push,
        log: () => {},
      }).ran
    ).toBe(false);
    expect(push).not.toHaveBeenCalled();
  });

  test("logs a failed push without throwing", () => {
    const log = vi.fn();
    const push = () => {
      throw new Error("rejected");
    };
    expect(
      runMetricsDataPush({ env: { CLAUDE_CODE_REMOTE: "true" }, hasCheckout: true, push, log })
    ).toEqual({ ran: true, ok: false });
    expect(log).toHaveBeenCalled();
  });
});
