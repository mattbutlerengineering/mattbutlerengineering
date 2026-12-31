import { describe, expect, it, vi } from "vitest";
import {
  LANES,
  SHARED_FILE_EMBARGO,
  ownerLanesForPath,
  renderLanePrompt,
  renderResumePrompt,
  resolveSelectedLanes,
} from "../commands/lanes-config.js";
import {
  extractBlockedPromptNotice,
  hasActiveTimerOrBackgroundTask,
  lanesResume,
  lanesStart,
  lanesStatus,
  lanesStop,
} from "../commands/lanes.js";
import type { ExecResult, LanesDeps } from "../commands/lanes.js";

function ok(stdout = ""): ExecResult {
  return { status: 0, stdout, stderr: "" };
}

function fail(stderr = "error", stdout = ""): ExecResult {
  return { status: 1, stdout, stderr };
}

function makeDeps(
  handler: (cmd: string, args: readonly string[], cwd?: string) => ExecResult,
  options?: { existingPaths?: Iterable<string> }
): {
  deps: LanesDeps;
  calls: Array<{ cmd: string; args: readonly string[]; cwd?: string }>;
  stdout: string[];
  stderr: string[];
  sleeps: number[];
} {
  const calls: Array<{ cmd: string; args: readonly string[]; cwd?: string }> = [];
  const stdout: string[] = [];
  const stderr: string[] = [];
  const sleeps: number[] = [];
  const existing = new Set(options?.existingPaths ?? []);

  return {
    calls,
    stdout,
    stderr,
    sleeps,
    deps: {
      exec: (cmd, args, opts) => {
        calls.push({ cmd, args, cwd: opts?.cwd });
        return handler(cmd, args, opts?.cwd);
      },
      existsSync: (path) => existing.has(path),
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      stdout: (text) => {
        stdout.push(text);
      },
      stderr: (text) => {
        stderr.push(text);
      },
      cwd: () => "/repo",
    },
  };
}

describe("lanes-config v2 Write Zones and prompt rendering", () => {
  it("defines 6 lanes with pairwise-disjoint Write Zones including scripts/__tests__", () => {
    expect(LANES).toHaveLength(6);

    const ownership: Array<[string, string[]]> = [
      ["apps/hospitality/src/App.tsx", ["lane-hospitality"]],
      ["packages/hospitality-sidenav/src/index.ts", ["lane-hospitality"]],
      ["apps/hospitality/e2e/booking.spec.ts", ["lane-testing"]],
      ["services/reservations/src/routes/bookings.ts", ["lane-services"]],
      ["services/users/src/index.ts", ["lane-services"]],
      ["services/agent/src/index.ts", ["lane-services"]],
      ["packages/availability/src/index.ts", ["lane-services"]],
      ["packages/cancellation-policy/src/index.ts", ["lane-services"]],
      ["services/reservations/Dockerfile", ["lane-infra"]],
      ["infrastructure/pulumi/index.ts", ["lane-infra"]],
      ["infrastructure/migrate/migrate.sh", ["lane-infra"]],
      ["packages/sentry/src/index.ts", ["lane-infra"]],
      ["packages/observability/src/index.ts", ["lane-infra"]],
      ["packages/rialto/src/Button.tsx", ["lane-design-apps"]],
      ["apps/marketing/src/App.tsx", ["lane-design-apps"]],
      ["apps/gen/src/App.tsx", ["lane-design-apps"]],
      ["apps/rialto-web/src/App.tsx", ["lane-design-apps"]],
      ["apps/marketing/e2e/seo.spec.ts", ["lane-testing"]],
      ["scripts/e2e-flaky-specs.mjs", ["lane-testing"]],
      ["scripts/coverage-ratchet-waivers.json", ["lane-testing"]],
      ["scripts/visual-regression-allowlist.json", ["lane-testing"]],
      ["scripts/__tests__/e2e-select-specs.test.mjs", ["lane-testing"]],
      ["scripts/__tests__/visual-diff-refs.test.mjs", ["lane-testing"]],
      ["scripts/__tests__/check-test-hygiene.test.mjs", ["lane-testing"]],
      ["scripts/__tests__/diagnose-do-deployment.test.mjs", ["lane-infra"]],
      ["scripts/__tests__/check-dockerfile-hygiene.test.mjs", ["lane-infra"]],
      ["scripts/__tests__/check-pulumi-stack-config.test.mjs", ["lane-infra"]],
      ["scripts/__tests__/nightly-compliance-workflow.test.mjs", ["lane-process"]],
      ["scripts/__tests__/audit-transient-error.test.mjs", ["lane-process"]],
      [".github/workflows/ci.yml", ["lane-process"]],
      ["tools/cli/src/commands/lanes.ts", ["lane-process"]],
      [".github/factory.json", []],
      ["docs/factory/README.md", []],
      ...SHARED_FILE_EMBARGO.map((entry): [string, string[]] => [
        entry.replace("/**", "/index.ts").replace("*", "build"),
        [],
      ]),
    ];

    for (const [filePath, expected] of ownership) {
      expect(ownerLanesForPath(filePath), filePath).toEqual(expected);
    }
  });

  it("renders prompts with zero unrendered placeholders and lane-specific v2 guardrails", () => {
    for (const lane of LANES) {
      const prompt = renderLanePrompt(lane, {
        repoRoot: "/repo",
        worktreePath: `/repo/overnight-worktrees/${lane.id}`,
      });
      const resume = renderResumePrompt(lane);
      expect(prompt).not.toMatch(/\{\{[^}]+\}\}|\$\{[^}]+\}|<REPO_ROOT>|<WORKTREE>|<LANE>/);
      expect(resume).not.toMatch(/\{\{[^}]+\}\}|\$\{[^}]+\}|<REPO_ROOT>|<WORKTREE>|<LANE>/);
      expect(prompt).toContain(`/repo/overnight-worktrees/${lane.id}`);
    }

    const byId = (id: string) => {
      const lane = LANES.find((l) => l.id === id);
      if (!lane) throw new Error(`Missing lane ${id}`);
      return renderLanePrompt(lane, {
        repoRoot: "/repo",
        worktreePath: `/repo/overnight-worktrees/${id}`,
      });
    };

    expect(byId("lane-design-apps")).toContain("active app call-site");
    expect(byId("lane-services")).toContain("packages/availability");
    expect(byId("lane-infra")).toContain("low-entropy");
    expect(byId("lane-infra")).toContain("Gitleaks");
    expect(byId("lane-testing")).toContain("scripts/e2e-flaky-specs.mjs");
    expect(byId("lane-testing")).toContain("scripts/coverage-ratchet-waivers.json");
    expect(byId("lane-testing")).toContain("scripts/visual-regression-allowlist.json");
    expect(byId("lane-process")).toContain("gh run list --workflow ci.yml");
  });

  it("resolves lane subsets by id or short name and rejects unknown lanes", () => {
    expect(resolveSelectedLanes("process,lane-testing").map((l) => l.id)).toEqual([
      "lane-testing",
      "lane-process",
    ]);
    expect(() => resolveSelectedLanes("bogus")).toThrow(/Unknown lane/);
  });
});

describe("lanes helpers", () => {
  it("detects active timers/background tasks and startup blocked prompts", () => {
    expect(hasActiveTimerOrBackgroundTask("Scheduled a 120s check.")).toBe(true);
    expect(hasActiveTimerOrBackgroundTask("Waiting for the 90s timer.")).toBe(true);
    expect(hasActiveTimerOrBackgroundTask("All done, zero eligible issues remain.")).toBe(false);
    expect(extractBlockedPromptNotice("Do you trust the files in this folder?")).toContain(
      "Do you trust"
    );
    expect(extractBlockedPromptNotice("Ready for input")).toBeNull();
  });
});

describe("lanesStart", () => {
  it("prints planned commands with zero side effects in --dry-run mode", async () => {
    const { deps, calls, stdout, sleeps } = makeDeps((cmd, args) => {
      if (cmd === "git" && args[0] === "rev-parse") return ok("/repo/.git\n");
      throw new Error(`Unexpected command in dry-run: ${cmd} ${args.join(" ")}`);
    });

    const summary = await lanesStart(
      { kind: "claude", lanes: "hospitality,process", staggerMs: 45_000, dryRun: true },
      deps
    );

    expect(summary).toEqual({
      dryRun: true,
      started: ["lane-hospitality", "lane-process"],
      skipped: [],
      blocked: [],
    });
    expect(calls.filter((c) => c.cmd !== "git" || c.args[0] !== "rev-parse")).toEqual([]);
    expect(sleeps).toEqual([]);
    const output = stdout.join("");
    expect(output).toContain("herdr workspace create");
    expect(output).toContain("herdr agent start lane-hospitality --kind claude");
    expect(output).toContain("herdr agent prompt lane-process");
  });

  it("skips duplicate agents already present in herdr agent list and prompts started lanes without --wait", async () => {
    let created = 0;
    const { deps, calls, sleeps } = makeDeps(
      (cmd, args) => {
        if (cmd === "git" && args[0] === "rev-parse") return ok("/repo/.git\n");
        if (cmd === "herdr" && args[0] === "workspace" && args[1] === "list") {
          return ok(JSON.stringify({ result: { workspaces: [] } }));
        }
        if (cmd === "herdr" && args[0] === "agent" && args[1] === "list") {
          return ok(
            JSON.stringify({
              result: {
                agents: [
                  {
                    name: "lane-process",
                    pane_id: "wC:p1",
                    workspace_id: "wC",
                    agent_status: "working",
                  },
                ],
              },
            })
          );
        }
        if (cmd === "herdr" && args[0] === "workspace" && args[1] === "create") {
          created += 1;
          return ok(JSON.stringify({ result: { root_pane: { pane_id: `w${created}:p1` } } }));
        }
        return ok("");
      },
      {
        existingPaths: ["/repo/overnight-worktrees/lane-hospitality"],
      }
    );

    const summary = await lanesStart(
      { kind: "agy", lanes: "hospitality,process", staggerMs: 5_000 },
      deps
    );

    expect(summary).toEqual({
      dryRun: false,
      started: ["lane-hospitality"],
      skipped: ["lane-process"],
      blocked: [],
    });
    expect(sleeps).toEqual([]);
    const prompts = calls.filter(
      (c) => c.cmd === "herdr" && c.args[0] === "agent" && c.args[1] === "prompt"
    );
    expect(prompts).toHaveLength(1);
    expect(prompts[0]?.args[2]).toBe("lane-hospitality");
    expect(prompts[0]?.args).not.toContain("--wait");
  });

  it("surfaces blocked startup prompts with exact screen text and never calls send-keys", async () => {
    const trustPrompt = "Do you trust this folder?\n> Yes, trust\n> No, exit";
    const { deps, calls, stderr } = makeDeps(
      (cmd, args) => {
        if (cmd === "git" && args[0] === "rev-parse") return ok("/repo/.git\n");
        if (cmd === "herdr" && args[0] === "workspace" && args[1] === "list") {
          return ok(JSON.stringify({ result: { workspaces: [] } }));
        }
        if (cmd === "herdr" && args[0] === "agent" && args[1] === "list") {
          return ok(JSON.stringify({ result: { agents: [] } }));
        }
        if (cmd === "herdr" && args[0] === "workspace" && args[1] === "create") {
          return ok(JSON.stringify({ result: { root_pane: { pane_id: "w9:p1" } } }));
        }
        if (cmd === "herdr" && args[0] === "agent" && args[1] === "start") {
          return fail("agent_not_ready");
        }
        if (cmd === "herdr" && args[0] === "agent" && args[1] === "read") {
          return ok(trustPrompt);
        }
        return ok("");
      },
      { existingPaths: ["/repo/overnight-worktrees/lane-infra"] }
    );

    const summary = await lanesStart({ lanes: "infra", staggerMs: 0 }, deps);
    expect(summary.started).toEqual([]);
    expect(summary.blocked).toEqual([{ id: "lane-infra", reason: trustPrompt }]);
    expect(stderr.join("")).toContain(trustPrompt);
    expect(calls.some((c) => c.args.includes("send-keys"))).toBe(false);
    expect(calls.some((c) => c.args[0] === "agent" && c.args[1] === "prompt")).toBe(false);
  });
});

describe("lanesStatus, lanesResume, and lanesStop", () => {
  it("distinguishes done (timer) from done (drained) and prints ready-for-human", async () => {
    const { deps, stdout } = makeDeps(
      (cmd, args) => {
        if (cmd === "git" && args[0] === "rev-parse" && args[1] === "--git-common-dir") {
          return ok("/repo/.git\n");
        }
        if (cmd === "git" && args[0] === "rev-parse" && args[1] === "--abbrev-ref") {
          return ok("lane/test-branch\n");
        }
        if (cmd === "git" && args[0] === "status") return ok("");
        if (cmd === "herdr" && args[0] === "agent" && args[1] === "list") {
          return ok(
            JSON.stringify({
              result: {
                agents: [
                  {
                    name: "lane-infra",
                    pane_id: "w9:p1",
                    workspace_id: "w9",
                    agent_status: "done",
                    cwd: "/repo/overnight-worktrees/lane-infra",
                  },
                  {
                    name: "lane-process",
                    pane_id: "wC:p1",
                    workspace_id: "wC",
                    agent_status: "done",
                    cwd: "/repo/overnight-worktrees/lane-process",
                  },
                ],
              },
            })
          );
        }
        if (cmd === "herdr" && args[0] === "agent" && args[1] === "read") {
          return args[2] === "lane-infra"
            ? ok("Scheduled a 120s check on PR #13300.")
            : ok("Zero eligible ready issues remain.");
        }
        if (cmd === "gh" && args[0] === "pr") return ok("[]");
        if (cmd === "gh" && args[0] === "issue") {
          return ok(JSON.stringify([{ number: 12999, title: "Rotate secret" }]));
        }
        return ok("");
      },
      {
        existingPaths: [
          "/repo/overnight-worktrees/lane-infra",
          "/repo/overnight-worktrees/lane-process",
        ],
      }
    );

    const rows = await lanesStatus({ lanes: "infra,process" }, deps);
    expect(rows.find((r) => r.agent === "lane-infra")?.state).toBe("done (timer)");
    expect(rows.find((r) => r.agent === "lane-process")?.state).toBe("done (drained)");
    expect(stdout.join("")).toContain("ready-for-human (1): #12999");
  });

  it("counts a lane's PRs when many newer PRs belong to no lane", async () => {
    // `gh pr list` answers only the newest --limit matches of --search, newest first.
    const merged = [
      ...Array.from({ length: 60 }, (_, i) => ({ number: 200 - i, headRefName: `fix/other-${i}` })),
      { number: 12, headRefName: "lane/infra-12-pin" },
      { number: 11, headRefName: "lane/infra-11-cache" },
    ];
    const { deps } = makeDeps((cmd, args) => {
      if (cmd === "git" && args.includes("--git-common-dir")) return ok("/repo/.git\n");
      if (cmd !== "gh" || args[0] !== "pr") return ok("[]");
      if (!args.includes("merged")) return ok("[]");
      const search = args.includes("--search") ? args[args.indexOf("--search") + 1] : undefined;
      const limit = Number(args[args.indexOf("--limit") + 1]);
      const matches = merged.filter(
        (pr) => search !== "head:lane/" || pr.headRefName.startsWith("lane/")
      );
      return ok(JSON.stringify(matches.slice(0, limit)));
    });

    const rows = await lanesStatus({ lanes: "infra" }, deps);
    expect(rows[0]?.mergedPrs).toBe(2);
  });

  it("resume skips working, active-timer, and dirty panes and only prompts clean drained lanes", async () => {
    const { deps, calls } = makeDeps(
      (cmd, args, cwd) => {
        if (cmd === "git" && args[0] === "rev-parse" && args[1] === "--git-common-dir") {
          return ok("/repo/.git\n");
        }
        if (cmd === "git" && args[0] === "rev-parse" && args[1] === "--abbrev-ref") {
          return ok("lane/branch\n");
        }
        if (cmd === "git" && args[0] === "status") {
          return cwd?.endsWith("lane-testing") ? ok(" M file.ts\n") : ok("");
        }
        if (cmd === "herdr" && args[0] === "agent" && args[1] === "list") {
          return ok(
            JSON.stringify({
              result: {
                agents: [
                  {
                    name: "lane-hospitality",
                    pane_id: "wE:p1",
                    workspace_id: "wE",
                    agent_status: "working",
                    cwd: "/repo/overnight-worktrees/lane-hospitality",
                  },
                  {
                    name: "lane-infra",
                    pane_id: "w9:p1",
                    workspace_id: "w9",
                    agent_status: "done",
                    cwd: "/repo/overnight-worktrees/lane-infra",
                  },
                  {
                    name: "lane-testing",
                    pane_id: "wA:p1",
                    workspace_id: "wA",
                    agent_status: "done",
                    cwd: "/repo/overnight-worktrees/lane-testing",
                  },
                  {
                    name: "lane-process",
                    pane_id: "wC:p1",
                    workspace_id: "wC",
                    agent_status: "done",
                    cwd: "/repo/overnight-worktrees/lane-process",
                  },
                ],
              },
            })
          );
        }
        if (cmd === "herdr" && args[0] === "agent" && args[1] === "read") {
          return args[2] === "lane-infra"
            ? ok("Waiting for the 90s timer.")
            : ok("Clean stop; zero eligible issues remain.");
        }
        return ok("");
      },
      {
        existingPaths: [
          "/repo/overnight-worktrees/lane-hospitality",
          "/repo/overnight-worktrees/lane-infra",
          "/repo/overnight-worktrees/lane-testing",
          "/repo/overnight-worktrees/lane-process",
        ],
      }
    );

    const summary = await lanesResume({ lanes: "hospitality,infra,testing,process" }, deps);
    expect(summary.resumed).toEqual(["lane-process"]);
    expect(summary.skipped).toEqual([
      { id: "lane-hospitality", reason: "state is working" },
      { id: "lane-testing", reason: "worktree is dirty" },
      { id: "lane-infra", reason: "active timer or background task" },
    ]);
    const prompts = calls.filter((c) => c.args[0] === "agent" && c.args[1] === "prompt");
    expect(prompts).toHaveLength(1);
    expect(prompts[0]?.args[2]).toBe("lane-process");
    expect(prompts[0]?.args).not.toContain("--wait");
  });

  it("stop closes panes by default and workspaces when --close-workspaces is set", async () => {
    const spy = vi.fn((cmd: string, args: readonly string[]) => {
      if (cmd === "herdr" && args[0] === "agent" && args[1] === "list") {
        return ok(
          JSON.stringify({
            result: {
              agents: [
                {
                  name: "lane-process",
                  pane_id: "wC:p1",
                  workspace_id: "wC",
                  agent_status: "done",
                },
              ],
            },
          })
        );
      }
      return ok("");
    });

    const first = makeDeps(spy);
    expect(await lanesStop({ lanes: "process" }, first.deps)).toEqual({
      stopped: ["lane-process"],
      skipped: [],
    });
    expect(first.calls[1]?.args).toEqual(["pane", "close", "wC:p1"]);

    const second = makeDeps(spy);
    expect(await lanesStop({ lanes: "process", closeWorkspaces: true }, second.deps)).toEqual({
      stopped: ["lane-process"],
      skipped: [],
    });
    expect(second.calls[1]?.args).toEqual(["workspace", "close", "wC"]);
  });
});
