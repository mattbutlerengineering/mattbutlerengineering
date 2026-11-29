/**
 * #10425: gate daily-site-audit issues at intake. The four fixtures are the real
 * bodies of #10394, #10395, #10396 and #10421 (all non-defects), copied verbatim.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import {
  analyze,
  extractClaims,
  extractPagePath,
  fetchPageSource,
  findAbsent,
  findPageChunks,
  findRelated,
  hasMarker,
  matchByDesign,
  issueListQueries,
  renderComment,
  shouldSkip,
} from "../audit-intake.mjs";

const MARK = "Found by the daily site audit (goal: daily-mattbutlerengineering-com-audit).";

const I10394 = {
  number: 10394,
  title: "/ai-health snapshot values STILL frozen at Nov 23 (follow-up to #9957)",
  body: `## Follow-up to #9957 (closed 2026-11-27 as completed) and #9813 / #9543

Daily audit, Sat 2026-11-28 ~09:50 PST.

## What changed since #9957
- /ai-health header advanced again: now reads "As of November 28, 2026 at 4:45 AM UTC" / "Last successful run November 28, 2026 at 4:45 AM UTC" (was Nov 27).

## Still stale
- **Snapshot values are still frozen at Nov 23**: PRs Merged (30d) **67, unchanged** from Nov 25, 26 and 27. Issues Ready 4, also "Snapshot as of 2026-11-23 (updates weekly)".

${MARK}`,
};

const I10395 = {
  number: 10395,
  title: "Newest /shipped card STILL has no Live badge (follow-up to #9959)",
  body: `## Follow-up to #9959 (closed 2026-11-27 as completed) and #9818

Daily audit, Sat 2026-11-28 ~09:50 PST. On the live /shipped page:

- The newest card, Nov 25 — "Widen mutation pilot to services/reservations" (#9599, 6 PRs, PR #9597) — **still shows no "Live" badge** in the rendered list.
- The second-newest card, also Nov 25 — "Rialto catalog widening" (#9524, 6 PRs, PR #9523) — **does** show the Live badge.

${MARK}`,
};

const I10396 = {
  number: 10396,
  title: "/metrics Queue Efficiency section has disappeared entirely",
  body: `## Found by daily audit, Sat 2026-11-28 ~09:50 PST

On the live /metrics page, the **Queue Efficiency section is gone entirely** — no such section or heading appears anywhere on the rendered page (full-page search).

## Yesterday (Nov 27)
Queue Efficiency rendered with 60 rows: 40 measured, 20 "No data".

${MARK}`,
};

const I10421 = {
  number: 10421,
  title: "/acmm role cards and history section have disappeared",
  body: `## Found by daily audit, Sat 2026-11-28 ~09:50 PST

On the live /acmm page, the **role cards and the history section are both gone**.

## Today (Nov 28)
The page contains only the overall card: "Current Level — Level 5 — Optimizing", "November 28, 2026 (weekly) — Scored from 19 sensors. 19/19 passing. No failing criteria." Expanding "Show criteria" reveals only the criteria list.

${MARK}`,
};

const PRIOR = [
  {
    number: 9957,
    title: "/ai-health snapshot values frozen at Nov 23",
    state: "CLOSED",
    closedAt: "2026-11-27T10:00:00Z",
    body: "The /ai-health snapshot values are frozen.",
  },
  {
    number: 9959,
    title: "/shipped newest card has no Live badge",
    state: "CLOSED",
    closedAt: "2026-11-27T10:00:00Z",
    body: "On /shipped the Live badge is missing.",
  },
  {
    number: 9000,
    title: "/ai-health snapshot values frozen (old)",
    state: "CLOSED",
    closedAt: "2026-09-01T00:00:00Z",
    body: "/ai-health snapshot values frozen.",
  },
];

// Page source as the real route chunk holds it: static copy, no runtime data.
const PAGES = {
  "/ai-health": '"Snapshot as of",(updates weekly),"Issues Ready","Queue Efficiency"',
  "/shipped": '"Live","Shipped"',
  "/metrics": '"Agent Performance","History","Top Contributors"',
  "/acmm": '"Current Level","Show criteria"',
};
const deps = {
  fetchPageText: async (p) => PAGES[p] ?? null,
  listIssues: async () => PRIOR,
  now: new Date("2026-11-28T18:00:00Z"),
};

describe("marker and extraction", () => {
  it("detects the marker line only", () => {
    expect(hasMarker(I10396.body)).toBe(true);
    expect(hasMarker("a normal issue")).toBe(false);
    expect(hasMarker(undefined)).toBe(false);
  });

  it("extracts the page path, not dates or slashes in prose", () => {
    expect(extractPagePath(I10394.title)).toBe("/ai-health");
    expect(extractPagePath(I10421.body)).toBe("/acmm");
    expect(extractPagePath("closed #9813 / #9543 on 11/28")).toBeNull();
  });

  it("extracts straight and curly quoted strings and section names", () => {
    expect(extractClaims('says "Scored from 19 sensors" and “Show criteria”')).toEqual([
      "Scored from 19 sensors",
      "Show criteria",
    ]);
    expect(extractClaims("the **Queue Efficiency section is gone")).toEqual(["Queue Efficiency"]);
    expect(extractClaims('"12"')).toEqual([]);
  });

  it("reports only claims absent from the page, ignoring case and whitespace", () => {
    expect(findAbsent(["Live", "scored  from 19 sensors"], 'x "live" y')).toEqual([
      "scored  from 19 sensors",
    ]);
  });

  it("decodes HTML entities once, never twice", () => {
    // "&amp;quot;" is the literal text "&quot;", not a double quote.
    expect(findAbsent(['say "hi"'], "say &amp;quot;hi&amp;quot;")).toEqual(['say "hi"']);
    expect(findAbsent(["Tom & Jerry"], "Tom &amp; Jerry")).toEqual([]);
  });
});

describe("page chunk discovery", () => {
  const entry =
    'import("./assets/AiHealthPage-DNJJei7Q.js");"assets/ShippedIndexPage-CGSqISgw.js";"assets/ShippedVideo-Dd6DvMdP.js";"assets/MetricsPage-Ci5zxuLB.js"';
  it("maps a path to its route chunk", () => {
    expect(findPageChunks(entry, "/ai-health")).toEqual(["assets/AiHealthPage-DNJJei7Q.js"]);
    expect(findPageChunks(entry, "/shipped")).toEqual(["assets/ShippedIndexPage-CGSqISgw.js"]);
    expect(findPageChunks(entry, "/nope")).toEqual([]);
  });

  it("fetches html, entry bundle and chunk; null when no chunk is named", async () => {
    const files = {
      "https://mattbutlerengineering.com/metrics":
        '<script src="/assets/index-Abc12345.js"></script>',
      "https://mattbutlerengineering.com/assets/index-Abc12345.js":
        'x"assets/MetricsPage-Ci5zxuLB.js"',
      "https://mattbutlerengineering.com/assets/MetricsPage-Ci5zxuLB.js": "Agent Performance",
    };
    const get = async (u) => files[u];
    expect(await fetchPageSource("/metrics", get)).toContain("Agent Performance");
    expect(
      await fetchPageSource("/other", async (u) =>
        u.endsWith("/other") ? files["https://mattbutlerengineering.com/metrics"] : files[u]
      )
    ).toBeNull();
  });
});

describe("related issues", () => {
  it("lists referenced issues and same-page recent matches, not old or self", () => {
    const hits = findRelated({ ...I10394, path: "/ai-health" }, [...PRIOR, I10394], deps.now);
    expect(hits.map((h) => h.number)).toEqual([9957]);
  });

  it("matches a same-page issue by claim words without an explicit reference", () => {
    const hits = findRelated(
      {
        number: 1,
        title: "/shipped Live badge missing on newest card",
        body: "The newest card shows no badge; Live is missing on /shipped.",
        path: "/shipped",
      },
      PRIOR,
      deps.now
    );
    expect(hits.map((h) => h.number)).toEqual([9959]);
  });

  it("ignores an issue that names the path only in its body", () => {
    const bodyOnly = {
      number: 7,
      title: "Tracker for intake checks",
      state: "OPEN",
      body: "/shipped Live badge missing newest card badge shows",
    };
    const hits = findRelated(
      {
        number: 1,
        title: "/shipped Live badge missing on newest card",
        body: "The newest card shows no badge; Live is missing on /shipped.",
        path: "/shipped",
      },
      [bodyOnly],
      deps.now
    );
    expect(hits).toEqual([]);
  });
});

describe("by-design rules", () => {
  it("flags the Live badge and the weekly snapshot, nothing else", () => {
    expect(matchByDesign("/shipped", `${I10395.title} ${I10395.body}`).map((r) => r.id)).toEqual([
      "shipped-live-badge",
    ]);
    expect(matchByDesign("/ai-health", `${I10394.title} ${I10394.body}`).map((r) => r.id)).toEqual([
      "ai-health-weekly-snapshot",
    ]);
    expect(matchByDesign("/metrics", I10396.body)).toEqual([]);
  });
});

describe("backtest: each non-defect fixture is flagged", () => {
  it.each([
    ["#10394", I10394, "by-design"],
    ["#10395", I10395, "by-design"],
    ["#10396", I10396, "absent"],
    ["#10421", I10421, "absent"],
  ])("%s", async (_n, issue, kind) => {
    const r = await analyze(issue, deps);
    expect(r.failed).toBe(true);
    if (kind === "absent") expect(r.absent.length).toBeGreaterThan(0);
    else expect(r.byDesign.length).toBeGreaterThan(0);
  });

  it("#10421: names 'Scored from 19 sensors' as absent", async () => {
    const r = await analyze(I10421, deps);
    expect(r.absent.some((s) => s.includes("Scored from 19 sensors"))).toBe(true);
  });

  it("#10396: flags Queue Efficiency as absent from /metrics", async () => {
    const r = await analyze(I10396, deps);
    expect(r.absent).toContain("Queue Efficiency");
  });

  it("#10394 and #10395 also list #9957 and #9959", async () => {
    expect((await analyze(I10394, deps)).related.map((x) => x.number)).toContain(9957);
    expect((await analyze(I10395, deps)).related.map((x) => x.number)).toContain(9959);
  });
});

describe("analyze edge cases", () => {
  const clean = {
    number: 5,
    title: "/metrics Test count mismatch",
    body: `On /metrics the "Agent Performance" panel shows 0.\n\n${MARK}`,
  };

  it("passes a clean issue", async () => {
    const r = await analyze(clean, deps);
    expect(r.failed).toBe(false);
    expect(renderComment(r)).toContain("No problems found");
  });

  it("does not fail on a live-fetch error; says so", async () => {
    const r = await analyze(clean, {
      ...deps,
      fetchPageText: async () => {
        throw new Error("boom");
      },
    });
    expect(r.failed).toBe(false);
    expect(r.liveStatus).toBe("unreachable");
    expect(renderComment(r)).toContain("boom");
  });

  it("does not fail when no chunk is located", async () => {
    const r = await analyze(clean, { ...deps, fetchPageText: async () => null });
    expect(r.liveStatus).toBe("unlocated");
    expect(r.failed).toBe(false);
  });

  it("notes a missing path", async () => {
    const r = await analyze({ number: 6, title: "Something", body: MARK }, deps);
    expect(r.liveStatus).toBe("skipped");
  });

  it("renders findings and the label notice", async () => {
    const text = renderComment(await analyze(I10394, deps));
    expect(text).toContain("<!-- audit-intake -->");
    expect(text).toContain("#9957");
    expect(text).toContain("needs-evidence");
  });
});

describe("workflow concurrency (#10468)", () => {
  const yml = readFileSync(
    new URL("../../.github/workflows/audit-intake.yml", import.meta.url),
    "utf8"
  );
  it("has no workflow-level concurrency, so skipped runs cannot cancel an effective one", () => {
    expect(yml).not.toMatch(/^concurrency:/m);
  });
  it("keeps the per-issue concurrency group on the job", () => {
    expect(yml).toMatch(
      /^ {4}concurrency:\n {6}group: audit-intake-\$\{\{ github\.event\.issue\.number \}\}\n {6}cancel-in-progress: false/m
    );
  });
});

describe("review fixes (#10455)", () => {
  const now = new Date("2026-11-28T18:00:00Z");
  it("skips when needs-evidence is already on the issue, so a restored ready sticks", () => {
    expect(shouldSkip({ labels: ["needs-evidence", "ready"], comments: [] })).toBe(true);
  });
  it("skips when the intake comment already exists", () => {
    expect(shouldSkip({ labels: ["ready"], comments: ["x", "<!-- audit-intake -->\n## y"] })).toBe(
      true
    );
  });
  it("does not skip a fresh issue", () => {
    expect(shouldSkip({ labels: ["ready"], comments: ["hi"] })).toBe(false);
  });
  it("lists an old closed reference as context but does not fail on it", async () => {
    const issue = { number: 5, title: "/metrics Test count", body: `see #9000\n\n${MARK}` };
    const r = await analyze(issue, { ...deps, now });
    expect(r.related.map((x) => x.number)).toEqual([9000]);
    expect(r.related[0].counted).toBe(false);
    expect(r.failed).toBe(false);
  });
  it("still counts a referenced issue closed inside the window", async () => {
    const issue = { number: 5, title: "/metrics Test count", body: `see #9957\n\n${MARK}` };
    const r = await analyze(issue, { ...deps, now });
    expect(r.failed).toBe(true);
  });
  it("queries open issues plus closed since the cutoff, not a fixed newest-300", () => {
    const q = issueListQueries(now);
    expect(q).toHaveLength(2);
    expect(q[0]).toEqual(expect.arrayContaining(["--state", "open"]));
    expect(q[1]).toEqual(
      expect.arrayContaining(["--state", "closed", "--search", "closed:>=2026-10-29"])
    );
    expect(q.flat()).not.toContain("300");
  });
});
