import { describe, test, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  filterLivePreviewWorkers,
  PREVIEW_GRACE_HOURS,
  isAllowlisted,
  findOrphanedWorkers,
  findOrphanedDoApps,
  findOrphanedDnsRecords,
  buildReport,
  RESOURCE_AUDIT_TITLE_PATTERN,
  decideOrphanCountRefresh,
  refreshTrackedCount,
  refreshReopenedIssue,
  extractZoneId,
} from "../resource-audit.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));

describe("isAllowlisted", () => {
  test("matches a string entry by exact name", () => {
    const allowlist = { workers: ["legacy-worker"] };
    expect(isAllowlisted({ name: "legacy-worker" }, "workers", allowlist)).toBe(true);
  });

  test("matches an object entry by name when no type is specified", () => {
    const allowlist = { digitalocean_apps: [{ name: "sandbox-app" }] };
    expect(isAllowlisted({ name: "sandbox-app" }, "digitalocean_apps", allowlist)).toBe(true);
  });

  test("boundary: name matches but explicit type differs — not allowlisted", () => {
    const allowlist = { dns_records: [{ name: "www", type: "CNAME" }] };
    expect(isAllowlisted({ name: "www", type: "A" }, "dns_records", allowlist)).toBe(false);
  });

  test("returns false when no entry matches the name", () => {
    const allowlist = { workers: ["other-worker"] };
    expect(isAllowlisted({ name: "legacy-worker" }, "workers", allowlist)).toBe(false);
  });

  test("boundary: category missing from allowlist — treated as empty list", () => {
    const allowlist = {};
    expect(isAllowlisted({ name: "anything" }, "workers", allowlist)).toBe(false);
  });
});

describe("findOrphanedWorkers", () => {
  const allowlist = { workers: ["allowlisted-worker"] };

  test("excludes workers known from code", () => {
    const known = new Set(["known-worker"]);
    const result = findOrphanedWorkers(["known-worker"], known, allowlist);
    expect(result).toEqual([]);
  });

  test("excludes allowlisted workers", () => {
    const known = new Set();
    const result = findOrphanedWorkers(["allowlisted-worker"], known, allowlist);
    expect(result).toEqual([]);
  });

  test("flags a worker as orphaned when unknown and not allowlisted", () => {
    const known = new Set();
    const result = findOrphanedWorkers(["mystery-worker"], known, allowlist);
    expect(result).toEqual(["mystery-worker"]);
  });
});

describe("findOrphanedDoApps", () => {
  const allowlist = { digitalocean_apps: [{ name: "allowlisted-app" }] };

  test("excludes apps known from code", () => {
    const known = new Set(["known-app"]);
    const result = findOrphanedDoApps([{ id: "1", name: "known-app" }], known, allowlist);
    expect(result).toEqual([]);
  });

  test("excludes allowlisted apps", () => {
    const known = new Set();
    const result = findOrphanedDoApps([{ id: "2", name: "allowlisted-app" }], known, allowlist);
    expect(result).toEqual([]);
  });

  test("flags an app as orphaned when unknown and not allowlisted", () => {
    const known = new Set();
    const result = findOrphanedDoApps([{ id: "3", name: "mystery-app" }], known, allowlist);
    expect(result).toEqual([{ id: "3", name: "mystery-app" }]);
  });
});

describe("findOrphanedDnsRecords", () => {
  const domain = "example.com";
  const allowlist = { dns_records: [] };

  test("excludes a live record matching a known record by normalized name + type", () => {
    const known = [{ name: "www", type: "A" }];
    const live = [{ id: "1", name: "www.example.com", type: "A", content: "1.2.3.4" }];
    expect(findOrphanedDnsRecords(live, known, allowlist, domain)).toEqual([]);
  });

  test("boundary: same normalized name but different type is still orphaned", () => {
    const known = [{ name: "www", type: "CNAME" }];
    const live = [{ id: "1", name: "www.example.com", type: "A", content: "1.2.3.4" }];
    const result = findOrphanedDnsRecords(live, known, allowlist, domain);
    expect(result).toEqual(live);
  });

  test("normalizes the root domain to '@' before comparing", () => {
    const known = [{ name: "@", type: "A" }];
    const live = [{ id: "1", name: "example.com", type: "A", content: "1.2.3.4" }];
    expect(findOrphanedDnsRecords(live, known, allowlist, domain)).toEqual([]);
  });

  test("excludes an allowlisted record even when not known", () => {
    const known = [];
    const live = [{ id: "1", name: "staging.example.com", type: "A", content: "1.2.3.4" }];
    const withAllowlist = { dns_records: [{ name: "staging", type: "A" }] };
    expect(findOrphanedDnsRecords(live, known, withAllowlist, domain)).toEqual([]);
  });
});

describe("findOrphanedDnsRecords: content_prefix allowlist rule (#4670)", () => {
  const domain = "example.com";
  const allowlist = {
    dns_records: [
      {
        name: "@",
        type: "TXT",
        content_prefix: "google-site-verification=abc123",
        reason: "Search Console ownership",
      },
    ],
  };
  const txt = (id, content) => ({ id, name: "example.com", type: "TXT", content });

  test("a listed google-site-verification record is not reported (quoted, as CF returns it)", () => {
    const live = [txt("1", '"google-site-verification=abc123"')];
    expect(findOrphanedDnsRecords(live, [], allowlist, domain)).toEqual([]);
  });

  test("a listed record is not reported when CF returns it unquoted", () => {
    const live = [txt("1", "google-site-verification=abc123")];
    expect(findOrphanedDnsRecords(live, [], allowlist, domain)).toEqual([]);
  });

  test("an unlisted TXT record at the same name is still reported", () => {
    const live = [
      txt("1", '"google-site-verification=abc123"'),
      txt("2", '"google-site-verification=other"'),
      txt("3", '"v=spf1 include:example.net ~all"'),
    ];
    expect(findOrphanedDnsRecords(live, [], allowlist, domain).map((r) => r.id)).toEqual([
      "2",
      "3",
    ]);
  });

  test("a content_prefix entry never matches a record with no content", () => {
    const live = [{ id: "1", name: "example.com", type: "TXT" }];
    expect(findOrphanedDnsRecords(live, [], allowlist, domain)).toEqual(live);
  });
});

describe("shipped allowlist keeps the three Search Console TXT records (#4670)", () => {
  const allowlist = JSON.parse(
    readFileSync(resolve(__dirname, "../../infrastructure/resource-allowlist.json"), "utf-8")
  );
  const listed = [
    "google-site-verification=Bt5eYOAykUoNGjjC0nw4U7wqEVBOtp8HEHK31hakgIs",
    "google-site-verification=odAkQH3VUU0JwbHrZ8dvh7z2m90NaXpewhDiXTFHeSk",
    "google-site-verification=voHsKalbUsOplXRz1fjME5Dpw8sdFKnMK4ju_IG3aho",
  ];
  const root = (content) => ({
    id: "x",
    name: "mattbutlerengineering.com",
    type: "TXT",
    content,
  });

  test.each(listed)("%s is allowlisted", (value) => {
    expect(
      findOrphanedDnsRecords([root(`"${value}"`)], [], allowlist, "mattbutlerengineering.com")
    ).toEqual([]);
  });

  test("a different root TXT record is still reported", () => {
    const stray = root('"google-site-verification=notOurs"');
    expect(findOrphanedDnsRecords([stray], [], allowlist, "mattbutlerengineering.com")).toEqual([
      stray,
    ]);
  });
});

describe("filterLivePreviewWorkers (#4670)", () => {
  const now = Date.parse("2026-12-12T19:00:00Z");
  const hoursAgo = (h) => new Date(now - h * 3_600_000).toISOString();

  test("a preview of an open PR is not an orphan", () => {
    const prInfo = new Map([[11789, { state: "OPEN" }]]);
    expect(filterLivePreviewWorkers(["mbe-preview-11789-marketing"], prInfo, now)).toEqual([]);
  });

  test("a preview of a PR closed inside the grace window is not an orphan yet", () => {
    const prInfo = new Map([[11833, { state: "MERGED", closedAt: hoursAgo(2) }]]);
    expect(filterLivePreviewWorkers(["mbe-preview-11833-hospitality"], prInfo, now)).toEqual([]);
  });

  test("a preview of a PR closed past the grace window is still an orphan", () => {
    const prInfo = new Map([
      [11833, { state: "MERGED", closedAt: hoursAgo(PREVIEW_GRACE_HOURS + 1) }],
    ]);
    expect(filterLivePreviewWorkers(["mbe-preview-11833-hospitality"], prInfo, now)).toEqual([
      "mbe-preview-11833-hospitality",
    ]);
  });

  test("fails closed: unknown PR state or unparsable closedAt stays an orphan", () => {
    const prInfo = new Map([[2, { state: "CLOSED", closedAt: "garbage" }]]);
    const names = ["mbe-preview-1-marketing", "mbe-preview-2-marketing"];
    expect(filterLivePreviewWorkers(names, prInfo, now)).toEqual(names);
  });

  test("non-preview workers pass through untouched", () => {
    expect(filterLivePreviewWorkers(["mystery-worker"], new Map(), now)).toEqual([
      "mystery-worker",
    ]);
  });
});

describe("buildReport", () => {
  test("boundary: returns null when nothing is orphaned", () => {
    expect(buildReport([], [], [])).toBeNull();
  });

  test("includes only the sections for categories with orphans", () => {
    const report = buildReport(["orphan-worker"], [], []);
    expect(report.title).toBe("Orphaned resources found (1)");
    // The count is returned as a field, not only interpolated into the title —
    // the refresh path compares numbers and must not re-parse its own prose.
    expect(report.totalOrphaned).toBe(1);
    expect(report.body).toContain("### Cloudflare Workers (1)");
    expect(report.body).not.toContain("### DigitalOcean Apps");
    expect(report.body).not.toContain("### Cloudflare DNS Records");
  });

  test("aggregates the total count across all categories", () => {
    const report = buildReport(
      ["orphan-worker"],
      [{ id: "1", name: "orphan-app" }],
      [{ id: "2", name: "orphan.example.com", type: "A", content: "1.2.3.4" }]
    );
    expect(report.title).toBe("Orphaned resources found (3)");
  });
});

// ---------------------------------------------------------------------------
// RESOURCE_AUDIT_TITLE_PATTERN — the #3775 dedupe match handed to
// fileIssueViaGhClient. The title carries a varying count, so the match is a
// fixed-prefix one regardless of count.
// ---------------------------------------------------------------------------

describe("RESOURCE_AUDIT_TITLE_PATTERN", () => {
  test("matches a prior resource-audit issue by title prefix, regardless of count", () => {
    expect(RESOURCE_AUDIT_TITLE_PATTERN.test("Orphaned resources found (2)")).toBe(true);
    expect(RESOURCE_AUDIT_TITLE_PATTERN.test("Orphaned resources found (5)")).toBe(true);
  });

  test("does not match an unrelated title", () => {
    expect(RESOURCE_AUDIT_TITLE_PATTERN.test("unrelated issue")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// extractZoneId — resolves the CF zone ID for the audited domain from the
// CF `/zones?name=` response, replacing a `CLOUDFLARE_ZONE_ID` secret that
// was never provisioned (see .claude/rules/gotchas.md and docs/SECRETS.md,
// where every other consumer authenticates via MBE_CLOUDFLARE_API_TOKEN and
// none needs a zone-id secret — Pulumi derives it from non-secret config).
// ---------------------------------------------------------------------------

describe("extractZoneId", () => {
  test("finds the zone matching the domain", () => {
    const zones = [{ id: "zone-1", name: "example.com" }];
    expect(extractZoneId(zones, "example.com")).toBe("zone-1");
  });

  test("returns null when no zone matches the domain", () => {
    const zones = [{ id: "zone-1", name: "other.com" }];
    expect(extractZoneId(zones, "example.com")).toBeNull();
  });

  test("boundary: empty or nullish zones list returns null", () => {
    expect(extractZoneId([], "example.com")).toBeNull();
    expect(extractZoneId(null, "example.com")).toBeNull();
  });
});

/**
 * The dedupe added in #3775 stopped the weekly audit filing a fresh issue
 * every run — and, unintentionally, stopped it saying anything at all. The
 * open tracker (#4670) was filed on 2026-08-29 reading `Orphaned resources
 * found (165)`; on 2026-09-19 the audit measured 199 and logged
 * `Skipping — issue #4670 already tracks this`, leaving the title, the body
 * and every number a triager reads three weeks and 34 resources stale.
 *
 * A count that only moves in the run log is not tracked. These cases pin the
 * decision, including the deliberate silence when nothing changed — the audit
 * writes to the issue it measures, so a weekly no-op comment would bump
 * `updatedAt` and destroy it as a staleness signal (gotchas § Metrics /
 * staleness detection).
 */
describe("decideOrphanCountRefresh", () => {
  test("refreshes when the tracked count has grown — the real #4670 case", () => {
    expect(
      decideOrphanCountRefresh({
        priorTitle: "Orphaned resources found (165)",
        currentCount: 199,
      })
    ).toEqual({ action: "refresh", from: 165, to: 199 });
  });

  test("refreshes when the count has shrunk, so cleanup progress is visible too", () => {
    expect(
      decideOrphanCountRefresh({ priorTitle: "Orphaned resources found (199)", currentCount: 12 })
    ).toEqual({ action: "refresh", from: 199, to: 12 });
  });

  test("stays silent when the count is unchanged, leaving updatedAt honest", () => {
    expect(
      decideOrphanCountRefresh({ priorTitle: "Orphaned resources found (199)", currentCount: 199 })
    ).toEqual({ action: "none" });
  });

  test("refreshes when the prior title carries no parsable count", () => {
    expect(
      decideOrphanCountRefresh({ priorTitle: "Orphaned resources found", currentCount: 7 })
    ).toEqual({ action: "refresh", from: null, to: 7 });
  });

  test("refreshes on a missing prior title rather than assuming it matches", () => {
    expect(decideOrphanCountRefresh({ priorTitle: undefined, currentCount: 0 })).toEqual({
      action: "refresh",
      from: null,
      to: 0,
    });
  });
});

/**
 * The decision above is only worth having if something acts on it. This is the
 * seam where a correct decision could still reach nobody — the exact shape of
 * the defect being fixed, where `fileIssue()` returned `skip` and the branch
 * that received it did nothing but `console.log`.
 */
describe("refreshTrackedCount", () => {
  function fakeGhClient() {
    const calls = { edit: [], comment: [] };
    return {
      calls,
      issue: {
        edit: (number, args) => calls.edit.push([number, args]),
        comment: (number, body) => calls.comment.push([number, body]),
      },
    };
  }

  test("edits the issue and comments the delta when the count moved", () => {
    const gh = fakeGhClient();
    refreshTrackedCount(
      gh,
      4670,
      "Orphaned resources found (165)",
      "Orphaned resources found (199)",
      "body",
      199
    );

    expect(gh.calls.edit).toEqual([
      [4670, ["--title", "Orphaned resources found (199)", "--body", "body"]],
    ]);
    expect(gh.calls.comment).toHaveLength(1);
    expect(gh.calls.comment[0][0]).toBe(4670);
    expect(gh.calls.comment[0][1]).toContain("**199**");
    expect(gh.calls.comment[0][1]).toContain("was 165");
  });

  test("writes nothing at all when the count is unchanged", () => {
    const gh = fakeGhClient();
    refreshTrackedCount(gh, 4670, "Orphaned resources found (199)", "x", "y", 199);
    expect(gh.calls.edit).toEqual([]);
    expect(gh.calls.comment).toEqual([]);
  });

  test("still comments when the edit throws, so the finding is never lost", () => {
    const logSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const gh = fakeGhClient();
    gh.issue.edit = () => {
      throw new Error("gh issue edit: GraphQL error on a Projects-classic field");
    };
    refreshTrackedCount(gh, 4670, "Orphaned resources found (165)", "t", "b", 12);
    expect(gh.calls.comment).toHaveLength(1);
    expect(gh.calls.comment[0][1]).toContain("**12**");
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining("could not edit issue #4670"));
    logSpy.mockRestore();
  });
});

describe("refreshReopenedIssue", () => {
  function fakeGhClient() {
    const calls = { edit: [], comment: [] };
    return {
      calls,
      issue: {
        edit: (number, args) => calls.edit.push([number, args]),
        comment: (number, body) => calls.comment.push([number, body]),
      },
    };
  }

  test("edits the issue and comments that it was reopened, naming the delta", () => {
    const gh = fakeGhClient();
    refreshReopenedIssue(
      gh,
      4670,
      "Orphaned resources found (1)",
      "Orphaned resources found (15)",
      "body",
      15
    );
    expect(gh.calls.edit).toEqual([
      [4670, ["--title", "Orphaned resources found (15)", "--body", "body"]],
    ]);
    expect(gh.calls.comment).toHaveLength(1);
    expect(gh.calls.comment[0][1]).toContain("Reopened");
    expect(gh.calls.comment[0][1]).toContain("**15**");
    expect(gh.calls.comment[0][1]).toContain("was 1");
  });

  test("still comments when the count has not moved", () => {
    const gh = fakeGhClient();
    refreshReopenedIssue(gh, 4670, "Orphaned resources found (15)", "t", "b", 15);
    expect(gh.calls.comment).toHaveLength(1);
    expect(gh.calls.comment[0][1]).toContain("Reopened");
    expect(gh.calls.comment[0][1]).toContain("**15**");
  });

  test("still comments when the edit throws", () => {
    const logSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const gh = fakeGhClient();
    gh.issue.edit = () => {
      throw new Error("edit failed");
    };
    refreshReopenedIssue(gh, 4670, "Orphaned resources found (1)", "t", "b", 15);
    expect(gh.calls.comment).toHaveLength(1);
    expect(gh.calls.comment[0][1]).toContain("**15**");
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining("could not edit issue #4670"));
    logSpy.mockRestore();
  });
});
