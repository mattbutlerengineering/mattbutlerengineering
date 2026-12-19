import { describe, expect, it } from "vitest";
import type { Page, Route } from "@playwright/test";
import { buildAvailabilityConfigFixture, mockApi } from "../api-mocks.js";

type Handler = (route: Route) => Promise<void> | void;

interface Registered {
  readonly pattern: string | RegExp;
  readonly handler: Handler;
}

interface Fulfilled {
  readonly status?: number;
  readonly body?: string;
  readonly json?: unknown;
}

/** Playwright glob subset: `**` any chars, `*` any chars except `/`, `?` a literal `?`. */
function globToRegExp(glob: string): RegExp {
  let source = "";
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob.charAt(i);
    if (c === "*") {
      if (glob[i + 1] === "*") {
        source += ".*";
        i += 1;
      } else {
        source += "[^/]*";
      }
    } else if (c === "?") {
      source += "\\?";
    } else {
      source += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${source}$`);
}

function matches(pattern: string | RegExp, url: string): boolean {
  return pattern instanceof RegExp ? pattern.test(url) : globToRegExp(pattern).test(url);
}

interface FakePageHarness {
  page: Page;
  registered: Registered[];
  request(
    method: string,
    path: string,
    body?: unknown
  ): Promise<{ status: number; data: unknown; body: unknown }>;
}

function createFakePageHarness(): FakePageHarness {
  const registered: Registered[] = [];
  const page = {
    route: async (pattern: string | RegExp, handler: Handler) => {
      registered.push({ pattern, handler });
    },
    addInitScript: async () => {},
    evaluate: async () => {},
  } as unknown as Page;

  return {
    page,
    registered,
    async request(method, path, body) {
      const url = `http://localhost:3002${path}`;
      for (let i = registered.length - 1; i >= 0; i -= 1) {
        const entry = registered[i];
        if (!entry || !matches(entry.pattern, url)) continue;
        const outcome: { fulfilled: Fulfilled | null; fellBack: boolean } = {
          fulfilled: null,
          fellBack: false,
        };
        const route = {
          request: () => ({
            method: () => method,
            url: () => url,
            postDataJSON: () => body ?? null,
          }),
          fulfill: async (response: Fulfilled) => {
            outcome.fulfilled = response;
          },
          fallback: async () => {
            outcome.fellBack = true;
          },
        } as unknown as Route;
        await entry.handler(route);
        if (outcome.fellBack) continue;
        if (outcome.fulfilled) {
          const parsed =
            outcome.fulfilled.json !== undefined
              ? outcome.fulfilled.json
              : JSON.parse(outcome.fulfilled.body ?? "null");
          return {
            status: outcome.fulfilled.status ?? 200,
            data:
              parsed !== null && typeof parsed === "object" && "data" in parsed
                ? (parsed as { data: unknown }).data
                : undefined,
            body: parsed,
          };
        }
        throw new Error(
          `mock handler for ${String(entry.pattern)} neither fulfilled nor fell back`
        );
      }
      throw new Error(`no mock route matched ${method} ${url}`);
    },
  };
}

describe("mockApi route registration pipelining (#12743)", () => {
  it("pipelines independent page.route registrations concurrently instead of awaiting each sequentially", async () => {
    // A shared gate also releases routes registered later by async helpers like mockMenus.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let registered = 0;
    let inFlight = 0;
    let maxInFlight = 0;

    const page = {
      addInitScript: async () => {},
      route: () => {
        registered += 1;
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        return gate.then(() => {
          inFlight -= 1;
        });
      },
    } as unknown as Page;

    let settled = false;
    const done = mockApi(page).then((handle) => {
      settled = true;
      return handle;
    });

    // Flush leading microtasks; sequential awaits stall at 1 in-flight route.
    for (let i = 0; i < 4; i += 1) await Promise.resolve();

    expect(registered).toBeGreaterThan(70);
    expect(maxInFlight).toBe(registered);
    expect(settled).toBe(false);

    release();
    await done;

    expect(settled).toBe(true);
    expect(inFlight).toBe(0);
  });

  it("preserves LIFO priority, GET/PUT matching, and nested fallback semantics", async () => {
    const harness = createFakePageHarness();
    await mockApi(harness.page);

    // Availability config: later GET handler handles GET, falls back to earlier PUT handler for PUT.
    const getConfig = await harness.request(
      "GET",
      "/api/v1/venues/ven_e2e_001/availability/config"
    );
    expect(getConfig.status).toBe(200);
    expect(getConfig.data).toEqual(buildAvailabilityConfigFixture());

    const putConfig = await harness.request(
      "PUT",
      "/api/v1/venues/ven_e2e_001/availability/config",
      { config: {} }
    );
    expect(putConfig.status).toBe(200);
    expect(putConfig.data).toEqual({ version: 1, changeId: "chg_e2e_001" });

    // Conversations: later regex handles POST/PUT and falls back on GET to earlier list glob.
    const listConversations = await harness.request("GET", "/api/gen/conversations?limit=1");
    expect(listConversations.status).toBe(200);
    expect(listConversations.data).toEqual([]);

    const createConversation = await harness.request("POST", "/api/gen/conversations", {});
    expect(createConversation.status).toBe(200);
    expect(createConversation.data).toEqual({ id: "conv_e2e" });

    const updateConversation = await harness.request("PUT", "/api/gen/conversations/conv_e2e", {});
    expect(updateConversation.status).toBe(200);
    expect(updateConversation.data).toEqual({});

    // Walk-in wins LIFO over generic /reservations/:id regex.
    const walkIn = await harness.request("POST", "/api/v1/reservations/walk-in", {
      venueId: "ven_e2e_001",
      partySize: 2,
      tableId: "tbl_e2e_001",
    });
    expect(walkIn.status).toBe(200);
    expect(walkIn.data).toMatchObject({ notes: "Walk-in", status: "CONFIRMED" });

    // Event requests new-count wins LIFO over generic /event-requests/* glob.
    const newCount = await harness.request(
      "GET",
      "/api/v1/event-requests/new-count?venueId=ven_e2e_001"
    );
    expect(newCount.status).toBe(200);
    expect(newCount.data).toEqual({ count: 1 });

    // Regulars Club members wins LIFO over generic /guests/:id regex.
    const members = await harness.request("GET", "/api/v1/guests/members");
    expect(members.status).toBe(200);
    expect(Array.isArray(members.data)).toBe(true);

    // Menus helper routes register in the same batch and match nested public menus paths.
    const publicMenus = await harness.request("GET", "/public/v1/venues/e2e-test-bistro/menus");
    expect(publicMenus.status).toBe(200);
    expect(publicMenus.data).toEqual([]);
  });

  it("preserves spec-level overrides and fallback chains registered after mockApi resolves", async () => {
    const harness = createFakePageHarness();
    await mockApi(harness.page);

    await harness.page.route(/\/api\/v1\/venues\/[^/?]+\/availability\/config$/, (route) => {
      if (route.request().method() === "GET") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ data: { version: 99 } }),
        });
      }
      return route.fallback();
    });

    const overriddenGet = await harness.request(
      "GET",
      "/api/v1/venues/ven_e2e_001/availability/config"
    );
    expect(overriddenGet.data).toEqual({ version: 99 });

    // PUT falls through the spec override, through mockApi's GET handler, to mockApi's PUT handler.
    const fallbackPut = await harness.request(
      "PUT",
      "/api/v1/venues/ven_e2e_001/availability/config",
      {}
    );
    expect(fallbackPut.data).toEqual({ version: 1, changeId: "chg_e2e_001" });
  });

  it("rejects if any pipelined page.route registration fails", async () => {
    let calls = 0;
    const page = {
      addInitScript: async () => {},
      route: () => {
        calls += 1;
        if (calls === 5) return Promise.reject(new Error("route registration failed"));
        return Promise.resolve();
      },
    } as unknown as Page;

    await expect(mockApi(page)).rejects.toThrow("route registration failed");
  });
});
