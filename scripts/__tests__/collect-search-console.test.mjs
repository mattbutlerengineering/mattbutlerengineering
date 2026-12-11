import { describe, it, expect, vi } from "vitest";
import {
  collectSearchConsole,
  buildSearchConsoleRow,
  DEFAULT_SITE_URL,
  googleErrorReason,
} from "../collect-search-console.mjs";

const NOW = new Date("2026-12-10T06:00:00Z");

/** Mocked Search Analytics client: no network call is ever made. */
function mockClient(overrides = {}) {
  return {
    query: vi.fn(async ({ dimensions }) => {
      if (overrides[dimensions[0]]) return overrides[dimensions[0]];
      if (dimensions[0] === "date") {
        return {
          rows: [
            { keys: ["2026-12-08"], clicks: 4, impressions: 100, ctr: 0.04, position: 8.5 },
            { keys: ["2026-12-09"], clicks: 6, impressions: 120, ctr: 0.05, position: 7.25 },
          ],
        };
      }
      if (dimensions[0] === "page") {
        return {
          rows: [
            {
              keys: ["https://mattbutlerengineering.com/"],
              clicks: 7,
              impressions: 150,
              ctr: 0.0467,
              position: 6,
            },
            {
              keys: ["https://mattbutlerengineering.com/work"],
              clicks: 3,
              impressions: 70,
              ctr: 0.0429,
              position: 11,
            },
          ],
        };
      }
      return {
        rows: [
          { keys: ["hospitality software"], clicks: 5, impressions: 90, ctr: 0.0556, position: 9 },
        ],
      };
    }),
    inspect: vi.fn(async ({ inspectionUrl }) => ({
      inspectionResult: {
        indexStatusResult: {
          verdict: inspectionUrl.endsWith("/work") ? "FAIL" : "PASS",
          coverageState: inspectionUrl.endsWith("/work")
            ? "Not found (404)"
            : "Submitted and indexed",
          pageFetchState: inspectionUrl.endsWith("/work") ? "NOT_FOUND" : "SUCCESSFUL",
          indexingState: "INDEXING_ALLOWED",
        },
      },
    })),
  };
}

describe("buildSearchConsoleRow", () => {
  it("stores daily clicks, impressions, CTR and position with page and query breakdowns", () => {
    const row = buildSearchConsoleRow({
      site: DEFAULT_SITE_URL,
      now: NOW,
      daily: [{ keys: ["2026-12-08"], clicks: 4, impressions: 100, ctr: 0.04, position: 8.5 }],
      pages: [{ keys: ["https://x/"], clicks: 1, impressions: 2, ctr: 0.5, position: 3 }],
      queries: [{ keys: ["q"], clicks: 1, impressions: 2, ctr: 0.5, position: 3 }],
      indexCoverage: { sampled_at: NOW.toISOString(), sampled_url_count: 0 },
      dataWindow: { start_date: "2026-11-10", end_date: "2026-12-07" },
    });
    expect(row.site).toBe(DEFAULT_SITE_URL);
    expect(row.daily).toEqual([
      { date: "2026-12-08", clicks: 4, impressions: 100, ctr: 0.04, position: 8.5 },
    ]);
    expect(row.top_pages[0]).toEqual({
      page: "https://x/",
      clicks: 1,
      impressions: 2,
      ctr: 0.5,
      position: 3,
    });
    expect(row.top_queries[0]).toEqual({
      query: "q",
      clicks: 1,
      impressions: 2,
      ctr: 0.5,
      position: 3,
    });
    expect(row.collected_at).toBe(NOW.toISOString());
    expect(row.data_window).toEqual({ start_date: "2026-11-10", end_date: "2026-12-07" });
  });
});

describe("collectSearchConsole", () => {
  it("defaults to the domain property for mattbutlerengineering.com", () => {
    expect(DEFAULT_SITE_URL).toBe("sc-domain:mattbutlerengineering.com");
  });

  it("skips, writes nothing and makes no call when no credential is set", async () => {
    const client = mockClient();
    const append = vi.fn();
    const result = await collectSearchConsole({ env: {}, client, append, now: NOW });
    expect(result).toEqual({ skipped: true, reason: "GSC_SERVICE_ACCOUNT_JSON not set" });
    expect(client.query).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
  });

  it("collects daily, page and query breakdowns from the mocked client and appends one row", async () => {
    const client = mockClient();
    const append = vi.fn();
    const result = await collectSearchConsole({
      env: { GSC_SERVICE_ACCOUNT_JSON: "{}" },
      client,
      append,
      now: NOW,
      topN: 2,
    });
    expect(result.skipped).toBe(false);
    expect(client.query).toHaveBeenCalledTimes(3);
    const dims = client.query.mock.calls.map(([q]) => q.dimensions[0]).sort();
    expect(dims).toEqual(["date", "page", "query"]);
    expect(client.query.mock.calls.find(([q]) => q.dimensions[0] === "page")[0].rowLimit).toBe(2);
    expect(client.inspect).toHaveBeenCalledTimes(2);
    expect(append).toHaveBeenCalledTimes(1);
    const [name, row] = append.mock.calls[0];
    expect(name).toBe("search-console");
    expect(row.daily).toHaveLength(2);
    expect(row.top_pages).toHaveLength(2);
    expect(row.top_queries).toHaveLength(1);
    expect(row.data_window).toEqual({ start_date: "2026-11-09", end_date: "2026-12-07" });
    expect(row.index_coverage).toMatchObject({
      sampled_url_count: 2,
      indexed_url_count: 1,
      error_url_count: 1,
      excluded_url_count: 0,
      sampled_at: NOW.toISOString(),
      error_pages: [
        {
          page: "https://mattbutlerengineering.com/work",
          coverage_state: "Not found (404)",
          verdict: "FAIL",
          page_fetch_state: "NOT_FOUND",
        },
      ],
    });
  });

  it("honours a configured property URL", async () => {
    const client = mockClient();
    await collectSearchConsole({
      env: { GSC_SERVICE_ACCOUNT_JSON: "{}", GSC_SITE_URL: "https://example.com/" },
      client,
      append: vi.fn(),
      now: NOW,
    });
    expect(client.query.mock.calls[0][0].siteUrl).toBe("https://example.com/");
  });

  it("fails loudly on an auth error and records nothing", async () => {
    const client = { query: vi.fn().mockRejectedValue(new Error("HTTP 403 forbidden")) };
    const append = vi.fn();
    await expect(
      collectSearchConsole({ env: { GSC_SERVICE_ACCOUNT_JSON: "{}" }, client, append, now: NOW })
    ).rejects.toThrow(/403/);
    expect(append).not.toHaveBeenCalled();
  });

  it("fails loudly on an empty response instead of recording zeros", async () => {
    const client = mockClient({ date: { rows: [] } });
    const append = vi.fn();
    await expect(
      collectSearchConsole({ env: { GSC_SERVICE_ACCOUNT_JSON: "{}" }, client, append, now: NOW })
    ).rejects.toThrow(/empty/i);
    expect(append).not.toHaveBeenCalled();
  });
});

describe("googleErrorReason (#11740)", () => {
  const res = (body) => ({
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  });

  it("reads status and message from an API error body", async () => {
    const out = await googleErrorReason(
      res({
        error: {
          code: 403,
          status: "PERMISSION_DENIED",
          message: "User does not have sufficient permission",
        },
      })
    );
    expect(out).toBe("PERMISSION_DENIED: User does not have sufficient permission");
  });

  it("reads error and error_description from an OAuth error body", async () => {
    const out = await googleErrorReason(
      res({ error: "invalid_grant", error_description: "Invalid JWT Signature." })
    );
    expect(out).toBe("invalid_grant: Invalid JWT Signature.");
  });

  it("returns an empty string for an unparseable body", async () => {
    expect(await googleErrorReason(res("<html>nope</html>"))).toBe("");
  });
});
