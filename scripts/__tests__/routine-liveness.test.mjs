import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { COORDINATION_LABELS } from "@mbe/gh-client";
import {
  classifyRoutineLiveness,
  matchesSignature,
  buildRoutineFindingTitle,
  extractRoutineNameFromIssueTitle,
  extractRoutineFindingStatusFromTitle,
  findPriorRoutineFindingCandidate,
  buildRoutineFindingBody,
  buildRoutineFindingCreateArgs,
  buildRoutineRecoveryComment,
  decideIssueTransition,
  runRoutineLivenessCheck,
  isObservationBlackout,
  fetchObservedArtifactsViaGhClient,
  warnHeartbeatLogNearLimit,
  buildHeartbeatLogTitle,
  HEARTBEAT_LOG_WARN_AT,
  parseHeartbeatLine,
  buildFleetLateTitle,
  GH_CLIENT_TIMEOUT_MS,
} from "../routine-liveness.mjs";
import {
  ROUTINE_MANIFEST,
  parseRoutineCatalog,
  HEARTBEAT_ISSUE_NUMBER,
  PREVIOUS_HEARTBEAT_ISSUE_NUMBER,
} from "../routine-manifest.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..", "..");

const PR_TITLE_SIGNATURE = {
  type: "pr-title",
  pattern: String.raw`weekly improve \d{4}-\d{2}-\d{2}`,
  searchTerm: "weekly improve",
};

const ISSUE_LABEL_SIGNATURE = { type: "issue-label", label: "audit" };

describe("matchesSignature", () => {
  it("matches a pr-title signature against a PR artifact's title", () => {
    const artifact = { type: "pr", title: "fix(routines): weekly improve 2026-09-19 — foo" };
    expect(matchesSignature(artifact, PR_TITLE_SIGNATURE)).toBe(true);
  });

  it("does not match a pr-title signature against an unrelated title", () => {
    const artifact = { type: "pr", title: "fix(routines): give it a detectable PR signature" };
    expect(matchesSignature(artifact, PR_TITLE_SIGNATURE)).toBe(false);
  });

  it("does not match a pr-title signature against a non-pr artifact", () => {
    const artifact = { type: "issue", title: "weekly improve 2026-09-19" };
    expect(matchesSignature(artifact, PR_TITLE_SIGNATURE)).toBe(false);
  });

  it("matches an issue-label signature against an issue artifact carrying the label", () => {
    const artifact = { type: "issue", labels: ["ready", "audit"] };
    expect(matchesSignature(artifact, ISSUE_LABEL_SIGNATURE)).toBe(true);
  });

  it("does not match an issue-label signature when the label is absent", () => {
    const artifact = { type: "issue", labels: ["ready"] };
    expect(matchesSignature(artifact, ISSUE_LABEL_SIGNATURE)).toBe(false);
  });
});

describe("classifyRoutineLiveness", () => {
  const now = "2026-09-20T00:00:00Z";

  it("reports unverifiable when no signature is declared — fails closed, never silently passes", () => {
    expect(
      classifyRoutineLiveness({ signature: undefined, periodDays: 7, observedArtifacts: [], now })
    ).toEqual({ status: "unverifiable", matched: null });
  });

  it("reports paused when the manifest declares the routine intentionally paused — even with no signature or artifacts", () => {
    const paused = { since: "2026-09-25", reason: "auto-merge raced the local merge train" };
    expect(
      classifyRoutineLiveness({
        signature: undefined,
        periodDays: 1,
        observedArtifacts: [],
        now,
        paused,
      })
    ).toEqual({ status: "paused", matched: null, reason: paused.reason });
    expect(
      classifyRoutineLiveness({
        signature: PR_TITLE_SIGNATURE,
        periodDays: 1,
        observedArtifacts: [],
        now,
        paused,
      }).status
    ).toBe("paused");
  });

  describe("paused routine expiry (#14296)", () => {
    // `now` is "2026-09-20T00:00:00Z" (the describe block's fixed `now`).
    it("stays paused when `since` is less than 3 days old, even with a signature and no artifact", () => {
      const paused = { since: "2026-09-18", reason: "investigating" };
      const result = classifyRoutineLiveness({
        signature: PR_TITLE_SIGNATURE,
        periodDays: 7,
        observedArtifacts: [],
        now,
        paused,
      });
      expect(result).toEqual({ status: "paused", matched: null, reason: paused.reason });
    });

    it("reports alive when `since` is more than 3 days old and an artifact landed after `since`", () => {
      const paused = { since: "2026-09-10", reason: "investigating" };
      const observedArtifacts = [
        {
          type: "pr",
          title: "fix(routines): weekly improve 2026-09-15 — foo",
          observedAt: "2026-09-15T00:00:00Z", // after `since`, before `now`
        },
      ];
      const result = classifyRoutineLiveness({
        signature: PR_TITLE_SIGNATURE,
        periodDays: 7,
        observedArtifacts,
        now,
        paused,
      });
      expect(result.status).toBe("alive");
      expect(result.matched.title).toContain("weekly improve 2026-09-15");
    });

    it("reports dark when `since` is more than 7 days old with no artifact produced since then", () => {
      const paused = { since: "2026-09-01", reason: "investigating" };
      const result = classifyRoutineLiveness({
        signature: PR_TITLE_SIGNATURE,
        periodDays: 7,
        observedArtifacts: [],
        now,
        paused,
      });
      expect(result.status).toBe("dark");
    });

    it("ignores an artifact that predates `since` — that is the OLD run the pause started after", () => {
      const paused = { since: "2026-09-10", reason: "investigating" };
      const observedArtifacts = [
        {
          type: "pr",
          title: "fix(routines): weekly improve 2026-09-05 — foo",
          observedAt: "2026-09-05T00:00:00Z", // before `since`
        },
      ];
      const result = classifyRoutineLiveness({
        signature: PR_TITLE_SIGNATURE,
        periodDays: 7,
        observedArtifacts,
        now,
        paused,
      });
      expect(result.status).toBe("dark");
    });

    it("stays paused with no signature declared, however old `since` is (unverifiable+paused, #6440)", () => {
      const paused = { since: "2026-09-01", reason: "investigating" };
      const result = classifyRoutineLiveness({
        signature: undefined,
        periodDays: 1,
        observedArtifacts: [],
        now,
        paused,
      });
      expect(result).toEqual({ status: "paused", matched: null, reason: paused.reason });
    });
  });

  it("reports alive when a matching artifact was observed within the period", () => {
    const observedArtifacts = [
      {
        type: "pr",
        title: "fix(routines): weekly improve 2026-09-19 — foo",
        observedAt: "2026-09-19T00:00:00Z",
      },
    ];
    const result = classifyRoutineLiveness({
      signature: PR_TITLE_SIGNATURE,
      periodDays: 7,
      observedArtifacts,
      now,
    });
    expect(result.status).toBe("alive");
    expect(result.matched.title).toContain("weekly improve 2026-09-19");
  });

  it("reports late when the most recent match is older than the period but within 2x", () => {
    const observedArtifacts = [
      {
        type: "pr",
        title: "fix(routines): weekly improve 2026-09-10 — foo",
        observedAt: "2026-09-10T00:00:00Z", // 10 days before `now` — 1x < age <= 2x periods (7d)
      },
    ];
    const result = classifyRoutineLiveness({
      signature: PR_TITLE_SIGNATURE,
      periodDays: 1,
      observedArtifacts,
      now,
    });
    expect(result.status).toBe("dark");
  });

  describe("weekly missed fire (#11149)", () => {
    const at = (ageHours) => new Date(new Date(now).getTime() - ageHours * 3600000).toISOString();
    const run = (periodDays, ageHours) =>
      classifyRoutineLiveness({
        signature: PR_TITLE_SIGNATURE,
        periodDays,
        observedArtifacts: [
          { type: "pr", title: "fix: weekly improve 2026-09-01", observedAt: at(ageHours) },
        ],
        now,
      });

    it("a periodDays: 7 routine 9 days old is dark (the 2026-12-04 case)", () => {
      expect(run(7, 9 * 24).status).toBe("dark");
    });
    it("a weekly routine 7 d 40 min old is only late (inside the jitter tolerance)", () => {
      expect(run(7, 7 * 24 + 40 / 60).status).toBe("late");
    });
    it("a daily routine 30 h old stays late and files nothing", () => {
      expect(run(1, 30).status).toBe("late");
    });
    it("a weekly dark finding body says the fire was missed, not 2x period", () => {
      const r = run(7, 9 * 24);
      expect(r.reason).toMatch(/missed/i);
    });
  });

  it("reports dark when no matching artifact exists at all", () => {
    const result = classifyRoutineLiveness({
      signature: PR_TITLE_SIGNATURE,
      periodDays: 7,
      observedArtifacts: [],
      now,
    });
    expect(result).toEqual({ status: "dark", matched: null });
  });

  it("reports dark when the most recent match is older than 2x the period", () => {
    const observedArtifacts = [
      {
        type: "pr",
        title: "fix(routines): weekly improve 2026-08-01 — foo",
        observedAt: "2026-08-01T00:00:00Z",
      },
    ];
    const result = classifyRoutineLiveness({
      signature: PR_TITLE_SIGNATURE,
      periodDays: 7,
      observedArtifacts,
      now,
    });
    expect(result.status).toBe("dark");
  });

  it("does not match #5373 itself — the fix PR describing the convention, not a genuine run", () => {
    // Real title of the PR that introduced the title convention (#5344/#5373).
    // A self-referential mention of "weekly improve" inside a routine's own
    // meta-fix PR must never count as that routine's artifact.
    const observedArtifacts = [
      {
        type: "pr",
        title: "fix(routines): give mbe-weekly-improve a detectable PR signature (#5373)",
        observedAt: "2026-09-15T00:41:00Z",
      },
    ];
    const result = classifyRoutineLiveness({
      signature: PR_TITLE_SIGNATURE,
      periodDays: 7,
      observedArtifacts,
      now,
    });
    expect(result.status).toBe("dark");
  });

  it("ignores observed artifacts from the future (negative age)", () => {
    const observedArtifacts = [
      {
        type: "pr",
        title: "fix(routines): weekly improve 2026-09-25 — foo",
        observedAt: "2026-09-25T00:00:00Z",
      },
    ];
    const result = classifyRoutineLiveness({
      signature: PR_TITLE_SIGNATURE,
      periodDays: 7,
      observedArtifacts,
      now,
    });
    expect(result.status).toBe("dark");
  });

  it("throws on an invalid `now`", () => {
    expect(() =>
      classifyRoutineLiveness({
        signature: PR_TITLE_SIGNATURE,
        periodDays: 7,
        observedArtifacts: [],
        now: "not-a-date",
      })
    ).toThrow();
  });
});

describe("buildRoutineFindingTitle / extractRoutineNameFromIssueTitle", () => {
  it("round-trips a dark finding's routine name through its title", () => {
    const title = buildRoutineFindingTitle("mbe-weekly-improve", "dark");
    expect(extractRoutineNameFromIssueTitle({ title })).toBe("mbe-weekly-improve");
  });

  it("round-trips an unverifiable finding's routine name through its title", () => {
    const title = buildRoutineFindingTitle("mbe-daily-issue", "unverifiable");
    expect(extractRoutineNameFromIssueTitle({ title })).toBe("mbe-daily-issue");
  });

  it("round-trips a blocked finding's status through its title (#8067)", () => {
    const title = buildRoutineFindingTitle("mbe-daily-issue", "blocked");
    expect(title).not.toContain("is dark");
    expect(extractRoutineFindingStatusFromTitle({ title })).toBe("blocked");
    expect(extractRoutineNameFromIssueTitle({ title })).toBe("mbe-daily-issue");
  });

  it("returns null for a title that isn't a routine-liveness finding", () => {
    expect(extractRoutineNameFromIssueTitle({ title: "ci-fix: something unrelated" })).toBe(null);
  });
});

describe("findPriorRoutineFindingCandidate", () => {
  it("finds the candidate issue for a matching routine name", () => {
    const candidates = [
      { number: 10, title: buildRoutineFindingTitle("mbe-daily-issue", "unverifiable") },
      { number: 11, title: buildRoutineFindingTitle("mbe-weekly-improve", "dark") },
    ];
    expect(findPriorRoutineFindingCandidate(candidates, "mbe-weekly-improve")).toEqual(
      candidates[1]
    );
  });

  it("returns null when no candidate matches", () => {
    expect(findPriorRoutineFindingCandidate([], "mbe-weekly-improve")).toBe(null);
  });
});

describe("finding dedupe and cooldown (#9072)", () => {
  const dark = (n, closedAt) => ({
    number: n,
    title: buildRoutineFindingTitle("mbe-daily-issue", "dark"),
    closedAt,
  });

  it("prefers an open issue over closed ones for the same routine", () => {
    const candidates = [
      dark(5, "2026-11-09T10:00:00Z"),
      dark(6, "0001-01-01T00:00:00Z"),
      dark(7, "2026-11-10T10:00:00Z"),
    ];
    expect(findPriorRoutineFindingCandidate(candidates, "mbe-daily-issue").number).toBe(6);
  });

  it("picks the most recently closed issue when none is open", () => {
    const candidates = [dark(5, "2026-11-09T10:00:00Z"), dark(7, "2026-11-12T10:00:00Z")];
    expect(findPriorRoutineFindingCandidate(candidates, "mbe-daily-issue").number).toBe(7);
  });

  it("skips re-filing inside the cooldown after a NOT_PLANNED close", () => {
    expect(
      decideIssueTransition({
        status: "dark",
        now: "2026-11-18T08:10:00Z",
        existingIssue: {
          number: 7,
          state: "closed",
          closedAt: "2026-11-12T10:00:00Z",
          stateReason: "NOT_PLANNED",
        },
      })
    ).toEqual({ action: "cooldown", issueNumber: 7 });
  });

  it("files a fresh issue when a routine goes dark again after a completed close", () => {
    // A recovery close (this script's own, --reason completed) or a human fix is
    // not a verdict that the routine's darkness is noise: a recurrence is new.
    expect(
      decideIssueTransition({
        status: "dark",
        now: "2026-11-18T08:10:00Z",
        existingIssue: {
          number: 7,
          state: "closed",
          closedAt: "2026-11-15T10:00:00Z",
          stateReason: "COMPLETED",
        },
      })
    ).toEqual({ action: "create" });
  });

  it("files a fresh issue when the close reason is unknown", () => {
    expect(
      decideIssueTransition({
        status: "dark",
        now: "2026-11-18T08:10:00Z",
        existingIssue: { number: 7, state: "closed", closedAt: "2026-11-15T10:00:00Z" },
      })
    ).toEqual({ action: "create" });
  });

  it("files again once the cooldown has elapsed", () => {
    expect(
      decideIssueTransition({
        status: "dark",
        now: "2026-11-30T08:10:00Z",
        existingIssue: { number: 7, state: "closed", closedAt: "2026-11-12T10:00:00Z" },
      })
    ).toEqual({ action: "create" });
  });
});

describe("buildRoutineFindingBody / buildRoutineFindingCreateArgs", () => {
  it("includes the routine name, trigger id, and action-required guidance", () => {
    const body = buildRoutineFindingBody({
      name: "mbe-weekly-improve",
      triggerId: "trig_01G12wULcCweXSb2jmVkChPW",
      status: "dark",
      periodDays: 7,
      reason: undefined,
      matched: null,
    });
    expect(body).toContain("mbe-weekly-improve");
    expect(body).toContain("trig_01G12wULcCweXSb2jmVkChPW");
    expect(body).toContain("Action Required");
  });

  it("formats a heartbeat-type matched artifact's state/note instead of the empty-array literal from a missing title/labels (#8059)", () => {
    const body = buildRoutineFindingBody({
      name: "mbe-daily-issue",
      triggerId: "trig_01Df3XFeJnGYeH33NeqE1Mp3",
      status: "dark",
      periodDays: 1,
      reason: undefined,
      matched: {
        type: "heartbeat",
        state: "error",
        note: "PR #8057 green/reviewed (9/10) for #7963 but CCR merge-permission classifier denied squash-merge (known #6125) — awaiting human merge",
        observedAt: "2026-11-01T14:55:06Z",
      },
    });
    expect(body).not.toContain("**Most recent matching artifact:** []");
    expect(body).toContain("error");
    expect(body).toContain("awaiting human merge");
  });

  it("a blocked finding is labelled ready-for-human, never ready (#8067)", () => {
    const args = buildRoutineFindingCreateArgs("title", "body", "blocked");
    expect(args).toContain("ready-for-human");
    expect(args).not.toContain(COORDINATION_LABELS.READY);
  });

  it("builds create args carrying the auto-health (not ci-fix) and ready labels (#9072)", () => {
    const args = buildRoutineFindingCreateArgs("title", "body");
    expect(args).toEqual([
      "--title",
      "title",
      "--body",
      "body",
      "--label",
      "auto-health",
      "--label",
      COORDINATION_LABELS.READY,
    ]);
  });
});

describe("parseRoutineCatalog", () => {
  it("extracts name and trigger id from a well-formed catalog table", () => {
    const markdown = [
      "| Routine | Trigger ID | Prompt file | Cadence (PT) | Cron (UTC) | Model | Output | Purpose |",
      "| --- | --- | --- | --- | --- | --- | --- | --- |",
      "| `mbe-weekly-improve` | `trig_01G12wULcCweXSb2jmVkChPW` | — | Fri | — | opus | 1 PR | — |",
      "| `mbe-deep-audit` | — (disabled; runs in GH Actions) | — | Mon | — | — | issues | — |",
      "",
      "## Next section",
    ].join("\n");

    expect(parseRoutineCatalog(markdown)).toEqual([
      { name: "mbe-weekly-improve", triggerId: "trig_01G12wULcCweXSb2jmVkChPW" },
      { name: "mbe-deep-audit", triggerId: null },
    ]);
  });

  it("returns an empty array when no catalog table header is present", () => {
    expect(parseRoutineCatalog("# just some prose\n\nno table here")).toEqual([]);
  });
});

describe("ROUTINE_MANIFEST coverage of docs/scheduled-tasks.md's catalog", () => {
  const markdown = readFileSync(resolve(ROOT, "docs", "scheduled-tasks.md"), "utf-8");
  const catalogRows = parseRoutineCatalog(markdown);

  it("parses a non-empty catalog from the real docs file", () => {
    expect(catalogRows.length).toBeGreaterThan(0);
  });

  it("has a manifest entry for every catalogued routine", () => {
    // One direction only. A name that arrives from scripts/routines/<name>.json
    // is not required to appear in this table.
    const manifestNames = new Set(ROUTINE_MANIFEST.map((entry) => entry.name));
    const missing = catalogRows
      .filter((row) => !manifestNames.has(row.name))
      .map((row) => row.name);
    expect(missing).toEqual([]);
  });

  it("declares either a signature, outOfScope, or unverifiable marker for every manifest entry — never silently unclassified", () => {
    const uncovered = ROUTINE_MANIFEST.filter(
      (entry) => !entry.signature && !entry.outOfScope && !entry.unverifiable && !entry.paused
    ).map((entry) => entry.name);
    expect(uncovered).toEqual([]);
  });

  it("gives every outOfScope/unverifiable entry a human-readable reason", () => {
    const missingReason = ROUTINE_MANIFEST.filter(
      (entry) =>
        (entry.outOfScope && !entry.outOfScopeReason) ||
        (entry.unverifiable && !entry.unverifiableReason)
    ).map((entry) => entry.name);
    expect(missingReason).toEqual([]);
  });
});

// #5612: mbe-monthly-meta-audit had no declared liveness signature at all —
// the same gap #5344/#5373 closed for mbe-weekly-improve (mbe-daily-issue,
// #5605, graduated on 2026-09-25). Confirmed live 2026-10-01 by PR #5950,
// titled "chore(meta): monthly meta-audit 2026-10-01 — guard unreachable mbe
// CLI commands" (#5748) — its manifest entry now carries the real signature,
// same graduation this file already pins for mbe-daily-issue below.
// #10177: mbe-dev-speed fires every 3 hours (hourly in #10162, Mon-Fri in #10044), so a day
// without a heartbeat means it is dark.
describe("mbe-dev-speed liveness (#10044)", () => {
  it("is a heartbeat routine with a one-day period", () => {
    const entry = ROUTINE_MANIFEST.find((candidate) => candidate.name === "mbe-dev-speed");
    expect(entry.signature).toEqual({ type: "heartbeat" });
    expect(entry.periodDays).toBe(1);
  });

  it("prompt posts the heartbeat line the sensor parses", () => {
    const prompt = readFileSync(resolve(ROOT, "docs", "routines", "mbe-dev-speed.md"), "utf-8");
    expect(prompt).toContain("heartbeat: mbe-dev-speed <YYYY-MM-DD> <ok|noop|error> [note]");
  });
});

// #10151: mbe-hourly-fix fires every hour, so a daily period is the
// tightest window the sensor supports and still flags a dark day.
describe("mbe-hourly-fix liveness (#10151)", () => {
  it("is a daily-period heartbeat routine", () => {
    const entry = ROUTINE_MANIFEST.find((candidate) => candidate.name === "mbe-hourly-fix");
    expect(entry.signature).toEqual({ type: "heartbeat" });
    expect(entry.periodDays).toBe(1);
  });

  it("prompt posts the heartbeat line the sensor parses", () => {
    const prompt = readFileSync(resolve(ROOT, "docs", "routines", "mbe-hourly-fix.md"), "utf-8");
    expect(prompt).toContain("heartbeat: mbe-hourly-fix <YYYY-MM-DD> <ok|noop|error> [note]");
  });
});

describe("PR-title signatures confirmed against a live routine run", () => {
  it("mbe-monthly-meta-audit matches the title its live trigger emits", () => {
    const entry = ROUTINE_MANIFEST.find((candidate) => candidate.name === "mbe-monthly-meta-audit");
    expect(entry.unverifiable).toBeUndefined();
    expect(entry.signature).toMatchObject({ type: "pr-title", searchTerm: "monthly meta-audit" });
    const pattern = new RegExp(entry.signature.pattern);
    expect(
      pattern.test(
        "chore(meta): monthly meta-audit 2026-10-01 — guard unreachable mbe CLI commands"
      )
    ).toBe(true);
    expect(pattern.test("fix(reservations): an ordinary implement-queue PR (#5950)")).toBe(false);
  });

  it("mbe-monthly-meta-audit's prompt still documents that title convention", () => {
    const prompt = readFileSync(
      resolve(ROOT, "docs", "routines", "mbe-monthly-meta-audit.md"),
      "utf-8"
    );
    expect(prompt).toContain("chore(meta): monthly meta-audit <YYYY-MM-DD>");
  });
});

// #12865: mbe-evening switched from a conditional `pr-title` signature (which
// read dark whenever optimize-implement-queue had no main-located diff to open
// a PR for) to an unconditional `#6211` heartbeat, and dropped its redundant
// Step 1 `implement-queue` batch (queue drain belongs to `mbe-feature-drain`).
describe("mbe-evening liveness signature (#12865)", () => {
  const entry = ROUTINE_MANIFEST.find((candidate) => candidate.name === "mbe-evening");

  it("is a daily-period heartbeat routine with activatedAt grace", () => {
    expect(entry.signature).toEqual({ type: "heartbeat" });
    expect(entry.periodDays).toBe(1);
    expect(entry.activatedAt).toBe("2026-12-19");
    expect(entry.unverifiable).toBeFalsy();
    expect(entry.outOfScope).toBeFalsy();
  });

  it("docs/routines/mbe-evening.md posts the heartbeat line and delegates queue drain to mbe-feature-drain", () => {
    const prompt = readFileSync(resolve(ROOT, "docs", "routines", "mbe-evening.md"), "utf-8");
    expect(prompt).toContain("heartbeat: mbe-evening <YYYY-MM-DD> <ok|noop|error> [note]");
    expect(prompt).toContain("mbe-feature-drain");
    expect(prompt).not.toContain("/tmp/skills-plugin/skills/implement-queue/SKILL.md");
  });
});

// The known-good fixture (#5552 acceptance criterion 3): running the checker
// against the 2026-09-13 -> 2026-09-20 window, as documented in the
// docs/process-retro.md 2026-09-20 entry's liveness table, must report
// mbe-weekly-improve dark and every other routine with a declared signature
// alive. mbe-night and mbe-midday were retired on 2026-11-15 (paused since
// 2026-09-25, superseded by mbe-feature-drain), so they are no longer in the
// manifest.
describe("paused routines (#6440, #6443)", () => {
  const paused = { since: "2026-09-25", reason: "test pause" };
  const entry = {
    name: "mbe-x",
    triggerId: "trig_x",
    periodDays: 1,
    unverifiable: true,
    unverifiableReason: "r",
    paused,
  };

  it("never observes, files, or closes anything for a paused routine", () => {
    const calls = [];
    const results = runRoutineLivenessCheck({
      manifest: [entry],
      fetchObservedArtifacts: () => calls.push("observe"),
      now: "2026-10-12T00:00:00Z",
      searchCiFixIssues: () => calls.push("search") && [],
      getIssueState: () => "open",
      createIssue: () => calls.push("create"),
      closeIssue: () => calls.push("close"),
    });
    expect(results).toEqual([{ routine: "mbe-x", status: "paused" }]);
    expect(calls).toEqual([]);
  });

  it("no longer lists the retired mbe-night, mbe-midday and mbe-prune routines", () => {
    for (const name of ["mbe-night", "mbe-midday", "mbe-prune"]) {
      expect(ROUTINE_MANIFEST.find((r) => r.name === name)).toBeUndefined();
    }
  });

  // #14296: a paused routine WITH a declared signature is re-observed once
  // `since` is old enough, so a pause that is actually hiding an outage
  // surfaces as `dark` instead of staying silently `paused` forever.
  it("observes and files a paused routine whose `since` is past the 7-day expiry with no artifact", () => {
    const calls = [];
    const expiredEntry = {
      name: "mbe-y",
      triggerId: "trig_y",
      periodDays: 1,
      signature: PR_TITLE_SIGNATURE,
      paused: { since: "2026-09-25", reason: "test pause" },
    };
    const results = runRoutineLivenessCheck({
      manifest: [expiredEntry],
      fetchObservedArtifacts: () => calls.push("observe") && [],
      now: "2026-10-12T00:00:00Z", // 17 days after `since`
      searchCiFixIssues: () => calls.push("search") && [],
      getIssueState: () => "missing",
      createIssue: () => {
        calls.push("create");
        return 999;
      },
      closeIssue: () => calls.push("close"),
    });
    expect(results).toEqual([
      { routine: "mbe-y", status: "dark", action: "create", issueNumber: 999 },
    ]);
    expect(calls).toEqual(["observe", "search", "create"]);
  });

  // #14296 review: the scenario this fix exists for is MULTIPLE routines
  // paused and genuinely dark at once (16 of them, 2026-12-20..25). Two or
  // more re-observed paused entries all reporting zero candidate artifacts
  // must not themselves read as `isObservationBlackout` (">=2 signature-
  // bearing entries all observed zero" — an artifact-query-failure signal,
  // #5606) and get swept into `unobserved`: that would silently reproduce
  // the exact fleet-wide outage #14296 was filed over.
  it("still reports dark for each of several simultaneously-expired-paused routines, not a blanket unobserved", () => {
    const calls = [];
    const paused = { since: "2026-09-25", reason: "test pause" };
    const manifest = ["mbe-y1", "mbe-y2"].map((name) => ({
      name,
      triggerId: `trig_${name}`,
      periodDays: 1,
      signature: PR_TITLE_SIGNATURE,
      paused,
    }));
    const results = runRoutineLivenessCheck({
      manifest,
      fetchObservedArtifacts: () => calls.push("observe") && [],
      now: "2026-10-12T00:00:00Z", // 17 days after `since`
      searchCiFixIssues: () => calls.push("search") && [],
      getIssueState: () => "missing",
      createIssue: () => calls.push("create"),
      closeIssue: () => calls.push("close"),
    });
    expect(results.map((r) => r.status)).toEqual(["dark", "dark"]);
    expect(calls.filter((c) => c === "observe")).toHaveLength(2);
  });

  // Same interaction, but one entry is an ordinary (never-paused) routine
  // that happens to observe zero in the same pass as one expired-paused
  // entry — the mix must not trip the blackout heuristic either.
  it("still reports dark for an expired-paused routine alongside an ordinary zero-observation routine", () => {
    const results = runRoutineLivenessCheck({
      manifest: [
        {
          name: "mbe-y",
          triggerId: "trig_y",
          periodDays: 1,
          signature: PR_TITLE_SIGNATURE,
          paused: { since: "2026-09-25", reason: "test pause" },
        },
        {
          name: "mbe-ordinary",
          triggerId: "trig_ordinary",
          periodDays: 7,
          signature: PR_TITLE_SIGNATURE,
        },
      ],
      fetchObservedArtifacts: () => [],
      now: "2026-10-12T00:00:00Z",
      searchCiFixIssues: () => [],
      getIssueState: () => "missing",
      createIssue: () => 1,
      closeIssue: () => {},
    });
    expect(results.map((r) => r.status)).toEqual(["dark", "dark"]);
  });
});

describe("known-good fixture: 2026-09-13 -> 2026-09-20 window", () => {
  // End of day, not midnight — several routines' artifacts land well after
  // 00:00 UTC on 09-20 itself (e.g. mbe-learning-loop at 18:10 UTC), which
  // would otherwise read as a future/negative-age artifact relative to a
  // midnight-of-09-20 "now" and be discarded.
  const now = "2026-09-20T23:59:59Z";

  // One representative observed artifact per verifiable routine, matching
  // the real conventions documented in docs/routines/*.md — every routine
  // EXCEPT mbe-weekly-improve, whose window is deliberately empty. Daily
  // routines (periodDays: 1) are dated on 09-20 itself, at roughly their
  // real UTC cron time (docs/scheduled-tasks.md's "Cron (UTC)" column) so
  // each is well within 24h of `now` — a `periodDays: 1` check is only ever
  // meaningful relative to a same-day "did today's run happen yet" moment,
  // not a whole retro week.
  const observedArtifactsByRoutine = {
    "mbe-evening": [
      { type: "heartbeat", state: "ok", observedAt: "2026-09-20T00:30:00Z" }, // cron 11 0 * * *
    ],
    "mbe-auditor": [
      { type: "heartbeat", state: "noop", observedAt: "2026-09-20T09:45:00Z" }, // cron 37 9 * * *
    ],
    "mbe-daily-issue": [
      { type: "heartbeat", state: "ok", observedAt: "2026-09-20T15:40:00Z" }, // cron 21 14 * * *
    ],
    "mbe-morning": [
      { type: "heartbeat", state: "ok", observedAt: "2026-09-20T16:03:00Z" }, // cron 3 16 * * *
    ],
    "mbe-learning-loop": [
      {
        type: "pr",
        title: "chore(metrics): learning-loop 2026-09-20",
        observedAt: "2026-09-20T18:10:00Z", // cron 0 18 * * *
      },
    ],
    "mbe-weekly-improve": [],
    "mbe-doc-rot": [{ type: "heartbeat", state: "ok", observedAt: "2026-09-18T15:00:00Z" }],
    "mbe-weekly-retro": [
      {
        type: "pr",
        title: "docs: weekly process retro 2026-09-14",
        observedAt: "2026-09-14T00:13:00Z",
      },
    ],
    "mbe-monthly-meta-audit": [
      {
        type: "pr",
        title: "chore(meta): monthly meta-audit 2026-09-01 — prune dangling CLAUDE.md paths",
        observedAt: "2026-09-01T14:20:00Z", // cron 0 14 1 * *
      },
    ],
  };

  // createIssue is a working stub, not a throw, so any finding the check
  // files cannot abort the fixture.
  let nextIssueNumber = 1000;
  const results = runRoutineLivenessCheck({
    manifest: ROUTINE_MANIFEST,
    fetchObservedArtifacts: (entry) => observedArtifactsByRoutine[entry.name] ?? [],
    now,
    createIssue: () => nextIssueNumber++,
  });

  const byRoutine = Object.fromEntries(results.map((r) => [r.routine, r.status]));

  it("reports mbe-weekly-improve as dark", () => {
    expect(byRoutine["mbe-weekly-improve"]).toBe("dark");
  });

  it("reports every other routine with a declared signature as alive", () => {
    for (const name of Object.keys(observedArtifactsByRoutine)) {
      if (name === "mbe-weekly-improve") continue;
      expect(byRoutine[name]).toBe("alive");
    }
  });

  it("reports mbe-morning alive from its heartbeat (#6157)", () => {
    expect(byRoutine["mbe-morning"]).toBe("alive");
  });

  // Named separately from the loop above: these are the routines #5605 and
  // #5612 were filed against, and each graduation must keep surfacing by
  // name rather than being silently folded into the generic loop above.
  it("reports mbe-monthly-meta-audit as alive now that its live signature is confirmed (#5748)", () => {
    expect(byRoutine["mbe-monthly-meta-audit"]).toBe("alive");
  });

  it("reports mbe-daily-issue as alive now that its live signature is confirmed (#5748)", () => {
    expect(byRoutine["mbe-daily-issue"]).toBe("alive");
  });

  it("excludes outOfScope entries (mbe-deep-audit, drift-fix) from the results entirely", () => {
    expect(byRoutine["mbe-deep-audit"]).toBeUndefined();
    expect(byRoutine["drift-fix"]).toBeUndefined();
  });
});

describe("runRoutineLivenessCheck — issue filing (dedup)", () => {
  const now = "2026-09-20T00:00:00Z";
  const darkManifest = [
    {
      name: "mbe-weekly-improve",
      triggerId: "trig_01G12wULcCweXSb2jmVkChPW",
      periodDays: 7,
      signature: PR_TITLE_SIGNATURE,
    },
  ];

  it("creates a new issue when no prior finding exists", () => {
    const created = [];
    const results = runRoutineLivenessCheck({
      manifest: darkManifest,
      fetchObservedArtifacts: () => [],
      now,
      searchCiFixIssues: () => [],
      createIssue: (title, body) => {
        created.push({ title, body });
        return 101;
      },
    });
    expect(created).toHaveLength(1);
    expect(results[0]).toMatchObject({
      routine: "mbe-weekly-improve",
      status: "dark",
      action: "create",
      issueNumber: 101,
    });
  });

  it("skips filing a duplicate when an open finding issue already exists for the routine", () => {
    const priorTitle = buildRoutineFindingTitle("mbe-weekly-improve", "dark");
    const created = [];
    const results = runRoutineLivenessCheck({
      manifest: darkManifest,
      fetchObservedArtifacts: () => [],
      now,
      searchCiFixIssues: () => [{ number: 42, title: priorTitle }],
      getIssueState: () => "open",
      createIssue: (title, body) => {
        created.push({ title, body });
        return 999;
      },
    });
    expect(created).toHaveLength(0);
    expect(results[0]).toMatchObject({
      routine: "mbe-weekly-improve",
      status: "dark",
      action: "skip",
      issueNumber: 42,
    });
  });

  it("files nothing when the prior issue's state lookup errors (#6374)", () => {
    const priorTitle = buildRoutineFindingTitle("mbe-weekly-improve", "dark");
    const created = [];
    const results = runRoutineLivenessCheck({
      manifest: darkManifest,
      fetchObservedArtifacts: () => [],
      now,
      searchCiFixIssues: () => [{ number: 42, title: priorTitle }],
      getIssueState: () => "error",
      createIssue: (title, body) => {
        created.push({ title, body });
        return 999;
      },
    });
    expect(created).toHaveLength(0);
    expect(results[0]).toMatchObject({ action: "state-error" });
  });

  it("creates a fresh issue rather than reopening a closed prior finding (#5817 — each incident gets its own record)", () => {
    const priorTitle = buildRoutineFindingTitle("mbe-weekly-improve", "dark");
    const created = [];
    const results = runRoutineLivenessCheck({
      manifest: darkManifest,
      fetchObservedArtifacts: () => [],
      now,
      searchCiFixIssues: () => [{ number: 42, title: priorTitle }],
      getIssueState: () => "closed",
      createIssue: (title, body) => {
        created.push({ title, body });
        return 999;
      },
    });
    expect(created).toHaveLength(1);
    expect(results[0]).toMatchObject({
      routine: "mbe-weekly-improve",
      status: "dark",
      action: "create",
      issueNumber: 999,
    });
  });

  it("does not file anything for an alive routine", () => {
    const created = [];
    const results = runRoutineLivenessCheck({
      manifest: darkManifest,
      fetchObservedArtifacts: () => [
        {
          type: "pr",
          title: "fix(routines): weekly improve 2026-09-19 — foo",
          observedAt: "2026-09-19T00:00:00Z",
        },
      ],
      now,
      createIssue: (title, body) => {
        created.push({ title, body });
        return 1;
      },
    });
    expect(created).toHaveLength(0);
    expect(results[0]).toMatchObject({ routine: "mbe-weekly-improve", status: "alive" });
  });
});

/**
 * This producer files every day, so its dedupe is load-bearing in a way a
 * once-a-week producer's is not. Failing open on a broken search — "proceed as
 * no-match, file it anyway" — turns one outage into one duplicate per routine
 * per day, and the finding it protects is already on the issue the search could
 * not see.
 */
describe("dedupe search failure", () => {
  const DARK_MANIFEST = [
    {
      name: "mbe-test-routine",
      triggerId: "trig_test",
      periodDays: 1,
      signature: { type: "pr-title", pattern: String.raw`nothing matches this`, searchTerm: "x" },
    },
  ];

  it("files nothing when the search throws, rather than duplicating", () => {
    const created = [];
    const logs = [];
    const results = runRoutineLivenessCheck({
      manifest: DARK_MANIFEST,
      fetchObservedArtifacts: () => [],
      now: "2026-09-20T12:00:00Z",
      searchCiFixIssues: () => {
        throw new Error("gh: rate limited");
      },
      createIssue: (title) => {
        created.push(title);
        return 1;
      },
      log: (msg) => logs.push(msg),
    });

    expect(created).toEqual([]);
    expect(results).toEqual([
      { routine: "mbe-test-routine", status: "dark", action: "search-failed" },
    ]);
    expect(logs.join("\n")).toMatch(/not filing/i);
  });

  it("still files when the search succeeds and finds no prior issue", () => {
    const created = [];
    runRoutineLivenessCheck({
      manifest: DARK_MANIFEST,
      fetchObservedArtifacts: () => [],
      now: "2026-09-20T12:00:00Z",
      searchCiFixIssues: () => [],
      createIssue: (title) => {
        created.push(title);
        return 1;
      },
    });
    expect(created).toHaveLength(1);
  });
});

describe("isObservationBlackout", () => {
  const signed = (n) => ({ hasSignature: true, observedCount: n });
  const unsigned = { hasSignature: false, observedCount: 0 };

  it("is true when every signature-bearing routine observed nothing", () => {
    expect(isObservationBlackout([signed(0), signed(0), unsigned])).toBe(true);
  });

  it("is false when any signature-bearing routine observed something", () => {
    // One routine genuinely dark among healthy ones must still be filed.
    expect(isObservationBlackout([signed(0), signed(12), signed(0)])).toBe(false);
  });

  it("is false for a lone signature-bearing routine — one observer cannot tell", () => {
    // With a single observer, "the query is broken" and "this routine has
    // genuinely never produced a match" are indistinguishable. Suppressing it
    // would swallow the finding this checker exists to make.
    expect(isObservationBlackout([signed(0)])).toBe(false);
    expect(isObservationBlackout([signed(0), unsigned])).toBe(false);
  });

  it("is false when there is nothing signature-bearing to judge", () => {
    // A manifest of only unverifiable/out-of-scope entries is not a blackout —
    // those are filed on their own merits and must not be suppressed.
    expect(isObservationBlackout([unsigned, unsigned])).toBe(false);
    expect(isObservationBlackout([])).toBe(false);
  });

  it("ignores unsigned entries when deciding", () => {
    expect(isObservationBlackout([signed(3), unsigned])).toBe(false);
  });
});

describe("runRoutineLivenessCheck — observation blackout (#5606)", () => {
  const manifest = [
    { name: "alpha", triggerId: "t1", periodDays: 1, signature: PR_TITLE_SIGNATURE },
    { name: "beta", triggerId: "t2", periodDays: 1, signature: PR_TITLE_SIGNATURE },
  ];

  it("files nothing when every signature-bearing routine observed zero artifacts", () => {
    const created = [];
    const results = runRoutineLivenessCheck({
      manifest,
      fetchObservedArtifacts: () => [],
      now: "2026-09-21T15:04:00Z",
      createIssue: (args) => {
        created.push(args);
        return "https://github.com/o/r/issues/1";
      },
    });

    expect(created).toEqual([]);
    expect(results.map((r) => r.status)).toEqual(["unobserved", "unobserved"]);
  });

  it("still files a genuinely dark routine when a sibling observed artifacts", () => {
    // The guard must only suppress a RUN-WIDE blackout, never a real finding.
    const created = [];
    runRoutineLivenessCheck({
      manifest,
      fetchObservedArtifacts: (entry) =>
        entry.name === "alpha"
          ? [
              {
                type: "pr",
                title: "chore(metrics): weekly improve 2026-09-21",
                observedAt: "2026-09-21T14:00:00Z",
              },
            ]
          : [],
      now: "2026-09-21T15:04:00Z",
      createIssue: (args) => {
        created.push(args);
        return "https://github.com/o/r/issues/1";
      },
    });

    expect(created).toHaveLength(1);
    expect(JSON.stringify(created[0])).toContain("beta");
    expect(JSON.stringify(created[0])).not.toContain("alpha");
  });

  it("logs an observed-artifact count per signature-bearing routine", () => {
    // The diagnostic gap that made #5606 a reconstruction instead of a lookup:
    // the run log recorded verdicts but never what was seen.
    const lines = [];
    runRoutineLivenessCheck({
      manifest,
      fetchObservedArtifacts: () => [],
      now: "2026-09-21T15:04:00Z",
      createIssue: () => "https://github.com/o/r/issues/1",
      log: (line) => lines.push(line),
    });

    expect(lines.some((l) => /observed 0 candidate artifact\(s\) for alpha/.test(l))).toBe(true);
    expect(lines.some((l) => /observed 0 candidate artifact\(s\) for beta/.test(l))).toBe(true);
  });
});

// #5748: the live mbe-daily-issue trigger was confirmed on 2026-09-25 by PR
// #5763, titled "docs(routines): fix nonexistent /schedule skill references
// (mbe-daily-issue #5759)" — its manifest entry carried a `pr-title` signature
// from that point on. #7043: that signature could not see a healthy no-op day
// (step 1 explicitly allows "open nothing, comment nothing, end the run" when
// the `ready` queue is empty), so a string of empty-queue days read as `dark`
// indistinguishably from the routine not running at all — the exact "known
// limitation" this manifest's own header comment flagged as unresolved for
// mbe-daily-issue/mbe-night/mbe-midday. Switched to the same heartbeat
// convention already proven for mbe-auditor/mbe-morning (#6190/#6157); the
// merged-PR title suffix (step 5) is untouched and still required, it just
// isn't the liveness signal anymore.
describe("PR-title signatures confirmed against a live routine run", () => {
  it("mbe-daily-issue is now a heartbeat signature, replacing the pr-title that couldn't see empty-queue no-op days (#7043)", () => {
    const entry = ROUTINE_MANIFEST.find((candidate) => candidate.name === "mbe-daily-issue");
    expect(entry.unverifiable).toBeFalsy();
    expect(entry.signature).toEqual({ type: "heartbeat" });
    expect(entry.activatedAt).toBe("2026-10-19");
  });

  it("mbe-daily-issue's prompt still documents the PR title suffix", () => {
    const prompt = readFileSync(resolve(ROOT, "docs", "routines", "mbe-daily-issue.md"), "utf-8");
    expect(prompt).toContain("(mbe-daily-issue #<ISSUE>)");
  });
});

describe("classifyRoutineLiveness — activatedAt grace (ui-quality-loop)", () => {
  const now = "2026-10-02T08:10:00Z";
  const DAILY = {
    type: "pr-title",
    pattern: String.raw`chore\(x\): ledger \d{4}-\d{2}-\d{2}`,
    searchTerm: "x",
  };
  const ago = (days) => new Date(Date.parse(now) - days * 24 * 60 * 60 * 1000).toISOString();

  it("is pending when activated 1 day ago with periodDays 1 and no artifact matched", () => {
    const result = classifyRoutineLiveness({
      signature: DAILY,
      periodDays: 1,
      observedArtifacts: [],
      now,
      activatedAt: ago(1),
    });
    expect(result.status).toBe("pending");
    expect(result.matched).toBeNull();
    expect(result.reason).toContain(ago(1));
  });

  it("is dark once activatedAt is 3 days old with periodDays 1", () => {
    const result = classifyRoutineLiveness({
      signature: DAILY,
      periodDays: 1,
      observedArtifacts: [],
      now,
      activatedAt: ago(3),
    });
    expect(result).toEqual({ status: "dark", matched: null });
  });

  it("is alive on a matching artifact within the window, activatedAt regardless", () => {
    const artifact = { type: "pr", title: "chore(x): ledger 2026-10-02", observedAt: ago(0.1) };
    const result = classifyRoutineLiveness({
      signature: DAILY,
      periodDays: 1,
      observedArtifacts: [artifact],
      now,
      activatedAt: ago(1),
    });
    expect(result).toEqual({ status: "alive", matched: artifact });
  });

  it("without activatedAt the no-artifact case is dark, exactly as before", () => {
    expect(
      classifyRoutineLiveness({ signature: DAILY, periodDays: 1, observedArtifacts: [], now })
    ).toEqual({ status: "dark", matched: null });
  });

  it("an unparseable activatedAt grants no grace", () => {
    const result = classifyRoutineLiveness({
      signature: DAILY,
      periodDays: 1,
      observedArtifacts: [],
      now,
      activatedAt: "not-a-date",
    });
    expect(result.status).toBe("dark");
  });

  it("runRoutineLivenessCheck files no issue for a pending routine and logs why", () => {
    const created = [];
    const logs = [];
    const results = runRoutineLivenessCheck({
      manifest: [
        {
          name: "mbe-ui-quality",
          triggerId: "trig_x",
          periodDays: 1,
          signature: DAILY,
          activatedAt: ago(1),
        },
      ],
      fetchObservedArtifacts: () => [],
      now,
      createIssue: (title) => {
        created.push(title);
        return 1;
      },
      log: (m) => logs.push(m),
    });
    expect(created).toEqual([]);
    expect(results).toEqual([{ routine: "mbe-ui-quality", status: "pending" }]);
    expect(logs.join("\n")).toMatch(/mbe-ui-quality.*pending/);
  });
});

// #5817: a routine that recovers (dark -> alive) should close its own
// tracking issue instead of leaving a stale red sitting in the ci-fix queue
// forever.
describe("extractRoutineFindingStatusFromTitle — pins the exact title format (#5817)", () => {
  it("round-trips a dark finding's status through its title", () => {
    const title = buildRoutineFindingTitle("mbe-evening", "dark");
    expect(title).toBe("ci-fix: routine mbe-evening is dark — no expected artifact observed");
    expect(extractRoutineFindingStatusFromTitle({ title })).toBe("dark");
  });

  it("round-trips an unverifiable finding's status through its title", () => {
    const title = buildRoutineFindingTitle("mbe-night", "unverifiable");
    expect(title).toBe(
      "ci-fix: routine mbe-night has no declared liveness signature (unverifiable)"
    );
    expect(extractRoutineFindingStatusFromTitle({ title })).toBe("unverifiable");
  });

  it("returns null for a title that isn't a routine-liveness finding", () => {
    expect(extractRoutineFindingStatusFromTitle({ title: "ci-fix: something unrelated" })).toBe(
      null
    );
  });
});

describe("decideIssueTransition", () => {
  it("dark, no existing issue -> create", () => {
    expect(decideIssueTransition({ status: "dark", existingIssue: null })).toEqual({
      action: "create",
    });
  });

  it("dark, existing issue open -> skip", () => {
    expect(
      decideIssueTransition({
        status: "dark",
        existingIssue: { number: 42, state: "open", filedStatus: "dark" },
      })
    ).toEqual({ action: "skip", issueNumber: 42 });
  });

  it("dark, existing issue closed -> create (never reopen, new incident)", () => {
    expect(
      decideIssueTransition({
        status: "dark",
        existingIssue: { number: 42, state: "closed", filedStatus: "dark" },
      })
    ).toEqual({ action: "create" });
  });

  it("unverifiable, existing issue open -> skip (byte-identical to dark)", () => {
    expect(
      decideIssueTransition({
        status: "unverifiable",
        existingIssue: { number: 7, state: "open", filedStatus: "unverifiable" },
      })
    ).toEqual({ action: "skip", issueNumber: 7 });
  });

  it("alive, open dark tracking issue exists -> close", () => {
    expect(
      decideIssueTransition({
        status: "alive",
        existingIssue: { number: 42, state: "open", filedStatus: "dark" },
      })
    ).toEqual({ action: "close", issueNumber: 42 });
  });

  it("alive, no existing issue -> no-op", () => {
    expect(decideIssueTransition({ status: "alive", existingIssue: null })).toEqual({
      action: "no-op",
    });
  });

  it("alive, existing issue already closed -> no-op (nothing to close)", () => {
    expect(
      decideIssueTransition({
        status: "alive",
        existingIssue: { number: 42, state: "closed", filedStatus: "dark" },
      })
    ).toEqual({ action: "no-op" });
  });

  it("alive, open UNVERIFIABLE tracking issue exists -> no-op (never auto-closed by a signature flip alone — that's #5748's job)", () => {
    expect(
      decideIssueTransition({
        status: "alive",
        existingIssue: { number: 7, state: "open", filedStatus: "unverifiable" },
      })
    ).toEqual({ action: "no-op" });
  });

  it("late, open dark tracking issue exists -> no-op (only genuine dark -> alive recoveries close automatically)", () => {
    expect(
      decideIssueTransition({
        status: "late",
        existingIssue: { number: 42, state: "open", filedStatus: "dark" },
      })
    ).toEqual({ action: "no-op" });
  });
});

describe("buildRoutineRecoveryComment", () => {
  it("names the run id and the observed artifact that proves liveness", () => {
    const comment = buildRoutineRecoveryComment({
      name: "mbe-evening",
      runId: "36323989915",
      matched: {
        title: "chore(metrics): optimize-implement-queue 2026-09-27",
        observedAt: "2026-09-27T00:30:00Z",
      },
    });
    expect(comment).toContain("mbe-evening");
    expect(comment).toContain("36323989915");
    expect(comment).toContain("chore(metrics): optimize-implement-queue 2026-09-27");
    expect(comment).toContain("2026-09-27T00:30:00Z");
  });

  it("still produces a usable comment with no runId (e.g. run locally, not in Actions)", () => {
    const comment = buildRoutineRecoveryComment({
      name: "mbe-evening",
      runId: undefined,
      matched: null,
    });
    expect(comment).toContain("mbe-evening");
  });

  // #8059: same fallback bug as buildRoutineFindingBody — a heartbeat
  // artifact has no title/labels, so the old `title ?? labels` fallback
  // rendered the empty-array literal `[]` instead of the heartbeat's state.
  it("describes a heartbeat-type matched artifact by state, not an empty-array literal", () => {
    const comment = buildRoutineRecoveryComment({
      name: "mbe-daily-issue",
      runId: "36323989915",
      matched: { type: "heartbeat", state: "ok", observedAt: "2026-11-02T14:00:00Z" },
    });
    expect(comment).not.toContain("Observed artifact: [] ");
    expect(comment).toContain("ok");
  });
});

describe("runRoutineLivenessCheck — closing a recovered routine's tracking issue (#5817)", () => {
  const now = "2026-09-27T13:54:00Z";
  const aliveManifest = [
    {
      name: "mbe-evening",
      triggerId: "trig_01PHwfbFQcFveYajVPaTrbZk",
      periodDays: 1,
      signature: {
        type: "pr-title",
        pattern: String.raw`optimize-implement-queue`,
        searchTerm: "optimize-implement-queue",
      },
    },
  ];
  const observedArtifacts = [
    {
      type: "pr",
      title: "chore(metrics): optimize-implement-queue 2026-09-27",
      observedAt: "2026-09-27T00:30:00Z",
    },
  ];
  const darkPriorTitle = buildRoutineFindingTitle("mbe-evening", "dark");

  it("closes the open dark tracking issue with state_reason completed and an evidencing comment, when the routine is now alive", () => {
    const closed = [];
    const results = runRoutineLivenessCheck({
      manifest: aliveManifest,
      fetchObservedArtifacts: () => observedArtifacts,
      now,
      searchCiFixIssues: () => [{ number: 5603, title: darkPriorTitle }],
      getIssueState: () => "open",
      createIssue: () => {
        throw new Error("should not create when the routine is alive");
      },
      closeIssue: (issueNumber, comment) => closed.push({ issueNumber, comment }),
      runId: "36323989915",
      log: () => {},
    });

    expect(closed).toHaveLength(1);
    expect(closed[0].issueNumber).toBe(5603);
    expect(closed[0].comment).toContain("mbe-evening");
    expect(closed[0].comment).toContain("36323989915");
    expect(results[0]).toMatchObject({
      routine: "mbe-evening",
      status: "alive",
      action: "close",
      issueNumber: 5603,
    });
  });

  it("does nothing when the routine is alive and no tracking issue exists", () => {
    const closed = [];
    const results = runRoutineLivenessCheck({
      manifest: aliveManifest,
      fetchObservedArtifacts: () => observedArtifacts,
      now,
      searchCiFixIssues: () => [],
      closeIssue: (issueNumber) => closed.push(issueNumber),
    });

    expect(closed).toEqual([]);
    expect(results[0]).toMatchObject({ routine: "mbe-evening", status: "alive" });
    expect(results[0].action).toBeUndefined();
  });

  it("does not close an UNVERIFIABLE tracking issue just because the routine now reports alive (#5748 is that work's job)", () => {
    const unverifiablePriorTitle = buildRoutineFindingTitle("mbe-evening", "unverifiable");
    const closed = [];
    const results = runRoutineLivenessCheck({
      manifest: aliveManifest,
      fetchObservedArtifacts: () => observedArtifacts,
      now,
      searchCiFixIssues: () => [{ number: 5604, title: unverifiablePriorTitle }],
      getIssueState: () => "open",
      closeIssue: (issueNumber) => closed.push(issueNumber),
    });

    expect(closed).toEqual([]);
    expect(results[0]).toMatchObject({ routine: "mbe-evening", status: "alive" });
    expect(results[0].action).toBeUndefined();
  });

  it("does not fail the run when the search for a closeable issue throws — alive routines just skip silently, only dark/unverifiable ones report search-failed", () => {
    const results = runRoutineLivenessCheck({
      manifest: aliveManifest,
      fetchObservedArtifacts: () => observedArtifacts,
      now,
      searchCiFixIssues: () => {
        throw new Error("gh: rate limited");
      },
      closeIssue: () => {
        throw new Error("should not attempt to close when the search failed");
      },
    });

    expect(results[0]).toMatchObject({ routine: "mbe-evening", status: "alive" });
    expect(results[0].action).toBeUndefined();
  });
});

// Architect re-entry 5 (ui-quality-loop, Review C1): the ledger PR stays open
// across fires, so `createdAt` dates only its first day. An opted-in
// signature dates it by its newest commit whose headline matches the pattern.
describe('observe: "latest-matching-commit" (ui-quality-loop re-entry 5)', () => {
  const now = "2026-10-05T08:10:00Z";
  const ago = (days) => new Date(Date.parse(now) - days * 24 * 60 * 60 * 1000).toISOString();
  const BASE = {
    type: "pr-title",
    pattern: String.raw`chore\(ui-quality\): ledger \d{4}-\d{2}-\d{2}`,
    searchTerm: "ui-quality",
  };
  const OPTED = { ...BASE, observe: "latest-matching-commit" };
  const entryOf = (signature, extra = {}) => ({
    name: "mbe-ui-quality",
    triggerId: "trig_x",
    periodDays: 1,
    signature,
    ...extra,
  });
  /** GitHub's real refusal of the pre-N1 list shape (measured, gh 2.72.0). */
  const NODE_LIMIT_ERROR =
    "Command failed: gh pr list --search ui-quality --state all --json title,createdAt,mergedAt,commits --limit 50\n" +
    "GraphQL: This query requests up to 505,050 possible nodes which exceeds the maximum limit of 500,000.";
  /**
   * A fake gh client recording every `pr.list` argument vector. Like the real
   * API, it refuses any `--limit`ed list that asks for `commits` (N1).
   */
  function fakeGh(prs) {
    const calls = [];
    return {
      calls,
      pr: {
        list: (args) => {
          calls.push(args);
          if (args.some((a) => /(^|,)commits(,|$)/.test(a))) throw new Error(NODE_LIMIT_ERROR);
          return prs;
        },
      },
    };
  }
  /** REST commit rows, in the shape `GET /repos/{o}/{r}/commits` and `/pulls/{n}/commits` return. */
  const rest = (headline, date) => ({
    commit: { message: `${headline}\n\nbody line`, committer: { date } },
  });
  /**
   * A fake REST `apiGet`, serving each path's rows 100 per `page=` like the
   * real endpoints. Records every path requested.
   */
  function fakeApi(rowsByBase) {
    const paths = [];
    const apiGet = (path) => {
      paths.push(path);
      const [base, query = ""] = path.split("?");
      const params = new URLSearchParams(query);
      const perPage = Number(params.get("per_page") ?? 30);
      const page = Number(params.get("page") ?? 1);
      const key = params.get("sha") ? `${base}?sha=${params.get("sha")}` : base;
      const rows = rowsByBase[key];
      if (!rows) throw new Error(`HTTP 404: no fake for ${path}`);
      return rows.slice((page - 1) * perPage, page * perPage);
    };
    return { apiGet, paths };
  }
  const BRANCH = "repos/{owner}/{repo}/commits?sha=ui-quality/ledger";
  const LEDGER_PR = {
    number: 900,
    state: "OPEN",
    headRefName: "ui-quality/ledger",
    title: "chore(ui-quality): ledger 2026-10-02",
    createdAt: ago(3),
    mergedAt: null,
  };
  // Newest first, as the branch commits endpoint returns them.
  const LEDGER_BRANCH_ROWS = [
    rest("Merge remote-tracking branch 'origin/main' into ui-quality/ledger", ago(0.05)),
    rest("chore(ui-quality): ledger 2026-10-05", ago(0.1)),
    rest("chore(ui-quality): ledger 2026-10-02", ago(3)),
  ];
  const observe = (prs, entry, rows = { [BRANCH]: LEDGER_BRANCH_ROWS }) => {
    const gh = fakeGh(prs);
    const api = fakeApi(rows);
    return {
      gh,
      api,
      observed: fetchObservedArtifactsViaGhClient(gh, entry, { apiGet: api.apiGet }),
    };
  };

  it("a PR created 3 days ago with a matching commit today reads alive", () => {
    const entry = entryOf(OPTED);
    const { observed } = observe([LEDGER_PR], entry);
    expect(observed).toEqual([{ type: "pr", title: LEDGER_PR.title, observedAt: ago(0.1) }]);
    const result = classifyRoutineLiveness({
      signature: entry.signature,
      periodDays: 1,
      observedArtifacts: observed,
      now,
    });
    expect(result.status).toBe("alive");
  });

  it("the same PR without the opt-in reads dark by its createdAt — the C1 failure", () => {
    const { observed } = observe([LEDGER_PR], entryOf(BASE));
    expect(observed[0].observedAt).toBe(ago(3));
    expect(
      classifyRoutineLiveness({ signature: BASE, periodDays: 1, observedArtifacts: observed, now })
        .status
    ).toBe("dark");
  });

  // Review N1: `--json …,commits --limit 50` asks GitHub for 505,050 nodes and
  // is refused outright, so the list query must never carry `commits`.
  it("N1: the opted-in list query never requests `commits`, so it survives the node limit", () => {
    const { gh } = observe([LEDGER_PR], entryOf(OPTED));
    expect(gh.calls).toHaveLength(1);
    expect(gh.calls[0].join(" ")).not.toMatch(/commits/);
    expect(gh.calls[0]).toContain("title,createdAt,mergedAt,number,state,headRefName");
  });

  it("non-opted entries keep the exact argument vector and fetch no commits", () => {
    const { gh, api } = observe([LEDGER_PR], entryOf(BASE));
    expect(gh.calls[0]).toEqual([
      "--search",
      "ui-quality",
      "--state",
      "all",
      "--json",
      "title,createdAt",
      "--limit",
      "50",
    ]);
    expect(api.paths).toEqual([]);
  });

  it("fetches commits only for PRs whose title matches the signature", () => {
    const other = { ...LEDGER_PR, number: 901, title: "fix(ui-quality): unrelated" };
    const { api, observed } = observe([other, LEDGER_PR], entryOf(OPTED));
    expect(api.paths.every((p) => p.startsWith(BRANCH))).toBe(true);
    expect(observed[0]).toEqual({ type: "pr", title: other.title, observedAt: ago(3) });
  });

  // #6342: a merge is someone else's act, not a fire — the non-opted-in
  // branch must date a PR by its own createdAt, never mergedAt, exactly like
  // the opted-in branch already does.
  it("non-opted entries date by createdAt and never read mergedAt", () => {
    const merged = { ...LEDGER_PR, mergedAt: ago(0.2) };
    expect(observe([merged], entryOf(BASE)).observed).toEqual([
      { type: "pr", title: merged.title, observedAt: ago(3) },
    ]);
    expect(observe([LEDGER_PR], entryOf(BASE)).observed).toEqual([
      { type: "pr", title: LEDGER_PR.title, observedAt: ago(3) },
    ]);
  });

  // #6342: the generalised repro. A weekly (`periodDays: 7`) `pr-title`
  // routine's only matching PR was created 9 days ago and merged by a human
  // 2 days ago — `mergedAt` reads as recent, but the routine itself hasn't
  // fired since it opened the PR, so this must classify `late`, not `alive`.
  it("a periodDays: 7 pr-title routine whose matching PR merged 2 days after a 9-day-old createdAt classifies dark (missed fire), not alive", () => {
    const staleCreated = { ...LEDGER_PR, createdAt: ago(9), mergedAt: ago(2) };
    const { observed } = observe([staleCreated], entryOf(BASE));
    expect(observed).toEqual([{ type: "pr", title: staleCreated.title, observedAt: ago(9) }]);
    expect(
      classifyRoutineLiveness({ signature: BASE, periodDays: 7, observedArtifacts: observed, now })
        .status
    ).toBe("dark");
  });

  it("opted in, a merged PR is dated by its own commits (branch may be deleted), never mergedAt", () => {
    const merged = { ...LEDGER_PR, state: "MERGED", mergedAt: ago(0.01) };
    const { observed, api } = observe([merged], entryOf(OPTED), {
      "repos/{owner}/{repo}/pulls/900/commits": [
        rest("chore(ui-quality): ledger 2026-10-02", ago(3)),
      ],
    });
    expect(observed[0].observedAt).toBe(ago(3));
    expect(api.paths[0]).toMatch(/^repos\/\{owner\}\/\{repo\}\/pulls\/900\/commits\?/);
  });

  it("falls back to createdAt with no matching commit, and ignores unparseable dates", () => {
    const {
      observed: [a],
    } = observe([LEDGER_PR], entryOf(OPTED), {
      [BRANCH]: [
        rest("fix: something else", ago(0.1)),
        rest("chore(ui-quality): ledger 2026-10-05", "not-a-date"),
        rest("chore(ui-quality): ledger 2026-10-04", undefined),
      ],
    });
    expect(a.observedAt).toBe(ago(3));
    const {
      observed: [b],
    } = observe([LEDGER_PR], entryOf(OPTED), { [BRANCH]: [] });
    expect(b.observedAt).toBe(ago(3));
  });

  // Review N2: gh's `commits` field is `commits(first: 100)`, so a ledger PR
  // past ~100 commits was dated by an ever-older visible commit.
  it("N2: an open PR whose newest ledger commit sits past the first 100 branch commits reads alive", () => {
    const mainNoise = Array.from({ length: 150 }, (_, i) =>
      rest(`feat: main commit ${i}`, ago(0.01 + i * 0.0001))
    );
    const rows = {
      [BRANCH]: [
        ...mainNoise,
        rest("chore(ui-quality): ledger 2026-10-05", ago(0.2)),
        rest("chore(ui-quality): ledger 2026-10-04", ago(1.2)),
      ],
    };
    const { observed, api } = observe([LEDGER_PR], entryOf(OPTED), rows);
    expect(observed[0].observedAt).toBe(ago(0.2));
    expect(api.paths).toHaveLength(2);
  });

  it("N2: a closed PR with more than 100 commits is dated by its newest page, not its first", () => {
    const closed = { ...LEDGER_PR, state: "CLOSED" };
    const commits = Array.from({ length: 240 }, (_, i) =>
      rest("chore(ui-quality): ledger 2026-09-01", ago(80 - i * 0.3))
    );
    const { observed, api } = observe([closed], entryOf(OPTED), {
      "repos/{owner}/{repo}/pulls/900/commits": commits,
    });
    expect(observed[0].observedAt).toBe(ago(80 - 239 * 0.3));
    expect(api.paths).toHaveLength(3);
  });

  it("an open PR stops paging at the first page carrying a match", () => {
    const rows = { [BRANCH]: Array.from({ length: 300 }, () => LEDGER_BRANCH_ROWS[1]) };
    const { api } = observe([LEDGER_PR], entryOf(OPTED), rows);
    expect(api.paths).toHaveLength(1);
  });

  it("composes with the activatedAt grace and main's late tier", () => {
    const run = (prs, extra, rows = LEDGER_BRANCH_ROWS) =>
      runRoutineLivenessCheck({
        manifest: [entryOf(OPTED, extra)],
        fetchObservedArtifacts: (e) =>
          fetchObservedArtifactsViaGhClient(fakeGh(prs), e, {
            apiGet: fakeApi({ [BRANCH]: rows }).apiGet,
          }),
        now,
        createIssue: () => {
          throw new Error("must not file");
        },
      });
    expect(run([], { activatedAt: ago(1) })).toEqual([
      { routine: "mbe-ui-quality", status: "pending" },
    ]);
    expect(run([LEDGER_PR], {}, [rest("chore(ui-quality): ledger 2026-10-03", ago(1.5))])).toEqual([
      { routine: "mbe-ui-quality", status: "late" },
    ]);
  });

  // Review N1: one routine's observation throwing aborted the whole run, so
  // no routine was classified and no issue was filed or closed fleet-wide.
  it("N1: one routine's failed observation marks only that routine, and the run completes", () => {
    const logs = [];
    const created = [];
    const results = runRoutineLivenessCheck({
      manifest: [
        entryOf(OPTED),
        {
          name: "mbe-other",
          triggerId: "trig_y",
          periodDays: 1,
          signature: { type: "pr-title", pattern: "other \\d+", searchTerm: "other" },
        },
      ],
      fetchObservedArtifacts: (e) => {
        if (e.name === "mbe-ui-quality") throw new Error(NODE_LIMIT_ERROR);
        return [{ type: "pr", title: "unrelated", observedAt: ago(0.1) }];
      },
      now,
      searchCiFixIssues: () => [],
      createIssue: (title) => {
        created.push(title);
        return 1;
      },
      log: (m) => logs.push(m),
    });
    expect(results[0]).toEqual({
      routine: "mbe-ui-quality",
      status: "unobserved",
      action: "observe-failed",
    });
    expect(results[1]).toMatchObject({ routine: "mbe-other", status: "dark", action: "create" });
    expect(created).toEqual([expect.stringContaining("mbe-other")]);
    expect(logs.some((m) => m.includes("mbe-ui-quality") && m.includes("505,050"))).toBe(true);
  });

  // #6190: mbe-ui-quality moved to a heartbeat signature, so no manifest entry
  // opts in today; the mechanism stays for a future long-lived-PR routine.
  it("no manifest entry opts in now that mbe-ui-quality uses a heartbeat", () => {
    const opted = ROUTINE_MANIFEST.filter((e) => e.signature?.observe !== undefined);
    expect(opted).toEqual([]);
  });
});

// #6190 / #6157: heartbeat signature. A routine that files nothing by design
// (mbe-auditor on a clean day, mbe-morning's /ideate) posts one comment per
// fire on the intentionally CLOSED issue #6211.
describe("parseHeartbeatLine", () => {
  it("parses a well-formed line, with and without a note", () => {
    expect(parseHeartbeatLine("heartbeat: mbe-auditor 2026-10-10 noop")).toEqual({
      routine: "mbe-auditor",
      date: "2026-10-10",
      state: "noop",
      note: "",
    });
    expect(
      parseHeartbeatLine("heartbeat: mbe-ui-quality 2026-10-10 throttled rate limited")
    ).toEqual({
      routine: "mbe-ui-quality",
      date: "2026-10-10",
      state: "throttled",
      note: "rate limited",
    });
  });

  it("ignores malformed lines", () => {
    for (const bad of [
      "",
      "hello",
      "heartbeat: mbe-auditor noop",
      "heartbeat: mbe-auditor 2026-10-10 fine",
      "heartbeat: mbe-auditor 10-10-2026 ok",
      "Heartbeat: mbe-auditor 2026-10-10 ok",
    ]) {
      expect(parseHeartbeatLine(bad)).toBeNull();
    }
  });
});

describe("heartbeat classification (#6190)", () => {
  const now = "2026-10-10T12:00:00Z";
  const signature = { type: "heartbeat" };
  const beat = (state, observedAt) => ({ type: "heartbeat", state, observedAt });
  const classify = (observedArtifacts, extra = {}) =>
    classifyRoutineLiveness({ signature, periodDays: 1, observedArtifacts, now, ...extra });

  it("noop counts as alive", () => {
    expect(classify([beat("noop", "2026-10-10T09:40:00Z")]).status).toBe("alive");
  });

  it("ok counts as alive", () => {
    expect(classify([beat("ok", "2026-10-10T09:40:00Z")]).status).toBe("alive");
  });

  it("throttled is its own non-dark state", () => {
    expect(classify([beat("throttled", "2026-10-10T09:40:00Z")]).status).toBe("throttled");
  });

  it("a fresh error heartbeat is blocked, not dark (#8067)", () => {
    expect(
      classify([beat("error", "2026-11-01T14:55:06Z")], { now: new Date("2026-11-01T15:02:38Z") })
        .status
    ).toBe("blocked");
    expect(classify([beat("error", "2026-10-10T09:40:00Z")]).status).toBe("blocked");
  });

  it("an error heartbeat older than 2 periods is still dark (#8067)", () => {
    expect(classify([beat("error", "2026-10-05T09:40:00Z")]).status).toBe("dark");
  });

  it("the newest heartbeat wins over an older one", () => {
    expect(
      classify([beat("error", "2026-10-09T09:40:00Z"), beat("noop", "2026-10-10T09:40:00Z")]).status
    ).toBe("alive");
    expect(
      classify([beat("ok", "2026-10-09T09:40:00Z"), beat("error", "2026-10-10T09:40:00Z")]).status
    ).toBe("blocked");
  });

  it("a stale heartbeat is dark", () => {
    expect(classify([beat("ok", "2026-10-05T09:40:00Z")]).status).toBe("dark");
  });

  it("no heartbeat is dark", () => {
    expect(classify([]).status).toBe("dark");
  });

  it("artifacts of other types never satisfy a heartbeat signature", () => {
    expect(
      classify([{ type: "issue", labels: ["audit"], observedAt: "2026-10-10T09:40:00Z" }]).status
    ).toBe("dark");
  });
});

describe("heartbeat manifest entries and checker (#6190, #6157, #7043)", () => {
  const HEARTBEAT_ROUTINES = ["mbe-auditor", "mbe-morning", "mbe-ui-quality", "mbe-daily-issue"];

  it("switches mbe-auditor, mbe-morning, mbe-ui-quality and mbe-daily-issue to heartbeat", () => {
    for (const name of HEARTBEAT_ROUTINES) {
      const entry = ROUTINE_MANIFEST.find((e) => e.name === name);
      expect(entry.signature).toEqual({ type: "heartbeat" });
      expect(entry.unverifiable).toBeFalsy();
    }
  });

  it("classifies mbe-auditor alive from a recent noop heartbeat with no audit artifact", () => {
    const results = runRoutineLivenessCheck({
      manifest: ROUTINE_MANIFEST.filter((e) => e.name === "mbe-auditor"),
      fetchObservedArtifacts: () => [
        { type: "heartbeat", state: "noop", observedAt: "2026-10-10T09:45:00Z" },
      ],
      now: "2026-10-10T12:00:00Z",
      createIssue: () => {
        throw new Error("must not file");
      },
    });
    expect(results).toEqual([{ routine: "mbe-auditor", status: "alive" }]);
  });

  it("reports a throttled routine without filing a dark issue", () => {
    const results = runRoutineLivenessCheck({
      manifest: ROUTINE_MANIFEST.filter((e) => e.name === "mbe-ui-quality"),
      fetchObservedArtifacts: () => [
        { type: "heartbeat", state: "throttled", observedAt: "2026-10-10T09:45:00Z" },
      ],
      now: "2026-10-10T12:00:00Z",
      createIssue: () => {
        throw new Error("must not file");
      },
    });
    expect(results).toEqual([{ routine: "mbe-ui-quality", status: "throttled" }]);
  });
});

describe("warnHeartbeatLogNearLimit (#14790)", () => {
  const title = buildHeartbeatLogTitle(HEARTBEAT_ISSUE_NUMBER);
  const run = ({ count, issues = [], dryRun = false }) => {
    const created = [];
    warnHeartbeatLogNearLimit({
      ghClient: {
        issue: { view: () => ({ comments: Array.from({ length: count }, () => ({})) }) },
      },
      searchIssues: () => issues,
      getIssueState: (number) => issues.find((i) => i.number === number)?.state ?? "missing",
      createIssue: (...args) => created.push(args),
      dryRun,
    });
    return created;
  };

  it("files nothing while the log has room", () => {
    expect(run({ count: HEARTBEAT_LOG_WARN_AT - 1 })).toEqual([]);
  });

  it("files one issue for the Owner once the log nears GitHub's limit", () => {
    const created = run({ count: HEARTBEAT_LOG_WARN_AT });
    expect(created).toHaveLength(1);
    const [createdTitle, body, , status] = created[0];
    expect(createdTitle).toBe(title);
    expect(body).toContain("PREVIOUS_HEARTBEAT_ISSUE_NUMBER");
    expect(buildRoutineFindingCreateArgs(createdTitle, body, status)).toContain("ready-for-human");
  });

  it("does not file again while that issue is open, and does once it was closed unfixed", () => {
    const issue = (state) => [{ number: 7, title, state }];
    expect(run({ count: 2400, issues: issue("open") })).toEqual([]);
    expect(run({ count: 2400, issues: issue("closed") })).toHaveLength(1);
    // A failed state lookup must not read as "not open" and file a duplicate.
    expect(run({ count: 2400, issues: issue("error") })).toEqual([]);
  });

  it("writes nothing on a dry run", () => {
    expect(run({ count: 2400, dryRun: true })).toEqual([]);
  });

  it("uses a title no routine's own finding can match", () => {
    expect(extractRoutineNameFromIssueTitle({ title })).toBeNull();
  });
});

describe("fetchObservedArtifactsViaGhClient — heartbeat", () => {
  const comments = [
    { body: "heartbeat: mbe-auditor 2026-10-09 ok", created_at: "2026-10-09T09:40:00Z" },
    { body: "heartbeat: mbe-auditor 2026-10-10 noop", createdAt: "2026-10-10T09:40:00Z" },
    { body: "heartbeat: mbe-morning 2026-10-10 ok", created_at: "2026-10-10T16:00:00Z" },
    { body: "not a heartbeat", created_at: "2026-10-10T17:00:00Z" },
  ];

  it("reads comments from the heartbeat issue and keeps only this routine's valid lines", () => {
    const calls = [];
    const ghClient = {
      issue: {
        view: (number, args) => {
          calls.push([number, args]);
          return { comments: number === HEARTBEAT_ISSUE_NUMBER ? comments : [] };
        },
      },
    };
    const entry = { name: "mbe-auditor", signature: { type: "heartbeat" } };
    const out = fetchObservedArtifactsViaGhClient(ghClient, entry);
    expect(calls[0]).toEqual([HEARTBEAT_ISSUE_NUMBER, ["--json", "comments"]]);
    expect(out).toEqual([
      { type: "heartbeat", state: "ok", note: "", observedAt: "2026-10-09T09:40:00Z" },
      { type: "heartbeat", state: "noop", note: "", observedAt: "2026-10-10T09:40:00Z" },
    ]);
  });

  // #14790: after a move to a new log, a weekly routine's last heartbeat is
  // still on the old one. Reading only the new log would call it dark.
  it("also reads the previous log, once each for all routines", () => {
    const calls = [];
    const ghClient = {
      issue: {
        view: (number) => {
          calls.push(number);
          return { comments: number === PREVIOUS_HEARTBEAT_ISSUE_NUMBER ? comments : [] };
        },
      },
    };
    const observe = (name) =>
      fetchObservedArtifactsViaGhClient(ghClient, { name, signature: { type: "heartbeat" } });
    expect(observe("mbe-auditor")).toHaveLength(2);
    expect(observe("mbe-morning")).toHaveLength(1);
    expect(calls).toEqual([HEARTBEAT_ISSUE_NUMBER, PREVIOUS_HEARTBEAT_ISSUE_NUMBER]);
  });

  it("reads only a routine's own issue when it has one", () => {
    const calls = [];
    const ghClient = { issue: { view: (number) => (calls.push(number), { comments }) } };
    const signature = { type: "heartbeat", issueNumber: 42 };
    fetchObservedArtifactsViaGhClient(ghClient, { name: "mbe-auditor", signature });
    expect(calls).toEqual([42]);
  });

  // #8059: an "error" heartbeat's note (why the routine's daily goal wasn't
  // reached) must survive into the observed artifact, so a filed dark issue
  // can show it instead of an empty-array literal.
  it("carries the heartbeat's note through to the observed artifact", () => {
    const ghClient = {
      issue: {
        view: (number) => ({
          comments:
            number !== HEARTBEAT_ISSUE_NUMBER
              ? []
              : [
                  {
                    body: "heartbeat: mbe-daily-issue 2026-11-01 error PR #8057 awaiting human merge (known #6125)",
                    createdAt: "2026-11-01T14:55:06Z",
                  },
                ],
        }),
      },
    };
    const entry = { name: "mbe-daily-issue", signature: { type: "heartbeat" } };
    expect(fetchObservedArtifactsViaGhClient(ghClient, entry)).toEqual([
      {
        type: "heartbeat",
        state: "error",
        note: "PR #8057 awaiting human merge (known #6125)",
        observedAt: "2026-11-01T14:55:06Z",
      },
    ]);
  });
});

describe("heartbeat routines' prompts document the final-step comment (#6190, #6157, #7043)", () => {
  for (const name of ["mbe-auditor", "mbe-morning", "mbe-ui-quality", "mbe-daily-issue"]) {
    it(`docs/routines/${name}.md tells the routine to post its heartbeat line on #${HEARTBEAT_ISSUE_NUMBER}`, () => {
      const prompt = readFileSync(resolve(ROOT, "docs", "routines", `${name}.md`), "utf-8");
      expect(prompt).toContain(`heartbeat: ${name} <YYYY-MM-DD> <ok|noop|throttled|error> [note]`);
      expect(prompt).toContain(`#${HEARTBEAT_ISSUE_NUMBER}`);
      expect(prompt).toContain("FINAL STEP");
    });
  }
});

// #6524 / #6525 / #6526: all three heartbeat routines fired on 2026-10-13 and
// posted their heartbeat on #6211, but the checker read every one `dark`. The
// routines post from a Claude Code session, which appends a
// "---\n_Generated by [Claude Code]..._" footer; the whole-body `^...$` parse
// rejected every real comment. These are the live comment bodies, verbatim.
describe("heartbeat comments as actually posted (#6524, #6525, #6526)", () => {
  const FOOTER = "\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_";
  const LIVE_COMMENTS = [
    {
      body: `heartbeat: mbe-ui-quality 2026-10-13 noop 2/2 due routes captured+judged clean, 0 findings, 0 issues filed, calibration stale (3rd fire), ledger PR #6518${FOOTER}`,
      createdAt: "2026-10-13T07:34:59Z",
    },
    {
      body: `heartbeat: mbe-auditor 2026-10-13 ok filed #6519 (stripe-webhook rawBody fail-closed branch untested) and #6520 (venues.ts/floor-plans.ts requireAuth type-narrower branches untested) — Tuesday test-coverage lens${FOOTER}`,
      createdAt: "2026-10-13T09:44:29Z",
    },
    {
      body: `heartbeat: mbe-morning 2026-10-13 noop ACMM audit clean (no tracked state changed); ideate batch #6439 (4 proposals) still inside 66h veto window, nothing to flip/sweep/close${FOOTER}`,
      createdAt: "2026-10-13T16:07:33Z",
    },
  ];
  const ghClientWith = (comments) => ({ issue: { view: () => ({ comments }) } });
  const manifest = ROUTINE_MANIFEST.filter((e) =>
    ["mbe-auditor", "mbe-morning", "mbe-ui-quality"].includes(e.name)
  );

  it("classifies all three routines alive from their real 2026-10-13 heartbeats", () => {
    const ghClient = ghClientWith(LIVE_COMMENTS);
    const results = runRoutineLivenessCheck({
      manifest,
      fetchObservedArtifacts: (entry) => fetchObservedArtifactsViaGhClient(ghClient, entry),
      now: "2026-10-13T16:10:00Z",
      createIssue: () => {
        throw new Error("must not file");
      },
    });
    expect(results).toEqual([
      { routine: "mbe-auditor", status: "alive" },
      { routine: "mbe-morning", status: "alive" },
      { routine: "mbe-ui-quality", status: "alive" },
    ]);
  });

  it("still files a footered heartbeat that has gone stale as dark", () => {
    const ghClient = ghClientWith(LIVE_COMMENTS);
    const filed = [];
    const results = runRoutineLivenessCheck({
      manifest: manifest.filter((e) => e.name === "mbe-ui-quality"),
      fetchObservedArtifacts: (entry) => fetchObservedArtifactsViaGhClient(ghClient, entry),
      now: "2026-10-16T08:10:00Z",
      createIssue: (title) => {
        filed.push(title);
        return 9999;
      },
    });
    expect(results[0].status).toBe("dark");
    expect(filed).toEqual([buildRoutineFindingTitle("mbe-ui-quality", "dark")]);
  });

  it("reads only the comment's first line, so a heartbeat buried mid-comment does not count", () => {
    const ghClient = ghClientWith([
      {
        body: "unrelated\nheartbeat: mbe-auditor 2026-10-13 ok",
        createdAt: "2026-10-13T09:00:00Z",
      },
    ]);
    const entry = ROUTINE_MANIFEST.find((e) => e.name === "mbe-auditor");
    expect(fetchObservedArtifactsViaGhClient(ghClient, entry)).toEqual([]);
  });
});

// #8551: reading the sensor from an environment blind to its inputs (Claude
// Code Remote: GraphQL is blocked) filed six false `dark` issues. A lookup that
// cannot run is `unverifiable` and writes nothing; `--dry-run` never writes.
describe("fails closed when the artifact lookup is unavailable (#8551)", async () => {
  const { isGraphqlUnavailableError, formatClassificationTable, parseCliArgs } =
    await import("../routine-liveness.mjs");

  // Copied verbatim from a real Claude Code Remote session (gotchas.md, #6312).
  const GRAPHQL_403 =
    "HTTP 403: GitHub GraphQL is not available from Claude Code sessions; use the REST API (gh api repos/{owner}/{repo}/...)";
  const NOW = "2026-11-08T12:00:00Z";
  const HEARTBEAT = { type: "heartbeat" };
  const manifest = [
    { name: "mbe-a", triggerId: "t_a", periodDays: 1, signature: HEARTBEAT },
    {
      name: "mbe-b",
      triggerId: "t_b",
      periodDays: 7,
      signature: { type: "pr-title", pattern: "b \\d+", searchTerm: "b" },
    },
    {
      name: "mbe-c",
      triggerId: "t_c",
      periodDays: 7,
      signature: { type: "issue-label", label: "audit" },
    },
  ];

  it("recognizes the verbatim GraphQL 403 shape, and nothing looser", () => {
    expect(isGraphqlUnavailableError(new Error(GRAPHQL_403))).toBe(true);
    expect(isGraphqlUnavailableError(new Error("HTTP 403: Resource not accessible"))).toBe(false);
    expect(isGraphqlUnavailableError(new Error("HTTP 401: Bad credentials"))).toBe(false);
    expect(isGraphqlUnavailableError("nope")).toBe(false);
    const wrapped = new Error("gh-client: GraphQL unavailable", { cause: new Error(GRAPHQL_403) });
    expect(isGraphqlUnavailableError(wrapped)).toBe(true);
  });

  it("classifies every routine unverifiable, never dark, and files nothing", () => {
    const created = [];
    const closed = [];
    const results = runRoutineLivenessCheck({
      manifest,
      fetchObservedArtifacts: (entry) => {
        // First routine's lookup is blocked; the others would read as empty.
        if (entry.name === "mbe-a") throw new Error(GRAPHQL_403);
        return [];
      },
      now: NOW,
      searchCiFixIssues: () => [],
      createIssue: (title) => {
        created.push(title);
        return 1;
      },
      closeIssue: (n) => closed.push(n),
    });
    expect(results.map((r) => r.status)).toEqual(["unverifiable", "unverifiable", "unverifiable"]);
    expect(results.some((r) => r.status === "dark")).toBe(false);
    expect(created).toEqual([]);
    expect(closed).toEqual([]);
  });

  it("does not file when the lookup throws for every routine", () => {
    let calls = 0;
    const results = runRoutineLivenessCheck({
      manifest,
      fetchObservedArtifacts: () => {
        throw new Error(GRAPHQL_403);
      },
      now: NOW,
      createIssue: () => {
        calls += 1;
        return 1;
      },
    });
    expect(results.every((r) => r.status === "unverifiable")).toBe(true);
    expect(calls).toBe(0);
  });

  it("dry-run: classifies a dark routine but never calls createIssue or closeIssue", () => {
    let writes = 0;
    const results = runRoutineLivenessCheck({
      manifest: [manifest[1]],
      fetchObservedArtifacts: () => [{ type: "pr", title: "unrelated", observedAt: NOW }],
      now: NOW,
      searchCiFixIssues: () => [],
      dryRun: true,
      createIssue: () => {
        writes += 1;
        return 1;
      },
      closeIssue: () => {
        writes += 1;
      },
    });
    expect(results).toEqual([{ routine: "mbe-b", status: "dark", action: "would-create" }]);
    expect(writes).toBe(0);
  });

  it("dry-run: a dark->alive recovery reports would-close without closing", () => {
    let writes = 0;
    const results = runRoutineLivenessCheck({
      manifest: [manifest[1]],
      fetchObservedArtifacts: () => [{ type: "pr", title: "b 1", observedAt: NOW }],
      now: NOW,
      searchCiFixIssues: () => [
        { number: 9, title: "ci-fix: routine mbe-b is dark — no expected artifact observed" },
      ],
      getIssueState: () => "open",
      dryRun: true,
      closeIssue: () => {
        writes += 1;
      },
      createIssue: () => {
        writes += 1;
        return 1;
      },
    });
    expect(results).toEqual([
      { routine: "mbe-b", status: "alive", action: "would-close", issueNumber: 9 },
    ]);
    expect(writes).toBe(0);
  });

  it("parseCliArgs reads --dry-run and rejects unknown flags", () => {
    expect(parseCliArgs([])).toEqual({ dryRun: false });
    expect(parseCliArgs(["--dry-run"])).toEqual({ dryRun: true });
    expect(() => parseCliArgs(["--wat"])).toThrow(/--wat/);
  });

  it("formatClassificationTable prints one row per routine", () => {
    const table = formatClassificationTable([
      { routine: "mbe-b", status: "dark", action: "would-create" },
      { routine: "mbe-c", status: "alive" },
    ]);
    expect(table).toContain("mbe-b");
    expect(table).toContain("would-create");
    expect(table.split("\n").filter((l) => l.includes("mbe-c"))).toHaveLength(1);
  });
});

describe("runRoutineLivenessCheck — persistence and correlated lateness (#8941)", () => {
  const now = "2026-11-16T12:00:00Z";
  const HOUR = 3600 * 1000;
  const daily = (name) => ({
    name,
    triggerId: `trig_${name}`,
    periodDays: 1,
    signature: { type: "pr-title", pattern: `${name} run`, searchTerm: name },
  });
  const manifestOf = (names) => names.map(daily);
  // `ageHours` per routine: 12 = alive, 30 = late (1x-2x of a 1-day period).
  const observer = (ages) => (entry) => [
    {
      type: "pr",
      title: `${entry.name} run`,
      observedAt: new Date(Date.parse(now) - ages[entry.name] * HOUR).toISOString(),
    },
  ];
  const run = (ages, extra = {}) => {
    const names = Object.keys(ages);
    const rows = [];
    const created = [];
    const results = runRoutineLivenessCheck({
      manifest: manifestOf(names),
      fetchObservedArtifacts: observer(ages),
      now,
      searchCiFixIssues: () => [],
      recordMetric: (row) => rows.push(row),
      createIssue: (title, body) => {
        created.push({ title, body });
        return 500;
      },
      ...extra,
    });
    return { results, rows, created };
  };

  it("records one row per checked routine, sharing one detected_at, even when all are alive", () => {
    const { rows } = run({ a: 1, b: 2, c: 3 });
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((r) => r.detected_at))).toEqual(new Set([now]));
    expect(rows.map((r) => [r.routine, r.status])).toEqual([
      ["a", "alive"],
      ["b", "alive"],
      ["c", "alive"],
    ]);
    expect(rows[0].artifact_age_hours).toBe(1);
  });

  it("records a null age when no artifact matched", () => {
    const rows = [];
    runRoutineLivenessCheck({
      manifest: manifestOf(["a", "b"]),
      fetchObservedArtifacts: (e) => (e.name === "a" ? observer({ a: 1 })(e) : []),
      now,
      searchCiFixIssues: () => [],
      recordMetric: (row) => rows.push(row),
      createIssue: () => 1,
    });
    expect(rows.find((r) => r.routine === "b").artifact_age_hours).toBeNull();
  });

  it("files exactly one finding when 3 routines are late in the same pass", () => {
    const { created, results } = run({ a: 30, b: 30, c: 30, d: 1 });
    expect(created).toHaveLength(1);
    expect(created[0].title).toBe(buildFleetLateTitle());
    // per-routine results are unchanged: late never files per routine
    expect(results.filter((r) => r.status === "late").every((r) => !r.action)).toBe(true);
  });

  it.each([1, 2])("files nothing when only %i routine(s) are late", (n) => {
    const ages = { a: 1, b: 1, c: 1 };
    Object.keys(ages)
      .slice(0, n)
      .forEach((k) => (ages[k] = 30));
    expect(run(ages).created).toHaveLength(0);
  });

  it("dedupes the correlated finding against an already-open issue of the same title", () => {
    const { created } = run(
      { a: 30, b: 30, c: 30 },
      {
        searchCiFixIssues: () => [{ number: 77, title: buildFleetLateTitle() }],
        getIssueState: () => "open",
      }
    );
    expect(created).toHaveLength(0);
  });

  it("files again when the earlier correlated issue is closed", () => {
    const { created } = run(
      { a: 30, b: 30, c: 30 },
      {
        searchCiFixIssues: () => [{ number: 77, title: buildFleetLateTitle() }],
        getIssueState: () => "closed",
      }
    );
    expect(created).toHaveLength(1);
  });

  it("does not treat the fleet issue as a per-routine finding", () => {
    expect(extractRoutineNameFromIssueTitle({ title: buildFleetLateTitle() })).toBeNull();
  });

  it("records rows but files nothing in dry-run", () => {
    const { rows, created } = run({ a: 30, b: 30, c: 30 }, { dryRun: true });
    expect(rows).toHaveLength(3);
    expect(created).toHaveLength(0);
  });
});

describe("mbe-test-prune heartbeat on its own tracking issue (#10745)", () => {
  const entry = ROUTINE_MANIFEST.find((e) => e.name === "mbe-test-prune");

  it("declares a heartbeat signature on #10652, not unverifiable", () => {
    expect(entry.signature).toEqual({ type: "heartbeat", issueNumber: 10652 });
    expect(entry.unverifiable).toBeFalsy();
  });

  it("reads heartbeats from the signature's issue, not HEARTBEAT_ISSUE_NUMBER", () => {
    const calls = [];
    const ghClient = {
      issue: {
        view: (number) => {
          calls.push(number);
          return {
            comments: [
              {
                body: "heartbeat: mbe-test-prune 2026-12-15 noop nothing passed the bar",
                createdAt: "2026-12-15T09:00:00Z",
              },
            ],
          };
        },
      },
    };
    const out = fetchObservedArtifactsViaGhClient(ghClient, entry);
    expect(calls).toEqual([10652]);
    expect(out).toHaveLength(1);
    expect(out[0].state).toBe("noop");
  });

  it("is pending (not dark) before the first fire", () => {
    const results = runRoutineLivenessCheck({
      manifest: [entry],
      fetchObservedArtifacts: () => [],
      now: "2026-12-10T12:00:00Z",
      createIssue: () => {
        throw new Error("must not file");
      },
    });
    expect(results).toEqual([{ routine: "mbe-test-prune", status: "pending" }]);
  });

  it("reads a no-op heartbeat as alive", () => {
    const results = runRoutineLivenessCheck({
      manifest: [entry],
      fetchObservedArtifacts: () => [
        { type: "heartbeat", state: "noop", observedAt: "2026-12-15T09:00:00Z" },
      ],
      now: "2026-12-16T12:00:00Z",
      createIssue: () => {
        throw new Error("must not file");
      },
    });
    expect(results).toEqual([{ routine: "mbe-test-prune", status: "alive" }]);
  });

  it("prompt documents the exact heartbeat first line", () => {
    const prompt = readFileSync(resolve(ROOT, "docs", "routines", "mbe-test-prune.md"), "utf-8");
    expect(prompt).toContain("heartbeat: mbe-test-prune <YYYY-MM-DD> <ok|noop|error> [note]");
  });
});

describe("GH_CLIENT_TIMEOUT_MS", () => {
  it("is well above createExecRunner's 15s default (2026-12-16: the growing heartbeat issue read intermittently exceeded it)", () => {
    expect(GH_CLIENT_TIMEOUT_MS).toBeGreaterThanOrEqual(30_000);
  });
});

describe("mbe-doc-rot liveness (#12598)", () => {
  it("is proven by a heartbeat, since a clean week opens no PR", () => {
    const entry = ROUTINE_MANIFEST.find((r) => r.name === "mbe-doc-rot");
    expect(entry.signature).toEqual({ type: "heartbeat" });
    expect(entry.activatedAt).toBe("2026-12-16");
    const prompt = readFileSync(
      new URL("../../docs/routines/mbe-doc-rot.md", import.meta.url),
      "utf8"
    );
    expect(prompt).toContain("heartbeat: mbe-doc-rot <YYYY-MM-DD> <ok|noop|throttled|error>");
  });
});
