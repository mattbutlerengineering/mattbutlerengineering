import { describe, it, expect, vi } from "vitest";
import { fetchAllPages } from "./rest-paginate.js";
import type { RestContext } from "./rest-http.js";

function makeCtx(http: RestContext["http"]): RestContext {
  return { token: "t", owner: "o", repo: "r", http };
}

describe("fetchAllPages", () => {
  it("returns a single page when it satisfies the limit", () => {
    const http = vi
      .fn()
      .mockReturnValue({ status: 200, body: JSON.stringify([{ n: 1 }, { n: 2 }]) });
    const items = fetchAllPages(makeCtx(http), "/repos/o/r/issues?state=open", 5);
    expect(items).toEqual([{ n: 1 }, { n: 2 }]);
    expect(http).toHaveBeenCalledTimes(1);
    expect(http.mock.calls[0]![0].url).toContain("state=open&per_page=5&page=1");
  });

  it("returns the first `limit` rows, each once, past the 100-per-page cap", () => {
    // Pages like GitHub: the offset of a page is (page - 1) * per_page.
    const rows = Array.from({ length: 300 }, (_, i) => i);
    const http = vi.fn(({ url }: { url: string }) => {
      const params = new URL(url).searchParams;
      const perPage = Number(params.get("per_page"));
      const start = (Number(params.get("page")) - 1) * perPage;
      return { status: 200, body: JSON.stringify(rows.slice(start, start + perPage)) };
    });
    const items = fetchAllPages(makeCtx(http), "/repos/o/r/issues", 150);
    expect(items).toEqual(rows.slice(0, 150));
    expect(http).toHaveBeenCalledTimes(2);
  });

  it("unwraps an itemsKey envelope (Search API / Actions runs shape)", () => {
    const http = vi
      .fn()
      .mockReturnValue({ status: 200, body: JSON.stringify({ items: [{ n: 1 }] }) });
    const items = fetchAllPages(makeCtx(http), "/search/issues?q=x", 10, "items");
    expect(items).toEqual([{ n: 1 }]);
  });

  it("stops on an empty page instead of looping forever", () => {
    const http = vi.fn().mockReturnValue({ status: 200, body: JSON.stringify([]) });
    const items = fetchAllPages(makeCtx(http), "/repos/o/r/issues", 50);
    expect(items).toEqual([]);
    expect(http).toHaveBeenCalledTimes(1);
  });
});
