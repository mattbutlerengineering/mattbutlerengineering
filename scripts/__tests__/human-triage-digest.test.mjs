import { describe, it, expect } from "vitest";
import {
  BUCKETS,
  classifyHumanItem,
  extractLatestStaleAges,
  extractOneLineAsk,
  groupHumanBacklog,
  parseCliArgs,
  parseStaleJsonl,
  renderHumanTriageDigest,
} from "../human-triage-digest.mjs";

const makeIssue = (overrides = {}) => ({
  number: 100,
  title: "Sample human issue",
  body: "Action required: confirm rollout",
  url: "https://github.com/mattbutlerengineering/mattbutlerengineering/issues/100",
  labels: ["ready-for-human"],
  createdAt: "2026-11-01T00:00:00Z",
  updatedAt: "2026-12-19T00:00:00Z",
  ...overrides,
});

const makePr = (overrides = {}) => ({
  number: 200,
  title: "chore(ci): update workflow permissions",
  body: "Needs Owner review for workflow diff.",
  url: "https://github.com/mattbutlerengineering/mattbutlerengineering/pull/200",
  labels: ["needs-review"],
  isPullRequest: true,
  createdAt: "2026-12-10T00:00:00Z",
  updatedAt: "2026-12-19T00:00:00Z",
  ...overrides,
});

describe("classifyHumanItem", () => {
  it("classifies PRs into held-pr regardless of topic keywords", () => {
    expect(classifyHumanItem(makePr({ title: "fix(ci): branch protection settings" }))).toBe(
      "held-pr"
    );
    expect(
      classifyHumanItem({
        number: 201,
        title: "docs: update CLAUDE.md",
        pull_request: { url: "https://api.github.com/..." },
      })
    ).toBe("held-pr");
  });

  it("classifies settings/ops issues", () => {
    expect(
      classifyHumanItem(makeIssue({ title: "Enable GitHub branch protection ruleset on main" }))
    ).toBe("settings-ops");
    expect(
      classifyHumanItem(makeIssue({ title: "Configure Auth0 callback URL in DigitalOcean" }))
    ).toBe("settings-ops");
  });

  it("classifies product-decision issues", () => {
    expect(
      classifyHumanItem(makeIssue({ title: "Product go/no-go: SMS waitlist notifications" }))
    ).toBe("product-decision");
    expect(
      classifyHumanItem(makeIssue({ title: "ADR-042 design decision needed for deposits" }))
    ).toBe("product-decision");
  });

  it("classifies local-run issues", () => {
    expect(
      classifyHumanItem(makeIssue({ title: "Run local RemoteTrigger sync for mbe-evening" }))
    ).toBe("local-run");
    expect(
      classifyHumanItem(makeIssue({ title: "Rotate Stripe API key credentials on local machine" }))
    ).toBe("local-run");
  });

  it("classifies policy-guardrail issues", () => {
    expect(
      classifyHumanItem(
        makeIssue({ title: "Policy exception: allow reviewed-merge on docs/routines/**" })
      )
    ).toBe("policy-guardrail");
    expect(
      classifyHumanItem(
        makeIssue({ title: "Review guardrail ratchet in .github/workflows/ci.yml" })
      )
    ).toBe("policy-guardrail");
    expect(
      classifyHumanItem(makeIssue({ title: "Update .github/workflows/release.yml", body: "" }))
    ).toBe("policy-guardrail");
  });

  it("classifies soak-gate issues", () => {
    expect(classifyHumanItem(makeIssue({ title: "7-day soak gate for tier-1 auto-merge" }))).toBe(
      "soak-gate"
    );
    expect(
      classifyHumanItem(
        makeIssue({
          title: "Check canary bake period",
          body: "Verify 14-day observation window before graduating.",
        })
      )
    ).toBe("soak-gate");
  });

  it("falls back to body matching when title is generic", () => {
    expect(
      classifyHumanItem(
        makeIssue({
          title: "Follow up on #9999",
          body: "Needs a local run with OAuth credentials to complete.",
        })
      )
    ).toBe("local-run");
  });

  it("classifies unmatched issues as other", () => {
    expect(
      classifyHumanItem(
        makeIssue({ title: "General follow-up note", body: "Please take a quick look." })
      )
    ).toBe("other");
  });

  it("prioritizes title signal over incidental body keywords", () => {
    expect(
      classifyHumanItem(
        makeIssue({
          title: "Product decision: deposit refund copy",
          body: "Mentions settings page in passing.",
        })
      )
    ).toBe("product-decision");
  });
});

describe("extractLatestStaleAges", () => {
  const NOW_MS = Date.parse("2026-12-19T00:00:00Z");

  it("extracts days_stale from the latest detected_at batch only", () => {
    const jsonl = [
      JSON.stringify({ issue: 10, days_stale: 5, detected_at: "2026-12-01T00:00:00Z" }),
      JSON.stringify({ issue: 10, days_stale: 19, detected_at: "2026-12-15T00:00:00Z" }),
      JSON.stringify({ issue: 11, days_stale: 31, detected_at: "2026-12-15T00:00:00Z" }),
      JSON.stringify({
        detected_at: "2026-12-15T00:00:00Z",
        considered: 25,
        stale: 2,
        pass: true,
      }),
    ].join("\n");

    const ages = extractLatestStaleAges(parseStaleJsonl(jsonl), { nowMs: NOW_MS });
    expect(ages.get(10)).toBe(19);
    expect(ages.get(11)).toBe(31);
    expect(ages.size).toBe(2);
  });

  it("returns an empty map when the latest batch is a clean pass marker", () => {
    const rows = [
      { issue: 10, days_stale: 19, detected_at: "2026-12-08T00:00:00Z" },
      { detected_at: "2026-12-15T00:00:00Z", considered: 25, stale: 0, pass: true },
    ];
    const ages = extractLatestStaleAges(rows, { nowMs: NOW_MS });
    expect(ages.size).toBe(0);
  });

  it("returns an empty map when the latest batch is older than the 9-day freshness window", () => {
    const rows = [
      { issue: 10, days_stale: 19, detected_at: "2026-12-01T00:00:00Z" },
      { issue: 11, days_stale: 31, detected_at: "2026-12-01T00:00:00Z" },
    ];
    const ages = extractLatestStaleAges(rows, { nowMs: NOW_MS });
    expect(ages.size).toBe(0);
  });
});

describe("extractOneLineAsk", () => {
  it("extracts an explicit Ask / Action required line", () => {
    const body =
      "Tracking: #12861\n\n## Context\nBackground\n\nAction required: flip the Auth0 flag\n";
    expect(extractOneLineAsk({ title: "Fallback", body })).toBe("flip the Auth0 flag");
  });

  it("skips metadata lines and headings to find the first substantive line", () => {
    const body =
      "Tracking: #12861\nDepends on: #12000\n# Heading\nApprove the rollout plan.\nMore details.";
    expect(extractOneLineAsk({ title: "Fallback", body })).toBe("Approve the rollout plan.");
  });

  it("falls back to title when body is empty", () => {
    expect(extractOneLineAsk({ title: "Approve DNS record", body: "" })).toBe("Approve DNS record");
  });
});

describe("groupHumanBacklog", () => {
  it("groups issues and PRs, merges stale-human-blocked days_stale, and never sorts by updatedAt", () => {
    const issues = [
      makeIssue({
        number: 301,
        title: "Configure DNS settings",
        createdAt: "2026-12-01T00:00:00Z",
        updatedAt: "2026-12-01T00:00:00Z", // oldest updatedAt, but lower days_stale
      }),
      makeIssue({
        number: 302,
        title: "Configure Sentry settings",
        createdAt: "2026-11-20T00:00:00Z",
        updatedAt: "2026-12-19T00:00:00Z", // newest updatedAt (bot touch), highest days_stale
      }),
      makeIssue({
        number: 303,
        title: "Configure Auth0 settings",
        createdAt: "2026-11-10T00:00:00Z",
        updatedAt: "2026-11-10T00:00:00Z", // unknown days_stale -> sorted after known days_stale
      }),
    ];
    const prs = [makePr({ number: 401, title: "chore(ci): held PR" })];
    const staleRows = [
      { issue: 301, days_stale: 15, detected_at: "2026-12-15T00:00:00Z" },
      { issue: 302, days_stale: 42, detected_at: "2026-12-15T00:00:00Z" },
    ];

    const grouped = groupHumanBacklog({
      issues,
      prs,
      staleRows,
      nowMs: Date.parse("2026-12-19T00:00:00Z"),
    });
    expect(grouped.total).toBe(4);
    expect(grouped.counts["settings-ops"]).toBe(3);
    expect(grouped.counts["held-pr"]).toBe(1);

    const settingsBucket = grouped.buckets.find((b) => b.key === "settings-ops");
    expect(settingsBucket.items.map((i) => i.number)).toEqual([302, 301, 303]);
    expect(settingsBucket.items.map((i) => i.daysStale)).toEqual([42, 15, null]);
  });

  it("maintains strict weak ordering by sorting known createdAt before missing createdAt", () => {
    const issues = [
      makeIssue({ number: 55, title: "Configure DNS settings", createdAt: undefined }),
      makeIssue({
        number: 60,
        title: "Configure Auth0 settings",
        createdAt: "2026-11-01T00:00:00Z",
      }),
      makeIssue({
        number: 50,
        title: "Configure Sentry settings",
        createdAt: "2026-12-01T00:00:00Z",
      }),
    ];

    const grouped = groupHumanBacklog({ issues });
    const settingsBucket = grouped.buckets.find((b) => b.key === "settings-ops");
    expect(settingsBucket.items.map((i) => i.number)).toEqual([60, 50, 55]);
  });

  it("exposes all seven canonical buckets", () => {
    expect(BUCKETS.map((b) => b.key)).toEqual([
      "settings-ops",
      "product-decision",
      "local-run",
      "policy-guardrail",
      "held-pr",
      "soak-gate",
      "other",
    ]);
  });
});

describe("renderHumanTriageDigest", () => {
  it("renders crisp Markdown with bucket headings, ages, and 1-line asks", () => {
    const grouped = groupHumanBacklog({
      issues: [
        makeIssue({
          number: 501,
          title: "Enable GitHub branch protection ruleset",
          body: "Action required: enable required status check on main",
        }),
      ],
      prs: [
        makePr({
          number: 502,
          title: "fix(ci): update workflow permissions",
          body: "Needs Owner approval to merge workflow edit.",
        }),
      ],
      staleRows: [{ issue: 501, days_stale: 27, detected_at: "2026-12-15T00:00:00Z" }],
      nowMs: Date.parse("2026-12-19T00:00:00Z"),
    });

    const md = renderHumanTriageDigest(grouped, { generatedAt: "2026-12-19" });
    expect(md).toContain("# Human Triage Digest");
    expect(md).toContain("2026-12-19");
    expect(md).toContain("## Settings / Ops (1)");
    expect(md).toContain("[#501]");
    expect(md).toContain("27d stale");
    expect(md).toContain("enable required status check on main");
    expect(md).toContain("## Held PRs (1)");
    expect(md).toContain("[#502]");
    expect(md).toContain("age unknown");
    // Empty buckets are omitted from Markdown output for scannability.
    expect(md).not.toContain("## Soak Gates");
  });

  it("does not duplicate a markdown-formatted title as an ask when body is empty", () => {
    const grouped = groupHumanBacklog({
      issues: [
        makeIssue({
          number: 503,
          title: "Update `.github/workflows/release.yml` trigger",
          body: "",
        }),
      ],
    });
    const md = renderHumanTriageDigest(grouped);
    const itemLine = md.split("\n").find((line) => line.includes("[#503]"));
    expect(itemLine).toBe(
      "- [#503](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/100) (issue, age unknown) — **Update `.github/workflows/release.yml` trigger**"
    );
  });

  it("renders an explicit empty-state message when backlog is empty", () => {
    const grouped = groupHumanBacklog({ issues: [], prs: [] });
    const md = renderHumanTriageDigest(grouped);
    expect(md).toContain("No open");
  });
});

describe("parseCliArgs", () => {
  it("parses valid --update-issue numbers and flags", () => {
    expect(parseCliArgs(["--json", "--update-issue", "12861"])).toMatchObject({
      json: true,
      updateIssue: "12861",
    });
  });

  it("rejects --update-issue with 0, missing value, or non-numeric value", () => {
    expect(() => parseCliArgs(["--update-issue", "0"])).toThrow();
    expect(() => parseCliArgs(["--update-issue"])).toThrow();
    expect(() => parseCliArgs(["--update-issue", "--json"])).toThrow();
    expect(() => parseCliArgs(["--update-issue", "abc"])).toThrow();
  });
});
