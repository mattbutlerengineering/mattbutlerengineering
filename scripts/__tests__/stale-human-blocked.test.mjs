import { describe, it, expect, vi } from "vitest";
import {
  findStaleHumanBlockedIssues,
  runStaleHumanBlocked,
  lastHumanTouchAt,
  daysStale,
  buildStaleMetricRow,
  STALE_THRESHOLD_DAYS,
  STALE_THRESHOLD_MS,
  EXCLUDED_LABELS,
  READY_FOR_HUMAN_LABEL,
  ISSUE_JSON_FIELDS,
  STALE_METRICS_PATH,
  LABEL_ONLY_EVENTS,
  HUMAN_TOUCH_EVENTS,
} from "../stale-human-blocked.mjs";
import { AUTOMATION_MARKER, isAutomationComment } from "../lib/automation-marker.mjs";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

// Fixed reference "now" so every test is deterministic and TZ-independent.
const NOW = Date.parse("2026-08-10T00:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

const at = (msAgo) => new Date(NOW - msAgo).toISOString();

const makeIssue = (overrides = {}) => ({
  number: 3322,
  title: "fix(ci): Release 'Publish to npm' 401",
  state: "OPEN",
  createdAt: at(30 * DAY),
  updatedAt: at(30 * DAY),
  comments: [],
  timelineEvents: [],
  labels: [{ name: "ci-fix" }],
  ...overrides,
});

// ---------------------------------------------------------------------------
// findStaleHumanBlockedIssues — pure selection logic
// ---------------------------------------------------------------------------

describe("findStaleHumanBlockedIssues", () => {
  it("reports the #3322 case: stale with no blocker label at all", () => {
    const issues = [
      makeIssue({ number: 3322, createdAt: at(30 * DAY), labels: [{ name: "ci-fix" }] }),
    ];
    expect(findStaleHumanBlockedIssues(issues, NOW).map((i) => i.number)).toEqual([3322]);
  });

  it("reports an issue stale by an existing blocker label (already found today)", () => {
    const issues = [
      makeIssue({ number: 1, createdAt: at(20 * DAY), labels: [{ name: "ready-for-human" }] }),
    ];
    expect(findStaleHumanBlockedIssues(issues, NOW).map((i) => i.number)).toEqual([1]);
  });

  it("reports an issue stale carrying only `needs-human` (#8940)", () => {
    const issues = [
      makeIssue({ number: 8629, createdAt: at(20 * DAY), labels: [{ name: "needs-human" }] }),
    ];
    expect(findStaleHumanBlockedIssues(issues, NOW).map((i) => i.number)).toEqual([8629]);
  });

  it.each(["vetoed", "tracking"])(
    "excluded label %s still wins over `needs-human` (#8940)",
    (excluded) => {
      const issues = [
        makeIssue({
          number: 8630,
          createdAt: at(30 * DAY),
          labels: [{ name: "needs-human" }, { name: excluded }],
        }),
      ];
      expect(findStaleHumanBlockedIssues(issues, NOW)).toEqual([]);
    }
  );

  it("does not report a fresh issue", () => {
    const issues = [makeIssue({ number: 2, createdAt: at(1 * DAY) })];
    expect(findStaleHumanBlockedIssues(issues, NOW)).toEqual([]);
  });

  it.each(EXCLUDED_LABELS)(
    "does not report a stale issue carrying the excluded label %s",
    (label) => {
      const issues = [makeIssue({ number: 4, createdAt: at(30 * DAY), labels: [{ name: label }] })];
      expect(findStaleHumanBlockedIssues(issues, NOW)).toEqual([]);
    }
  );

  it("does not report a closed issue, however stale", () => {
    const issues = [makeIssue({ number: 5, state: "CLOSED", createdAt: at(90 * DAY) })];
    expect(findStaleHumanBlockedIssues(issues, NOW)).toEqual([]);
  });

  it("treats exactly the threshold as not-yet-stale (strict greater-than, matches auto-retry-stale precedent)", () => {
    const issues = [
      makeIssue({ number: 6, createdAt: new Date(NOW - STALE_THRESHOLD_MS).toISOString() }),
    ];
    expect(findStaleHumanBlockedIssues(issues, NOW)).toEqual([]);
  });

  it("reports an issue 1ms past the threshold", () => {
    const issues = [
      makeIssue({ number: 7, createdAt: new Date(NOW - STALE_THRESHOLD_MS - 1).toISOString() }),
    ];
    expect(findStaleHumanBlockedIssues(issues, NOW).map((i) => i.number)).toEqual([7]);
  });

  it("honors an explicit thresholdMs override", () => {
    const issues = [makeIssue({ number: 8, createdAt: at(2 * DAY) })];
    expect(
      findStaleHumanBlockedIssues(issues, NOW, { thresholdMs: 1 * DAY }).map((i) => i.number)
    ).toEqual([8]);
  });

  it("supports string labels as well as {name} objects", () => {
    const issues = [makeIssue({ number: 9, createdAt: at(30 * DAY), labels: ["vetoed"] })];
    expect(findStaleHumanBlockedIssues(issues, NOW)).toEqual([]);
  });

  it("excludes issues with no parseable human-touch time (malformed createdAt, no comments/timeline)", () => {
    const issues = [
      makeIssue({ number: 10, createdAt: "not-a-date", comments: [], timelineEvents: [] }),
    ];
    expect(findStaleHumanBlockedIssues(issues, NOW)).toEqual([]);
  });

  it("returns [] for empty or nullish input", () => {
    expect(findStaleHumanBlockedIssues([], NOW)).toEqual([]);
    expect(findStaleHumanBlockedIssues(null, NOW)).toEqual([]);
    expect(findStaleHumanBlockedIssues(undefined, NOW)).toEqual([]);
  });

  it("does not mutate the input array", () => {
    const issues = [
      makeIssue({ number: 1, createdAt: at(20 * DAY) }),
      makeIssue({ number: 2, createdAt: at(30 * DAY) }),
    ];
    const snapshot = issues.map((i) => i.number);
    findStaleHumanBlockedIssues(issues, NOW);
    expect(issues.map((i) => i.number)).toEqual(snapshot);
  });

  it("sorts most-stale first", () => {
    const issues = [
      makeIssue({ number: 1, createdAt: at(20 * DAY) }),
      makeIssue({ number: 2, createdAt: at(90 * DAY) }),
      makeIssue({ number: 3, createdAt: at(40 * DAY) }),
    ];
    expect(findStaleHumanBlockedIssues(issues, NOW).map((i) => i.number)).toEqual([2, 3, 1]);
  });

  // ---------------------------------------------------------------------------
  // #5816: the candidate gate must not use updatedAt — a bot write (this
  // detector's own label, a cross-reference) bumps updatedAt without the
  // issue having actually been touched by a human, and the gate must not go
  // blind to exactly the issues it (or another bot) already touched.
  // ---------------------------------------------------------------------------

  it("selects an issue whose updatedAt is recent (bot noise) but whose real last human touch is stale — the #4670 shape", () => {
    // #4670: last_human_touch_at 2026-08-29, updatedAt 2026-09-26 (bot
    // relabel/cross-reference), 14-day threshold measured from 2026-09-27.
    const nowMs = Date.parse("2026-09-27T19:04:00Z");
    const issues = [
      makeIssue({
        number: 4670,
        labels: [{ name: "audit" }, { name: "ready-for-human" }],
        createdAt: "2026-08-01T00:00:00Z",
        updatedAt: "2026-09-26T00:00:00Z", // bot noise — must NOT gate selection
        comments: [
          { createdAt: "2026-08-29T10:31:40Z", author: { login: "mattbutlerengineering" } },
        ],
        timelineEvents: [{ event: "labeled", created_at: "2026-09-26T00:00:00Z" }],
      }),
    ];
    expect(findStaleHumanBlockedIssues(issues, nowMs).map((i) => i.number)).toEqual([4670]);
  });

  it("excludes an issue with a genuine recent human touch, even though its creation is old (no regression to 'report everything')", () => {
    const issues = [
      makeIssue({
        number: 11,
        createdAt: at(90 * DAY),
        comments: [{ createdAt: at(2 * DAY), author: { login: "mattbutlerengineering" } }],
      }),
    ];
    expect(findStaleHumanBlockedIssues(issues, NOW)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// runStaleHumanBlocked — side-effecting orchestration with injected gh ops
// ---------------------------------------------------------------------------

describe("runStaleHumanBlocked", () => {
  const makeDeps = (issues) => ({
    listOpenIssues: vi.fn(async () => issues),
    applyLabel: vi.fn(async () => {}),
  });

  it("labels each newly-found stale issue with ready-for-human", async () => {
    const issues = [makeIssue({ number: 3322, createdAt: at(30 * DAY) })];
    const deps = makeDeps(issues);
    const result = await runStaleHumanBlocked({ ...deps, now: NOW });

    expect(result.stale).toEqual([3322]);
    expect(result.labeled).toEqual([3322]);
    expect(deps.applyLabel).toHaveBeenCalledWith(3322, {
      add: [READY_FOR_HUMAN_LABEL],
      remove: ["ready"],
    });
  });

  it("strips `ready` from a stale issue that already carries ready-for-human (#9426)", async () => {
    const issues = [
      makeIssue({
        number: 4670,
        createdAt: at(30 * DAY),
        labels: [{ name: "ready" }, { name: READY_FOR_HUMAN_LABEL }],
      }),
    ];
    const deps = makeDeps(issues);
    await runStaleHumanBlocked({ ...deps, now: NOW });

    expect(deps.applyLabel).toHaveBeenCalledWith(4670, {
      add: [READY_FOR_HUMAN_LABEL],
      remove: ["ready"],
    });
  });

  it("is idempotent: skips applying the label to an issue that already carries it (re-running changes nothing)", async () => {
    const issues = [
      makeIssue({
        number: 3322,
        createdAt: at(30 * DAY),
        labels: [{ name: "ci-fix" }, { name: READY_FOR_HUMAN_LABEL }],
      }),
    ];
    const deps = makeDeps(issues);
    const result = await runStaleHumanBlocked({ ...deps, now: NOW });

    expect(result.stale).toEqual([3322]);
    expect(result.labeled).toEqual([]);
    expect(deps.applyLabel).not.toHaveBeenCalled();
  });

  it("dry-run reports the selection but performs no mutations", async () => {
    const issues = [makeIssue({ number: 3322, createdAt: at(30 * DAY) })];
    const deps = makeDeps(issues);
    const result = await runStaleHumanBlocked({ ...deps, now: NOW, dryRun: true });

    expect(result.stale).toEqual([3322]);
    expect(result.labeled).toEqual([]);
    expect(deps.applyLabel).not.toHaveBeenCalled();
  });

  it("does nothing when no issues qualify", async () => {
    const deps = makeDeps([makeIssue({ number: 1, createdAt: at(1 * DAY) })]);
    const result = await runStaleHumanBlocked({ ...deps, now: NOW });

    expect(result.stale).toEqual([]);
    expect(result.labeled).toEqual([]);
    expect(deps.applyLabel).not.toHaveBeenCalled();
  });

  it("fails loudly (rejects) rather than reporting an empty list when the issue query throws", async () => {
    const deps = {
      listOpenIssues: vi.fn(async () => {
        throw new Error("gh: authentication failed");
      }),
      applyLabel: vi.fn(),
    };

    await expect(runStaleHumanBlocked({ ...deps, now: NOW })).rejects.toThrow(
      /authentication failed/
    );
    expect(deps.applyLabel).not.toHaveBeenCalled();
  });

  // ---------------------------------------------------------------------------
  // #5816: selection reads the timeline-derived human touch, not updatedAt.
  // ---------------------------------------------------------------------------

  it("selects an issue whose updatedAt is fresh (bot noise) but whose fetched timeline shows a stale real human touch — the #4670 shape", async () => {
    const issue = makeIssue({
      number: 4670,
      labels: [{ name: "audit" }, { name: "ready-for-human" }],
      createdAt: "2026-08-01T00:00:00Z",
      updatedAt: "2026-09-26T00:00:00Z", // bot relabel — must not suppress selection
      comments: [],
    });
    const nowMs = Date.parse("2026-09-27T19:04:00Z");

    const result = await runStaleHumanBlocked({
      listOpenIssues: async () => [issue],
      applyLabel: async () => {},
      fetchTimeline: async () => [
        { event: "labeled", created_at: "2026-09-26T00:00:00Z" },
        {
          event: "commented",
          created_at: "2026-08-29T10:31:40Z",
          actor: { login: "mattbutlerengineering" },
        },
      ],
      now: nowMs,
    });

    expect(result.stale).toEqual([4670]);
  });

  it("reports how many open candidates it considered, distinct from how many were stale (#5816 acceptance: an empty result must be distinguishable from a run that measured nothing)", async () => {
    const deps = makeDeps([
      makeIssue({ number: 1, createdAt: at(1 * DAY) }),
      makeIssue({ number: 2, createdAt: at(30 * DAY) }),
    ]);
    const result = await runStaleHumanBlocked({ ...deps, now: NOW });

    expect(result.considered).toBe(2);
    expect(result.stale).toEqual([2]);
  });

  it("does not fetch the timeline for an excluded-label or closed issue (avoids a wasted network round-trip)", async () => {
    const fetched = [];
    const deps = {
      listOpenIssues: vi.fn(async () => [
        makeIssue({ number: 1, createdAt: at(30 * DAY), labels: [{ name: "vetoed" }] }),
        makeIssue({ number: 2, state: "CLOSED", createdAt: at(30 * DAY) }),
      ]),
      applyLabel: vi.fn(async () => {}),
      fetchTimeline: async (n) => {
        fetched.push(n);
        return [];
      },
    };
    const result = await runStaleHumanBlocked({ ...deps, now: NOW });

    expect(fetched).toEqual([]);
    expect(result.considered).toBe(0);
    expect(result.stale).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// lastHumanTouchAt / daysStale / buildStaleMetricRow — #4274
// ---------------------------------------------------------------------------

describe("lastHumanTouchAt: automation marker (#9428)", () => {
  const issue = (comments) => ({ number: 7715, createdAt: at(60 * DAY), comments });

  it("a human-login comment carrying the marker is not a human touch", () => {
    const comments = [
      {
        author: { login: "mattbutlerengineering" },
        createdAt: at(30 * DAY),
        body: "decision: wait",
      },
      {
        author: { login: "mattbutlerengineering" },
        createdAt: at(2 * DAY),
        body: `${AUTOMATION_MARKER}\nStatus check: still blocked upstream`,
      },
    ];
    expect(lastHumanTouchAt(issue(comments), [])).toBe(at(30 * DAY));
  });

  it("the same login without the marker still counts", () => {
    const comments = [
      { author: { login: "mattbutlerengineering" }, createdAt: at(2 * DAY), body: "go ahead" },
    ];
    expect(lastHumanTouchAt(issue(comments), [])).toBe(at(2 * DAY));
  });

  it("[bot] logins stay excluded", () => {
    const comments = [{ author: { login: "github-actions[bot]" }, createdAt: at(DAY), body: "x" }];
    expect(lastHumanTouchAt(issue(comments), [])).toBe(at(60 * DAY));
  });

  it("isAutomationComment detects the marker anywhere and tolerates non-strings", () => {
    expect(isAutomationComment(`heartbeat\n${AUTOMATION_MARKER}`)).toBe(true);
    expect(isAutomationComment("plain")).toBe(false);
    expect(isAutomationComment(undefined)).toBe(false);
  });
});

describe("lastHumanTouchAt", () => {
  it("ignores a label-only event: an issue whose only post-creation event is `labeled` reports its createdAt", () => {
    // The regression this whole module exists to prevent — a run of this
    // workflow must not move a later run's last_human_touch_at.
    const issue = { number: 3253, createdAt: at(60 * DAY), comments: [] };
    const timeline = [{ event: "labeled", created_at: at(0) }];

    expect(lastHumanTouchAt(issue, timeline)).toBe(new Date(NOW - 60 * DAY).toISOString());
  });

  it("ignores `unlabeled` too", () => {
    const issue = { number: 1, createdAt: at(30 * DAY), comments: [] };
    const timeline = [{ event: "unlabeled", created_at: at(0) }];

    expect(lastHumanTouchAt(issue, timeline)).toBe(new Date(NOW - 30 * DAY).toISOString());
  });

  it("takes the last comment when it is newer than creation", () => {
    const issue = {
      number: 3253,
      createdAt: at(60 * DAY),
      comments: [{ createdAt: at(50 * DAY) }, { createdAt: at(37 * DAY) }],
    };

    expect(lastHumanTouchAt(issue, [])).toBe(new Date(NOW - 37 * DAY).toISOString());
  });

  it("counts a non-label timeline event as a human touch", () => {
    const issue = { number: 1, createdAt: at(60 * DAY), comments: [] };
    const timeline = [
      { event: "labeled", created_at: at(0) },
      { event: "assigned", created_at: at(5 * DAY) },
    ];

    expect(lastHumanTouchAt(issue, timeline)).toBe(new Date(NOW - 5 * DAY).toISOString());
  });

  it("is stable across a second run that only added labels", () => {
    const issue = {
      number: 3253,
      createdAt: at(60 * DAY),
      comments: [{ createdAt: at(37 * DAY) }],
    };
    const firstRun = lastHumanTouchAt(issue, []);
    const secondRun = lastHumanTouchAt(issue, [
      { event: "labeled", created_at: at(0) },
      { event: "labeled", created_at: at(0) },
    ]);

    expect(secondRun).toBe(firstRun);
  });

  it("returns null when nothing is parseable", () => {
    expect(lastHumanTouchAt({ number: 1 }, [])).toBeNull();
    expect(lastHumanTouchAt(null)).toBeNull();
  });

  // -------------------------------------------------------------------------
  // #5083: allowlist, not denylist — a bot cross-reference must NOT reset the
  // clock. This is the #3277 case (59 days idle, reported as 6).
  // -------------------------------------------------------------------------

  it("does not treat a `cross-referenced` event as a human touch (the #3277 bug)", () => {
    const issue = { number: 3277, createdAt: at(60 * DAY), comments: [] };
    const timeline = [{ event: "cross-referenced", created_at: at(0) }];

    expect(lastHumanTouchAt(issue, timeline)).toBe(new Date(NOW - 60 * DAY).toISOString());
  });

  it("counts a real `commented` timeline event as a human touch", () => {
    const issue = { number: 1, createdAt: at(60 * DAY), comments: [] };
    const timeline = [{ event: "commented", created_at: at(0), actor: { login: "a-human" } }];

    expect(lastHumanTouchAt(issue, timeline)).toBe(new Date(NOW).toISOString());
  });

  it.each(["mentioned", "referenced", "subscribed", "connected", "converted_note_to_issue"])(
    "does not treat a `%s` event as a human touch",
    (event) => {
      const issue = { number: 1, createdAt: at(60 * DAY), comments: [] };
      const timeline = [{ event, created_at: at(0) }];

      expect(lastHumanTouchAt(issue, timeline)).toBe(new Date(NOW - 60 * DAY).toISOString());
    }
  );

  it("does not treat a comment authored by github-actions[bot] as a human touch", () => {
    const issue = {
      number: 1,
      createdAt: at(60 * DAY),
      comments: [{ createdAt: at(0), author: { login: "github-actions[bot]" } }],
    };

    expect(lastHumanTouchAt(issue, [])).toBe(new Date(NOW - 60 * DAY).toISOString());
  });

  it("does not treat a comment authored by any other [bot]-suffixed login as a human touch", () => {
    const issue = {
      number: 1,
      createdAt: at(60 * DAY),
      comments: [{ createdAt: at(0), author: { login: "dependabot[bot]" } }],
    };

    expect(lastHumanTouchAt(issue, [])).toBe(new Date(NOW - 60 * DAY).toISOString());
  });

  it("treats a comment authored by a human login as a human touch", () => {
    const issue = {
      number: 1,
      createdAt: at(60 * DAY),
      comments: [{ createdAt: at(0), author: { login: "mattbutlerengineering" } }],
    };

    expect(lastHumanTouchAt(issue, [])).toBe(new Date(NOW).toISOString());
  });

  it("does not treat a `commented` timeline event actor'd by a bot as a human touch", () => {
    const issue = { number: 1, createdAt: at(60 * DAY), comments: [] };
    const timeline = [
      { event: "commented", created_at: at(0), actor: { login: "github-actions[bot]" } },
    ];

    expect(lastHumanTouchAt(issue, timeline)).toBe(new Date(NOW - 60 * DAY).toISOString());
  });
});

describe("HUMAN_TOUCH_EVENTS", () => {
  it("is the allowlist of genuine human-engagement timeline event types", () => {
    expect(HUMAN_TOUCH_EVENTS).toEqual([
      "commented",
      "assigned",
      "unassigned",
      "closed",
      "reopened",
      "renamed",
      "milestoned",
      "demilestoned",
      "marked_as_duplicate",
    ]);
  });

  it.each([
    "cross-referenced",
    "mentioned",
    "referenced",
    "subscribed",
    "labeled",
    "unlabeled",
    "connected",
    "converted_note_to_issue",
  ])("deliberately excludes %s", (event) => {
    expect(HUMAN_TOUCH_EVENTS).not.toContain(event);
  });
});

describe("daysStale", () => {
  it("floors to whole days", () => {
    expect(daysStale(at(37 * DAY + 3600_000), NOW)).toBe(37);
  });

  it("is 0, never negative, for a future timestamp", () => {
    expect(daysStale(new Date(NOW + DAY).toISOString(), NOW)).toBe(0);
  });

  it("returns null for a missing or malformed timestamp", () => {
    expect(daysStale(null, NOW)).toBeNull();
    expect(daysStale("not-a-date", NOW)).toBeNull();
  });
});

describe("buildStaleMetricRow", () => {
  it("records issue, last human touch, days stale, detection time and whether this run labeled it", () => {
    const issue = {
      number: 3253,
      createdAt: at(60 * DAY),
      comments: [{ createdAt: at(37 * DAY) }],
    };

    expect(
      buildStaleMetricRow({
        issue,
        timelineEvents: [{ event: "labeled", created_at: at(0) }],
        nowMs: NOW,
        labeled: true,
      })
    ).toEqual({
      issue: 3253,
      last_human_touch_at: new Date(NOW - 37 * DAY).toISOString(),
      days_stale: 37,
      detected_at: new Date(NOW).toISOString(),
      labeled: true,
    });
  });
});

// ---------------------------------------------------------------------------
// runStaleHumanBlocked — metrics recording (#4274)
// ---------------------------------------------------------------------------

describe("runStaleHumanBlocked metrics", () => {
  it("records the row BEFORE the label write that would destroy the measurement", async () => {
    const order = [];
    const issue = makeIssue({ number: 3253, createdAt: at(60 * DAY), comments: [] });

    await runStaleHumanBlocked({
      listOpenIssues: async () => [issue],
      applyLabel: async (n) => order.push(`label:${n}`),
      recordMetric: async (row) => order.push(`metric:${row.issue ?? "pass"}`),
      now: NOW,
    });

    // The marker is written LAST, after every per-issue row. If it were
    // hoisted above the loop, a throw mid-loop would leave a fresh marker and
    // no issue rows, and the read side would answer `clean` ("nothing is
    // stale") for a pass that found stale issues and failed to persist them —
    // the #4274 false-all-clear, one step further out.
    expect(order).toEqual(["metric:3253", "label:3253", "metric:pass"]);
  });

  it("records a row for an already-labeled issue too, marked labeled:false", async () => {
    const issue = makeIssue({
      number: 3277,
      createdAt: at(40 * DAY),
      comments: [],
      labels: [{ name: READY_FOR_HUMAN_LABEL }],
    });
    const rows = [];

    const result = await runStaleHumanBlocked({
      listOpenIssues: async () => [issue],
      applyLabel: async () => {
        throw new Error("must not label an issue that already carries it");
      },
      recordMetric: async (row) => rows.push(row),
      now: NOW,
    });

    expect(rows.filter((row) => !row.pass)).toEqual([
      {
        issue: 3277,
        last_human_touch_at: new Date(NOW - 40 * DAY).toISOString(),
        days_stale: 40,
        detected_at: new Date(NOW).toISOString(),
        labeled: false,
      },
    ]);
    expect(result.labeled).toEqual([]);
  });

  it("uses the timeline when one is available, and asks for it exactly once per issue", async () => {
    const fetched = [];
    const rows = [];

    await runStaleHumanBlocked({
      listOpenIssues: async () => [makeIssue({ number: 7, createdAt: at(60 * DAY), comments: [] })],
      applyLabel: async () => {},
      fetchTimeline: async (n) => {
        fetched.push(n);
        return [
          { event: "labeled", created_at: at(0) },
          { event: "cross-referenced", created_at: at(1) }, // must not reset the clock (#5083)
          { event: "assigned", created_at: at(20 * DAY), actor: { login: "a-human" } },
        ];
      },
      recordMetric: async (row) => rows.push(row),
      now: NOW,
    });

    // Fetched exactly once: the same timeline read that gates selection
    // (#5816) is reused to build the metric row, never re-fetched.
    expect(fetched).toEqual([7]);
    expect(rows[0].days_stale).toBe(20);
  });

  it("dry-run writes no metrics and applies no labels", async () => {
    const rows = [];

    const result = await runStaleHumanBlocked({
      listOpenIssues: async () => [makeIssue({ number: 3253, createdAt: at(60 * DAY) })],
      applyLabel: async () => {
        throw new Error("dry-run must not label");
      },
      fetchTimeline: async () => {
        throw new Error("dry-run must not query the timeline");
      },
      recordMetric: async (row) => rows.push(row),
      dryRun: true,
      now: NOW,
    });

    expect(rows).toEqual([]);
    expect(result.labeled).toEqual([]);
    expect(result.recorded).toEqual([]);
    expect(result.stale).toEqual([3253]);
  });

  it("still labels when no metrics recorder is injected (default is a no-op, not a crash)", async () => {
    const labeled = [];

    await runStaleHumanBlocked({
      listOpenIssues: async () => [makeIssue({ number: 1, createdAt: at(60 * DAY) })],
      applyLabel: async (n) => labeled.push(n),
      now: NOW,
    });

    expect(labeled).toEqual([1]);
  });
});

describe("constants", () => {
  it("default threshold is 14 days", () => {
    expect(STALE_THRESHOLD_DAYS).toBe(14);
    expect(STALE_THRESHOLD_MS).toBe(14 * DAY);
  });

  it("excludes the labels that age by design", () => {
    expect(EXCLUDED_LABELS).toEqual([
      "vetoed",
      "deferred",
      "wontfix",
      "tracking",
      "ideation-batch",
    ]);
  });

  it("names the data-branch file in the run summary, not a main path", () => {
    expect(STALE_METRICS_PATH).toBe("stale-human-blocked.jsonl (metrics-data branch)");
  });

  it("treats exactly the label writes as label-only events", () => {
    expect(LABEL_ONLY_EVENTS).toEqual(["labeled", "unlabeled"]);
  });

  it("ISSUE_JSON_FIELDS includes the fields the selection logic reads", () => {
    expect(ISSUE_JSON_FIELDS).toContain("number");
    expect(ISSUE_JSON_FIELDS).toContain("state");
    expect(ISSUE_JSON_FIELDS).toContain("updatedAt");
    expect(ISSUE_JSON_FIELDS).toContain("labels");
  });
});

/**
 * A clean pass wrote nothing at all, so the read side could not tell three
 * quiet weeks from a dead collector (mbe-weekly-retro, 2026-12-07: the newest
 * `detected_at` was 22 days old after the 11-22, 11-29 and 12-06 passes each
 * considered real candidates and found none stale). One marker row per
 * completed pass dates the run itself.
 */
describe("runStaleHumanBlocked — clean-pass marker", () => {
  const makeDeps = (issues) => ({
    listOpenIssues: vi.fn(async () => issues),
    applyLabel: vi.fn(async () => {}),
  });

  it("records a pass marker when no issue is stale", async () => {
    const issues = [makeIssue({ number: 5001, createdAt: at(1 * DAY) })];
    const deps = makeDeps(issues);
    const recordMetric = vi.fn(async () => {});
    const result = await runStaleHumanBlocked({ ...deps, now: NOW, recordMetric });

    expect(result.stale).toEqual([]);
    expect(recordMetric).toHaveBeenCalledTimes(1);
    const row = recordMetric.mock.calls[0][0];
    expect(row.pass).toBe(true);
    expect(row.stale).toBe(0);
    expect(row.considered).toBe(1);
    expect(row.issue).toBeUndefined();
    expect(Date.parse(row.detected_at)).toBe(NOW);
  });

  it("records the marker alongside the stale rows, never instead of them", async () => {
    const issues = [
      makeIssue({ number: 3322, createdAt: at(30 * DAY) }),
      makeIssue({ number: 5001, createdAt: at(1 * DAY) }),
    ];
    const deps = makeDeps(issues);
    const recordMetric = vi.fn(async () => {});
    const result = await runStaleHumanBlocked({ ...deps, now: NOW, recordMetric });

    expect(result.stale).toEqual([3322]);
    const rows = recordMetric.mock.calls.map(([r]) => r);
    expect(rows.filter((r) => r.issue === 3322)).toHaveLength(1);
    const markers = rows.filter((r) => r.pass === true);
    expect(markers).toHaveLength(1);
    expect(markers[0].stale).toBe(1);
    expect(markers[0].considered).toBe(2);
  });

  it("writes no marker on --dry-run, which is a read", async () => {
    const issues = [makeIssue({ number: 5001, createdAt: at(1 * DAY) })];
    const deps = makeDeps(issues);
    const recordMetric = vi.fn(async () => {});
    await runStaleHumanBlocked({ ...deps, now: NOW, recordMetric, dryRun: true });

    expect(recordMetric).not.toHaveBeenCalled();
  });
});
