import { resolve } from "node:path";
import { describe, it, expect } from "vitest";
import {
  parseExportArgs,
  modelLabelForTier,
  buildAutomationSpec,
  formatAutomationsMarkdown,
  loadExportableRoutines,
} from "../routines/export-antigravity.mjs";
import { buildStub } from "../routines/run.mjs";
import { selectRoutines } from "../routines/install-launchd.mjs";

const REPO_ROOT = resolve(import.meta.dirname, "../..");

describe("parseExportArgs", () => {
  it("uses sensible defaults when called with no args", () => {
    expect(parseExportArgs([])).toEqual({
      profile: "daily",
      format: "markdown",
      only: undefined,
      exclude: undefined,
      repoRoot: REPO_ROOT,
    });
  });

  it("parses --profile, --only, --exclude, --format, and --repo-root", () => {
    expect(
      parseExportArgs([
        "--profile",
        "all",
        "--only",
        "mbe-morning, mbe-evening",
        "--exclude",
        "mbe-doc-rot",
        "--format",
        "json",
        "--repo-root",
        "/tmp/x",
      ])
    ).toEqual({
      profile: "all",
      format: "json",
      only: ["mbe-morning", "mbe-evening"],
      exclude: ["mbe-doc-rot"],
      repoRoot: "/tmp/x",
    });
  });

  it("rejects unknown flags, invalid --profile, and invalid --format", () => {
    expect(() => parseExportArgs(["--bogus"])).toThrow(/unknown option/i);
    expect(() => parseExportArgs(["--profile", "hourly"])).toThrow(/profile/i);
    expect(() => parseExportArgs(["--format", "yaml"])).toThrow(/format/i);
  });
});

describe("modelLabelForTier", () => {
  it("maps standard and deep tiers to Gemini 4 Neon labels", () => {
    expect(modelLabelForTier("standard", {})).toBe("Gemini 4 Neon (Medium)");
    expect(modelLabelForTier("deep", {})).toBe("Gemini 4 Neon (High)");
  });

  it("respects ROUTINE_MODEL_AGY_* env overrides", () => {
    expect(
      modelLabelForTier("standard", {
        ROUTINE_MODEL_AGY_STANDARD: "Gemini 4 Carbon (Medium)",
      })
    ).toBe("Gemini 4 Carbon (Medium)");
    expect(
      modelLabelForTier("deep", {
        ROUTINE_MODEL_AGY_DEEP: "Gemini 4 Neon (Extra)",
      })
    ).toBe("Gemini 4 Neon (Extra)");
  });
});

describe("buildAutomationSpec", () => {
  it("maps opus to deep tier and builds matching stub and /automation prompt", () => {
    const spec = buildAutomationSpec(
      {
        name: "mbe-weekly-improve",
        cron: "CRON_TZ=America/Los_Angeles 0 7 * * 5",
        cadence: "Fri 7:00am PT",
        model: "opus",
      },
      {}
    );

    const expectedStub = buildStub("mbe-weekly-improve");
    expect(spec.name).toBe("mbe-weekly-improve");
    expect(spec.tier).toBe("deep");
    expect(spec.model).toBe("Gemini 4 Neon (High)");
    expect(spec.cron).toBe("CRON_TZ=America/Los_Angeles 0 7 * * 5");
    expect(spec.cadence).toBe("Fri 7:00am PT");
    expect(spec.stub).toBe(expectedStub);
    expect(spec.slashPrompt.startsWith("/automation ")).toBe(true);
    expect(spec.slashPrompt).toContain("mbe-weekly-improve");
    expect(spec.slashPrompt).toContain("CRON_TZ=America/Los_Angeles 0 7 * * 5");
    expect(spec.slashPrompt).toContain("Gemini 4 Neon (High)");
    expect(spec.slashPrompt).toContain(expectedStub);
  });

  it("maps sonnet to standard tier", () => {
    const spec = buildAutomationSpec(
      {
        name: "mbe-doc-rot",
        cron: "CRON_TZ=America/Los_Angeles 0 8 * * 5",
        cadence: "Fri 8:00am PT",
        model: "sonnet",
      },
      {}
    );

    expect(spec.tier).toBe("standard");
    expect(spec.model).toBe("Gemini 4 Neon (Medium)");
  });
});

describe("formatAutomationsMarkdown", () => {
  it("includes setup checklist, summary table, and fenced /automation blocks", () => {
    const spec = buildAutomationSpec(
      {
        name: "mbe-morning",
        cron: "CRON_TZ=America/Los_Angeles 3 9 * * *",
        cadence: "Daily 9:03am PT",
        model: "claude-sonnet-5-5",
      },
      {}
    );

    const md = formatAutomationsMarkdown([spec], { profile: "daily" });
    expect(md).toContain("antigravity.google");
    expect(md).toContain(".agents/environment.json");
    expect(md).toContain("Network secrets");
    expect(md).toContain("api.github.com");
    expect(md).toContain("| Routine | Cadence | Cron | Model |");
    expect(md).toContain("`mbe-morning`");
    expect(md).toContain("```text\n/automation ");
    expect(md).toContain(spec.stub);
  });
});

describe("loadExportableRoutines (repo integration)", () => {
  it("selects 16 daily/weekly/monthly routines and 20 active routines overall", () => {
    const all = loadExportableRoutines();
    const dailyNames = selectRoutines(all, { profile: "daily" }).map((r) => r.name);
    const allNames = selectRoutines(all, { profile: "all" }).map((r) => r.name);

    expect(dailyNames).toHaveLength(16);
    expect(dailyNames).not.toContain("mbe-prune");
    expect(dailyNames).not.toContain("mbe-feature-drain");
    expect(dailyNames).not.toContain("mbe-hourly-fix");
    expect(dailyNames).not.toContain("mbe-dev-speed");

    expect(allNames).toHaveLength(20);
    expect(allNames).not.toContain("mbe-prune");
    expect(allNames).toContain("mbe-feature-drain");
    expect(allNames).toContain("mbe-hourly-fix");
    expect(allNames).toContain("mbe-dev-speed");
    expect(dailyNames).not.toContain("mbe-bug-hunt");
    expect(allNames).toContain("mbe-bug-hunt");
  });
});
