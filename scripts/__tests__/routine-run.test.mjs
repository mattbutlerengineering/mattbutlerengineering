import { mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, vi } from "vitest";
import {
  AGENTS,
  acquireRoutineLock,
  buildCommand,
  buildStub,
  parseFrontmatter,
  parseArgs,
  runRoutine,
  tierFor,
} from "../routines/run.mjs";

const DOC = `---
trigger_id: trig_x
cron: "CRON_TZ=America/Los_Angeles 0 8 * * 5"
model: claude-opus-5
cadence: Fri 8:00am PT
---

# body
`;

describe("parseFrontmatter", () => {
  it("reads scalar fields and strips quotes", () => {
    const fm = parseFrontmatter(DOC);
    expect(fm.model).toBe("claude-opus-5");
    expect(fm.cron).toBe("CRON_TZ=America/Los_Angeles 0 8 * * 5");
  });

  it("returns an empty object when there is no frontmatter", () => {
    expect(parseFrontmatter("# just a heading\n")).toEqual({});
  });
});

describe("tierFor", () => {
  it("maps opus models to deep and everything else to standard", () => {
    expect(tierFor("claude-opus-5-5")).toBe("deep");
    expect(tierFor("claude-sonnet-5")).toBe("standard");
    expect(tierFor(undefined)).toBe("standard");
  });
});

describe("buildStub", () => {
  it("names the routine file and only that file", () => {
    const stub = buildStub("mbe-doc-rot");
    expect(stub).toContain("docs/routines/mbe-doc-rot.md");
    expect(stub).toContain("## Prompt");
  });
});

describe("parseArgs", () => {
  it("defaults to claude and not dry-run", () => {
    expect(parseArgs(["mbe-doc-rot"])).toMatchObject({
      name: "mbe-doc-rot",
      agent: "claude",
      dryRun: false,
      unattended: false,
    });
  });

  it("reads --agent, --dry-run, --unattended, --cleanup, --lock, and --timeout", () => {
    expect(
      parseArgs([
        "mbe-doc-rot",
        "--agent",
        "agy",
        "--dry-run",
        "--unattended",
        "--cleanup",
        "--lock",
        "--timeout",
        "30m",
      ])
    ).toMatchObject({
      agent: "agy",
      dryRun: true,
      unattended: true,
      cleanup: true,
      lock: true,
      timeout: "30m",
    });
  });

  it("rejects an unknown agent and a missing name", () => {
    expect(() => parseArgs(["x", "--agent", "bard"])).toThrow(/agent/);
    expect(() => parseArgs([])).toThrow(/name/);
  });
});

describe("buildCommand", () => {
  const stub = buildStub("mbe-doc-rot");

  it("supports exactly agy, claude, codex, gemini and omp", () => {
    expect([...AGENTS].sort()).toEqual(["agy", "claude", "codex", "gemini", "omp"]);
  });

  it("builds a headless agy call with tier defaults, timeout, and optional unattended flag", () => {
    const std = buildCommand("agy", {
      stub,
      tier: "standard",
      cwd: "/w",
      unattended: false,
      timeout: "45m",
      env: {},
    });
    expect(std.bin).toBe("agy");
    expect(std.args).toEqual([
      "-p",
      stub,
      "--output-format",
      "text",
      "--print-timeout",
      "45m",
      "--model",
      "gemini-4-neon-medium",
    ]);

    const deepUnattended = buildCommand("agy", {
      stub,
      tier: "deep",
      cwd: "/w",
      unattended: true,
      timeout: "60m",
      env: {},
    });
    expect(deepUnattended.args).toEqual([
      "-p",
      stub,
      "--output-format",
      "text",
      "--print-timeout",
      "60m",
      "--model",
      "gemini-4-neon-high",
      "--dangerously-skip-permissions",
    ]);

    const overridden = buildCommand("agy", {
      stub,
      tier: "standard",
      cwd: "/w",
      unattended: false,
      timeout: "45m",
      env: { ROUTINE_MODEL_AGY_STANDARD: "claude-sonnet-5-5-medium" },
    });
    expect(overridden.args).toContain("claude-sonnet-5-5-medium");
  });

  it("builds a headless claude call with the tier model", () => {
    const cmd = buildCommand("claude", {
      stub,
      tier: "deep",
      cwd: "/w",
      unattended: false,
      env: {},
    });
    expect(cmd.bin).toBe("claude");
    expect(cmd.args).toEqual(["-p", stub, "--model", "opus"]);
  });

  it("adds the unattended flag only when asked", () => {
    const on = buildCommand("claude", {
      stub,
      tier: "standard",
      cwd: "/w",
      unattended: true,
      env: {},
    });
    expect(on.args).toContain("--dangerously-skip-permissions");
    const off = buildCommand("claude", {
      stub,
      tier: "standard",
      cwd: "/w",
      unattended: false,
      env: {},
    });
    expect(off.args).not.toContain("--dangerously-skip-permissions");
  });

  it("builds codex exec with the working directory", () => {
    const cmd = buildCommand("codex", {
      stub,
      tier: "standard",
      cwd: "/w",
      unattended: false,
      env: {},
    });
    expect(cmd.bin).toBe("codex");
    expect(cmd.args.slice(0, 3)).toEqual(["exec", "-C", "/w"]);
    expect(cmd.args.at(-1)).toBe(stub);
  });

  it("builds gemini and omp print-mode calls", () => {
    expect(
      buildCommand("gemini", { stub, tier: "standard", cwd: "/w", unattended: false, env: {} }).args
    ).toEqual(["-p", stub]);
    const omp = buildCommand("omp", { stub, tier: "deep", cwd: "/w", unattended: false, env: {} });
    expect(omp.args).toEqual(["-p", "--model", "opus", stub]);
  });

  it("lets an env var override the model", () => {
    const cmd = buildCommand("codex", {
      stub,
      tier: "deep",
      cwd: "/w",
      unattended: false,
      env: { ROUTINE_MODEL_CODEX_DEEP: "gpt-x" },
    });
    expect(cmd.args).toContain("gpt-x");
  });
});

describe("acquireRoutineLock", () => {
  it("acquires, rejects overlapping live PID, reaps stale PID, and releases", () => {
    const dir = mkdtempSync(join(tmpdir(), "mbe-routine-lock-test-"));
    try {
      const first = acquireRoutineLock("mbe-doc-rot", dir);
      expect(first.acquired).toBe(true);
      expect(existsSync(first.lockPath)).toBe(true);

      // Overlapping call sees current live process.pid and declines.
      const second = acquireRoutineLock("mbe-doc-rot", dir);
      expect(second.acquired).toBe(false);
      expect(second.existingPid).toBe(process.pid);

      first.release();
      expect(existsSync(first.lockPath)).toBe(false);

      // Simulate stale lock from a dead PID (999999).
      writeFileSync(first.lockPath, "999999\n");
      const reclaimed = acquireRoutineLock("mbe-doc-rot", dir);
      expect(reclaimed.acquired).toBe(true);
      reclaimed.release();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("runRoutine", () => {
  it("prints dry-run plan JSON without creating a worktree", () => {
    const out = [];
    const code = runRoutine(
      ["mbe-doc-rot", "--agent", "agy", "--dry-run", "--unattended", "--cleanup", "--lock"],
      { writeOut: (s) => out.push(s) }
    );
    expect(code).toBe(0);
    const plan = JSON.parse(out.join(""));
    expect(plan).toMatchObject({ routine: "mbe-doc-rot", bin: "agy", cleanup: true, lock: true });
  });

  it("runs with lock + cleanup and skips cleanly on lock contention", () => {
    const lockDir = mkdtempSync(join(tmpdir(), "mbe-routine-run-test-"));
    try {
      const removed = [];
      const spawnFn = vi.fn(() => ({ status: 0 }));
      const code = runRoutine(["mbe-doc-rot", "--agent", "agy", "--cleanup", "--lock"], {
        lockDir,
        createWorktreeFn: () => "/tmp/fake-wt",
        removeWorktreeFn: (p) => removed.push(p),
        spawnFn,
        writeErr: () => {},
      });
      expect(code).toBe(0);
      expect(spawnFn).toHaveBeenCalledWith(
        "agy",
        expect.any(Array),
        expect.objectContaining({ cwd: "/tmp/fake-wt" })
      );
      expect(removed).toEqual(["/tmp/fake-wt"]);

      // Hold the lock and confirm second invocation skips cleanly with exit 0
      const held = acquireRoutineLock("mbe-doc-rot", lockDir);
      const errs = [];
      const skipped = runRoutine(["mbe-doc-rot", "--agent", "agy", "--lock"], {
        lockDir,
        createWorktreeFn: () => {
          throw new Error("should not create worktree while locked");
        },
        writeErr: (s) => errs.push(s),
      });
      held.release();
      expect(skipped).toBe(0);
      expect(errs.join("\n")).toContain("skipped — already running");
    } finally {
      rmSync(lockDir, { recursive: true, force: true });
    }
  });

  it("rejects retired routines", () => {
    expect(() => runRoutine(["mbe-prune", "--agent", "agy", "--dry-run"])).toThrow(/retired/);
  });
});
