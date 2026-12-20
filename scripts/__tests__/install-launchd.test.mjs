import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, vi } from "vitest";
import {
  parseCronToCalendarIntervals,
  buildLaunchdPlist,
  selectRoutines,
  parseInstallerArgs,
  runInstaller,
} from "../routines/install-launchd.mjs";

describe("parseCronToCalendarIntervals", () => {
  it("parses daily PT cron with CRON_TZ prefix", () => {
    expect(parseCronToCalendarIntervals("CRON_TZ=America/Los_Angeles 11 17 * * *")).toEqual([
      { Hour: 17, Minute: 11 },
    ]);
  });

  it("parses weekly cron (weekday)", () => {
    expect(parseCronToCalendarIntervals("CRON_TZ=America/Los_Angeles 0 7 * * 5")).toEqual([
      { Weekday: 5, Hour: 7, Minute: 0 },
    ]);
  });

  it("parses monthly cron (day of month)", () => {
    expect(parseCronToCalendarIntervals("CRON_TZ=America/Los_Angeles 0 9 15 * *")).toEqual([
      { Day: 15, Hour: 9, Minute: 0 },
    ]);
  });

  it("parses hourly cron", () => {
    expect(parseCronToCalendarIntervals("3 * * * *")).toEqual([{ Minute: 3 }]);
  });

  it("expands step-hour cron (*/3) into 8 calendar intervals", () => {
    expect(parseCronToCalendarIntervals("57 */3 * * *")).toEqual([
      { Hour: 0, Minute: 57 },
      { Hour: 3, Minute: 57 },
      { Hour: 6, Minute: 57 },
      { Hour: 9, Minute: 57 },
      { Hour: 12, Minute: 57 },
      { Hour: 15, Minute: 57 },
      { Hour: 18, Minute: 57 },
      { Hour: 21, Minute: 57 },
    ]);
  });

  it("rejects malformed cron expressions", () => {
    expect(() => parseCronToCalendarIntervals("bad cron")).toThrow(/cron/i);
  });
});

describe("selectRoutines", () => {
  const sample = [
    { name: "mbe-morning", cron: "CRON_TZ=America/Los_Angeles 3 9 * * *", status: "active" },
    { name: "mbe-feature-drain", cron: "3 * * * *", status: "active" },
    { name: "mbe-dev-speed", cron: "57 */3 * * *", status: "active" },
    { name: "mbe-prune", cron: "14 * * * *", status: "retired" },
  ];

  it("always skips retired routines", () => {
    const names = selectRoutines(sample, { profile: "all" }).map((r) => r.name);
    expect(names).not.toContain("mbe-prune");
    expect(names).toEqual(["mbe-morning", "mbe-feature-drain", "mbe-dev-speed"]);
  });

  it("filters out hourly and multi-times-daily routines under profile daily", () => {
    const names = selectRoutines(sample, { profile: "daily" }).map((r) => r.name);
    expect(names).toEqual(["mbe-morning"]);
  });

  it("applies --only and --exclude filters", () => {
    expect(
      selectRoutines(sample, { profile: "all", only: ["mbe-feature-drain"] }).map((r) => r.name)
    ).toEqual(["mbe-feature-drain"]);
    expect(
      selectRoutines(sample, {
        profile: "all",
        exclude: ["mbe-dev-speed", "mbe-feature-drain"],
      }).map((r) => r.name)
    ).toEqual(["mbe-morning"]);
  });
});

describe("buildLaunchdPlist", () => {
  it("renders valid launchd plist XML with agy flags, PATH, and log paths", () => {
    const xml = buildLaunchdPlist({
      name: "mbe-morning",
      cron: "CRON_TZ=America/Los_Angeles 3 9 * * *",
      agent: "agy",
      nodeBin: "/opt/homebrew/bin/node",
      repoRoot: "/Users/mbutler/github/mattbutlerengineering",
      homeDir: "/Users/mbutler",
      pathEnv: "/Users/mbutler/.local/bin:/opt/homebrew/bin:/usr/bin:/bin",
    });

    expect(xml).toContain("<string>com.mbe.routine.mbe-morning</string>");
    expect(xml).toContain("<string>/opt/homebrew/bin/node</string>");
    expect(xml).toContain(
      "<string>/Users/mbutler/github/mattbutlerengineering/scripts/routines/run.mjs</string>"
    );
    expect(xml).toContain("<string>mbe-morning</string>");
    expect(xml).toContain("<string>--agent</string>");
    expect(xml).toContain("<string>agy</string>");
    expect(xml).toContain("<string>--unattended</string>");
    expect(xml).toContain("<string>--cleanup</string>");
    expect(xml).toContain("<string>--lock</string>");
    expect(xml).toContain("<key>Hour</key><integer>9</integer>");
    expect(xml).toContain("<key>Minute</key><integer>3</integer>");
    expect(xml).toContain(
      "<string>/Users/mbutler/Library/Logs/mbe-routines/mbe-morning.log</string>"
    );
    expect(xml).toContain("<key>ROUTINE_WORKTREE_DIR</key>");
  });
});

describe("parseInstallerArgs", () => {
  it("defaults to agent agy and profile daily", () => {
    expect(parseInstallerArgs([])).toMatchObject({
      agent: "agy",
      profile: "daily",
      dryRun: false,
      uninstall: false,
    });
  });

  it("parses flags cleanly", () => {
    expect(
      parseInstallerArgs([
        "--agent",
        "agy",
        "--profile",
        "all",
        "--only",
        "mbe-morning,mbe-evening",
        "--dry-run",
      ])
    ).toMatchObject({
      agent: "agy",
      profile: "all",
      only: ["mbe-morning", "mbe-evening"],
      dryRun: true,
    });
  });

  it("rejects unknown agent, profile, and options", () => {
    expect(() => parseInstallerArgs(["--agent", "unknown"])).toThrow(/unknown agent/);
    expect(() => parseInstallerArgs(["--profile", "hourly"])).toThrow(/unknown profile/);
    expect(() => parseInstallerArgs(["--bogus"])).toThrow(/unknown option/);
  });
});

describe("runInstaller", () => {
  it("supports dry-run, install, and uninstall against an isolated home dir", () => {
    const fakeHome = mkdtempSync(join(tmpdir(), "mbe-launchd-test-"));
    const launchctlCalls = [];
    const execLaunchctl = vi.fn((args) => {
      launchctlCalls.push(args);
      if (args[0] === "bootout") throw new Error("not loaded");
    });
    const out = [];
    const write = (s) => out.push(s);

    try {
      // Dry-run writes nothing
      expect(
        runInstaller(["--agent", "agy", "--profile", "daily", "--dry-run"], {
          homeDir: fakeHome,
          uid: 501,
          execLaunchctl,
          write,
        })
      ).toBe(0);
      expect(out.join("")).toContain("[dry-run] com.mbe.routine.mbe-morning");
      expect(existsSync(join(fakeHome, "Library", "LaunchAgents"))).toBe(false);

      // Install a subset (including a multi-interval cron like mbe-dev-speed)
      out.length = 0;
      expect(
        runInstaller(["--agent", "agy", "--only", "mbe-morning,mbe-dev-speed"], {
          homeDir: fakeHome,
          uid: 501,
          execLaunchctl,
          write,
        })
      ).toBe(0);
      const agentsDir = join(fakeHome, "Library", "LaunchAgents");
      expect(readdirSync(agentsDir).sort()).toEqual([
        "com.mbe.routine.mbe-dev-speed.plist",
        "com.mbe.routine.mbe-morning.plist",
      ]);
      expect(launchctlCalls.some((c) => c[0] === "bootstrap")).toBe(true);

      // Dry-run uninstall reports files without deleting
      out.length = 0;
      expect(
        runInstaller(["--uninstall", "--dry-run"], {
          homeDir: fakeHome,
          uid: 501,
          execLaunchctl,
          write,
        })
      ).toBe(0);
      expect(out.join("")).toContain("[dry-run] would uninstall");
      expect(readdirSync(agentsDir)).toHaveLength(2);

      // Real uninstall removes plists
      out.length = 0;
      expect(
        runInstaller(["--uninstall"], {
          homeDir: fakeHome,
          uid: 501,
          execLaunchctl,
          write,
        })
      ).toBe(0);
      expect(readdirSync(agentsDir)).toEqual([]);
      expect(out.join("")).toContain("uninstalled com.mbe.routine.mbe-morning");
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });
});
