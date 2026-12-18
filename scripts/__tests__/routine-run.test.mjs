import { describe, it, expect } from "vitest";
import {
  AGENTS,
  buildCommand,
  buildStub,
  parseFrontmatter,
  parseArgs,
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

  it("reads --agent, --dry-run and --unattended", () => {
    expect(
      parseArgs(["mbe-doc-rot", "--agent", "codex", "--dry-run", "--unattended"])
    ).toMatchObject({ agent: "codex", dryRun: true, unattended: true });
  });

  it("rejects an unknown agent and a missing name", () => {
    expect(() => parseArgs(["x", "--agent", "bard"])).toThrow(/agent/);
    expect(() => parseArgs([])).toThrow(/name/);
  });
});

describe("buildCommand", () => {
  const stub = buildStub("mbe-doc-rot");

  it("supports exactly claude, codex, gemini and omp", () => {
    expect([...AGENTS].sort()).toEqual(["claude", "codex", "gemini", "omp"]);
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
