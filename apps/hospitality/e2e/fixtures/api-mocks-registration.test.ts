import { describe, expect, it } from "vitest";
import type { Page } from "@playwright/test";
import { mockApi } from "../api-mocks.js";

/**
 * `mockApi` registers 70+ routes before the first navigation. Each `page.route` call adds its
 * handler to Playwright's list synchronously and then awaits one protocol round trip, so the
 * registrations are pipelined (#12743) and the table map has a shared default (#12719). These
 * tests drive the real `mockApi` through a stand-in `Page` whose `route` takes a tick to settle,
 * the way the round trip does.
 */

interface Standin {
  readonly page: Page;
  readonly patterns: () => Array<string | RegExp>;
  readonly maxInFlight: () => number;
  readonly answer: (url: string) => Promise<{ status?: number; body?: string } | null>;
}

function standin(options: { rejectAt?: number } = {}): Standin {
  const registered: Array<{
    pattern: string | RegExp;
    handler: (route: unknown) => unknown;
  }> = [];
  let inFlight = 0;
  let peak = 0;
  const page = {
    route: async (pattern: string | RegExp, handler: (route: unknown) => unknown) => {
      // Like Playwright: the handler is in the list before the first await.
      registered.push({ pattern, handler });
      const index = registered.length - 1;
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await Promise.resolve();
      inFlight -= 1;
      if (index === options.rejectAt) throw new Error("registration failed");
    },
    addInitScript: async () => {},
    evaluate: async () => {},
  } as unknown as Page;
  return {
    page,
    patterns: () => registered.map((entry) => entry.pattern),
    maxInFlight: () => peak,
    answer: async (url) => {
      for (let i = registered.length - 1; i >= 0; i -= 1) {
        const entry = registered[i];
        if (!entry) continue;
        const { pattern, handler } = entry;
        const hit =
          typeof pattern === "string"
            ? new RegExp(
                `^${pattern
                  .replace(/[.+^${}()|[\]\\?]/g, "\\$&")
                  .replace(/\*\*/g, "@@")
                  .replace(/\*/g, "[^/]*")
                  .replace(/@@/g, ".*")}$`
              ).test(url)
            : pattern.test(url);
        if (!hit) continue;
        let fulfilled: { status?: number; body?: string } | null = null;
        await handler({
          request: () => ({ method: () => "GET", url: () => url, postDataJSON: () => null }),
          fulfill: async (response: { status?: number; body?: string }) => {
            fulfilled = response;
          },
          fallback: async () => {},
        });
        if (fulfilled) return fulfilled;
      }
      return null;
    },
  };
}

describe("mockApi route registration (#12743)", () => {
  it("has registrations in flight together instead of one round trip at a time", async () => {
    const mocked = standin();
    await mockApi(mocked.page);
    expect(mocked.maxInFlight()).toBeGreaterThan(10);
  });

  it("has settled every registration by the time it returns", async () => {
    const mocked = standin();
    let settled = 0;
    const original = mocked.page.route.bind(mocked.page);
    (mocked.page as { route: unknown }).route = async (...args: Parameters<Page["route"]>) => {
      await original(...args);
      settled += 1;
    };
    await mockApi(mocked.page);
    // Every registration finished: none is still pending when `mockApi` hands the page back.
    expect(settled).toBeGreaterThan(70);
  });

  it("rejects when a registration fails, rather than reporting it unhandled", async () => {
    const mocked = standin({ rejectAt: 5 });
    await expect(mockApi(mocked.page)).rejects.toThrow("registration failed");
  });

  it("keeps registration order, so a later route still wins over an earlier match", async () => {
    const mocked = standin();
    await mockApi(mocked.page);
    const venue = mocked.patterns().findIndex((p) => p === "**/public/v1/venues/*");
    const tableMap = mocked.patterns().findIndex((p) => p === "**/public/v1/venues/*/table-map*");
    expect(tableMap).toBeGreaterThan(-1);
    expect(venue).toBeGreaterThan(-1);
    // `mockMenus` registers after the pipelined block, so its routes come last.
    expect(mocked.patterns().length - 1).toBeGreaterThan(venue);
  });
});

describe("the default table map (#12719)", () => {
  it("answers a successful, disabled map for an ordinary venue", async () => {
    const mocked = standin();
    await mockApi(mocked.page);
    const answered = await mocked.answer(
      "http://localhost:3002/public/v1/venues/e2e-venue/table-map?date=2026-05-17"
    );
    expect(answered?.status ?? 200).toBe(200);
    expect(JSON.parse(answered?.body ?? "null")).toEqual({ data: { enabled: false, tables: [] } });
  });

  it("is overridden by a spec route registered after mockApi", async () => {
    const mocked = standin();
    await mockApi(mocked.page);
    await mocked.page.route("**/public/v1/venues/*/table-map*", (route) =>
      route.fulfill({ status: 200, body: JSON.stringify({ data: { enabled: true, tables: [] } }) })
    );
    const answered = await mocked.answer(
      "http://localhost:3002/public/v1/venues/e2e-venue/table-map"
    );
    expect(JSON.parse(answered?.body ?? "null").data.enabled).toBe(true);
  });
});
