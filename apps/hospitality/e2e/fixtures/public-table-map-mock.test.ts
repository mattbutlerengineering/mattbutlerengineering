import { describe, expect, it } from "vitest";
import type { Page, Route } from "@playwright/test";
import type { PublicTableMap } from "@mbe/api-client";
import { mockApi } from "../api-mocks.js";

type Handler = (route: Route) => Promise<void> | void;

interface Registered {
  readonly pattern: string | RegExp;
  readonly handler: Handler;
}

interface Fulfilled {
  readonly status?: number;
  readonly body?: string;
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

function createFakePage() {
  const registered: Registered[] = [];
  const page = {
    route: async (pattern: string | RegExp, handler: Handler) => {
      registered.push({ pattern, handler });
    },
    addInitScript: async () => {},
  } as unknown as Page;

  return {
    page,
    async get(path: string): Promise<{ status: number; data: PublicTableMap }> {
      const url = `http://localhost:3002${path}`;
      for (let i = registered.length - 1; i >= 0; i -= 1) {
        const entry = registered[i];
        if (!entry || !matches(entry.pattern, url)) continue;
        const outcome: { fulfilled: Fulfilled | null; fellBack: boolean } = {
          fulfilled: null,
          fellBack: false,
        };
        const route = {
          request: () => ({ method: () => "GET", url: () => url, postDataJSON: () => null }),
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
          const parsed = JSON.parse(outcome.fulfilled.body ?? "null") as { data: PublicTableMap };
          return { status: outcome.fulfilled.status ?? 200, data: parsed.data };
        }
        throw new Error(
          `mock handler for ${String(entry.pattern)} neither fulfilled nor fell back`
        );
      }
      throw new Error(`no mock route matched GET ${url}`);
    },
  };
}

describe("mockApi default public table-map route (#12719)", () => {
  it("answers GET /public/v1/venues/:slug/table-map with a valid disabled table-map payload", async () => {
    const fake = createFakePage();
    await mockApi(fake.page);

    const response = await fake.get(
      "/public/v1/venues/e2e-test-bistro/table-map?date=2026-05-17&time=2026-05-17T18:00:00.000Z&partySize=2"
    );

    expect(response.status).toBe(200);
    expect(response.data).toEqual({ enabled: false, tables: [] });
  });

  it("answers bare /public/v1/venues/:slug/table-map requests with the disabled default", async () => {
    const fake = createFakePage();
    await mockApi(fake.page);

    const response = await fake.get("/public/v1/venues/e2e-test-bistro/table-map");

    expect(response.status).toBe(200);
    expect(response.data).toEqual({ enabled: false, tables: [] });
  });

  it("allows spec-level overrides registered after mockApi to enable table choice", async () => {
    const fake = createFakePage();
    await mockApi(fake.page);

    const tables: PublicTableMap["tables"] = [
      {
        id: "tbl_window",
        name: "Window 1",
        shapeMetadata: { x: 120, y: 120, width: 80, height: 80, shape: "square" },
        capacity: 4,
        features: ["window"],
        available: true,
      },
    ];
    await fake.page.route("**/public/v1/venues/*/table-map*", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: { enabled: true, tables } }),
      })
    );

    const response = await fake.get(
      "/public/v1/venues/e2e-test-bistro/table-map?date=2026-05-17&time=2026-05-17T18:00:00.000Z&partySize=2"
    );

    expect(response.status).toBe(200);
    expect(response.data).toEqual({ enabled: true, tables });
  });
});
