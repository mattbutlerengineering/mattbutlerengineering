import { describe, it, expect, vi } from "vitest";
import {
  listIssuesByFilters,
  PaginationBudgetExceededError,
  parseSearchFilters,
} from "./rest-search-filters.js";
import { parseArgs } from "./rest-args.js";
import type { RestContext } from "./rest-http.js";
import type { SyncHttp } from "./sync-http.js";

const none = parseArgs([]);

function makeCtx(http: SyncHttp): RestContext {
  return { token: "t", owner: "owner", repo: "repo", http };
}

describe("parseSearchFilters", () => {
  it("parses label OR groups and date qualifiers", () => {
    expect(parseSearchFilters("label:a,b created:>=2026-10-01 closed:>=2026-10-02", none)).toEqual({
      labelGroups: [["a", "b"]],
      createdSince: "2026-10-01",
      closedSince: "2026-10-02",
    });
  });

  it("parses a closed date range, which needs no Search API", () => {
    expect(parseSearchFilters("closed:2026-10-01..2026-10-07", none)).toEqual({
      labelGroups: [],
      closedSince: "2026-10-01",
      closedThrough: "2026-10-07",
    });
  });

  it("adds --label flags as AND groups", () => {
    const parsed = parseArgs(["--label", "x"]);
    expect(parseSearchFilters("merged:>=2026-10-01", parsed)?.labelGroups).toEqual([["x"]]);
  });

  it.each(['"revert: #1" in:title', "CORS audit in:title", "ui-quality"])(
    "returns null for free text: %s",
    (term) => {
      expect(parseSearchFilters(term, none)).toBeNull();
    }
  );
});

describe("listIssuesByFilters", () => {
  it("terminates against a continuously-updated list instead of looping forever (#15690)", () => {
    // Every page returns a full 100 items none of which match the filter, and
    // each page's `updated_at` is later than the one before — exactly what a
    // repo under constant automation activity looks like mid-scan. Neither the
    // per-call exhaustion check (items.length < perPage) nor the date cutoff
    // (updated_at < oldest) ever fires, so this would loop forever pre-fix.
    let call = 0;
    const http = vi.fn(() => {
      call += 1;
      const minute = String(call % 60).padStart(2, "0");
      const items = Array.from({ length: 100 }, (_, i) => ({
        number: call * 1000 + i,
        title: `issue ${i}`,
        state: "open",
        labels: [],
        created_at: "2020-01-01T00:00:00Z",
        updated_at: `2027-01-01T00:${minute}:00Z`,
      }));
      return { status: 200, body: JSON.stringify(items) };
    });
    const filters = parseSearchFilters("closed:2026-12-25..2027-01-01", none);
    expect(filters).not.toBeNull();

    // Bounded, and loud: a scan cut off by the budget must not look complete (#15691).
    expect(() => listIssuesByFilters(makeCtx(http as SyncHttp), none, filters!, 1000)).toThrow(
      PaginationBudgetExceededError
    );
    expect(http.mock.calls.length).toBeLessThan(500);
  });

  it("uses sort=created for created-only windows so old updated items stop the scan immediately (#15692)", () => {
    const urls: string[] = [];
    const http = vi.fn((req: { url: string }) => {
      urls.push(req.url);
      const items = [
        {
          number: 2,
          title: "new",
          state: "open",
          labels: [],
          created_at: "2026-12-30T10:00:00Z",
          updated_at: "2027-01-01T00:00:00Z",
        },
        {
          number: 1,
          title: "old but recently commented",
          state: "open",
          labels: [],
          created_at: "2025-01-01T00:00:00Z",
          updated_at: "2027-01-01T00:00:00Z",
        },
      ];
      return { status: 200, body: JSON.stringify(items) };
    });
    const filters = parseSearchFilters("created:2026-12-25..2027-01-01", none);
    const result = listIssuesByFilters(makeCtx(http as SyncHttp), none, filters!, 1000);

    expect(result.map((i) => i.number)).toEqual([2]);
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain("sort=created");
    expect(urls[0]).not.toContain("since=");
  });

  it("passes server-side since on updated-sorted /issues queries (#15692)", () => {
    const urls: string[] = [];
    const http = vi.fn((req: { url: string }) => {
      urls.push(req.url);
      return { status: 200, body: JSON.stringify([]) };
    });
    const filters = parseSearchFilters("closed:2026-12-25..2027-01-01", none);
    listIssuesByFilters(makeCtx(http as SyncHttp), none, filters!, 1000);

    expect(urls[0]).toContain("sort=updated");
    expect(urls[0]).toContain("since=2026-12-25T00%3A00%3A00Z");
  });
});
