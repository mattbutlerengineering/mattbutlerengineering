import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import type { AvailabilityConfigV2, NudgeSignal } from "@mbe/types";

const apiMocks = vi.hoisted(() => ({
  venuesGet: vi.fn(),
  availabilityGetConfigV2: vi.fn(),
  briefingList: vi.fn(),
  menusList: vi.fn(),
  menusGetById: vi.fn(),
  createApiClient: vi.fn(),
}));

vi.mock("@mbe/auth/fastify", () => ({
  requireAuth: vi.fn(async (req: { user?: { id: string } }) => {
    req.user = { id: "user-1" };
  }),
}));

import type { agentApiOrigin as AgentApiOriginFn } from "./venue-access.js";

vi.mock("./gen-agent.js", async () => {
  const { agentApiOrigin } = await vi.importActual<{ agentApiOrigin: typeof AgentApiOriginFn }>(
    "./venue-access.js"
  );
  return { agentApiOrigin };
});

vi.mock("@mbe/api-client", () => ({
  createApiClient: (opts: unknown) => {
    apiMocks.createApiClient(opts);
    return {
      venues: { get: apiMocks.venuesGet },
      availability: { getConfigV2: apiMocks.availabilityGetConfigV2 },
      briefing: { list: apiMocks.briefingList },
      menus: { list: apiMocks.menusList, getById: apiMocks.menusGetById },
    };
  },
}));

import {
  loadSourceAsCaller,
  preServiceNudgeRoutes,
  type NudgeSource,
} from "./pre-service-nudges.js";
import { computePreServiceNudges } from "../services/pre-service-nudges.js";
import type { PreServiceNudgeRepository } from "../services/pre-service-nudge-repository.js";

const BASE = "/api/gen/pre-service-nudges";
const AUTH = { authorization: "Bearer tok" };
const config: AvailabilityConfigV2 = {
  venueServices: [{ id: "v1", name: "Dinner", position: 0 }],
  weeklySchedules: [{ id: "s1", name: "Regular", isDefault: true }],
  weeklyScheduleServices: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    id: `wss-${weekday}`,
    weeklyScheduleId: "s1",
    venueServiceId: "v1",
    weekday,
    opensAt: 1020,
    lastSeatingAt: 1320,
    closesAt: 1380,
    seating: { version: 1, interval: 15 },
    bookingTypes: ["online"],
  })),
  dateExceptions: [],
  availabilityBlocks: [],
  availabilityBlockTables: [],
};

const source: NudgeSource = {
  timezone: "UTC",
  config,
  reservations: [],
  soldOutItemCount: 2,
};

/** In-memory stand-in for the venue-scoped repository, keyed by venue like RLS would be. */
function memoryRepo() {
  const rows = new Map<string, { dismissed: boolean }>();
  const suppressed = new Set<string>();
  const k = (v: string, s: string, key: string) => `${v}|${s}|${key}`;
  const repo: PreServiceNudgeRepository = {
    state: vi.fn(async (venueId, serviceKey) => ({
      dismissed: new Set(
        (["overbooking", "vip_arrivals", "eighty_sixed_items"] as NudgeSignal[]).filter(
          (s) => rows.get(k(venueId, s, serviceKey))?.dismissed
        )
      ),
      suppressed: new Set(
        [...suppressed].filter((e) => e.startsWith(`${venueId}|`)).map((e) => e.split("|")[1]!)
      ) as Set<NudgeSignal>,
    })),
    recordShown: vi.fn(async () => undefined),
    dismiss: vi.fn(async (venueId, signal, serviceKey) => {
      rows.set(k(venueId, signal, serviceKey), { dismissed: true });
      return { suppressed: false };
    }),
    reenable: vi.fn(async (venueId, signal) => {
      suppressed.delete(`${venueId}|${signal}`);
    }),
  };
  return { repo, suppressed };
}

async function build(
  now: Date,
  canAccess = async (_t: string | null, v: string) => v === "venue-1"
) {
  const { repo, suppressed } = memoryRepo();
  const loadSource = vi.fn(async () => source);
  const app = Fastify();
  await app.register(rateLimit, { global: true, max: 1000, timeWindow: "1 minute" });
  await app.register(preServiceNudgeRoutes, {
    repository: repo,
    canAccessVenue: canAccess,
    loadSource,
    now: () => now,
  });
  await app.ready();
  return { app, repo, suppressed, loadSource };
}

const BEFORE = new Date("2026-12-19T15:00:00.000Z");
const DURING = new Date("2026-12-19T18:00:00.000Z");

describe("pre-service nudge routes", () => {
  let ctx: Awaited<ReturnType<typeof build>>;
  afterEach(async () => {
    await ctx.app.close();
  });

  describe("before service", () => {
    beforeEach(async () => {
      ctx = await build(BEFORE);
    });

    it("lists the nudges for the upcoming service and records them as shown", async () => {
      const res = await ctx.app.inject({
        method: "GET",
        url: `${BASE}?venueId=venue-1`,
        headers: AUTH,
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().data).toEqual({
        serviceKey: "2026-12-19:v1",
        nudges: [
          {
            signal: "eighty_sixed_items",
            serviceKey: "2026-12-19:v1",
            count: 2,
            action: { kind: "open_menu_items", path: "/menus" },
          },
        ],
        suppressedSignals: [],
      });
      expect(ctx.repo.recordShown).toHaveBeenCalledWith("venue-1", "2026-12-19:v1", [
        "eighty_sixed_items",
      ]);
    });

    it("answers 404 for a venue the caller cannot read, touching no state", async () => {
      const res = await ctx.app.inject({
        method: "GET",
        url: `${BASE}?venueId=venue-2`,
        headers: AUTH,
      });
      expect(res.statusCode).toBe(404);
      expect(ctx.repo.state).not.toHaveBeenCalled();
      expect(ctx.loadSource).not.toHaveBeenCalled();
    });

    it("answers 400 without a venue id", async () => {
      const res = await ctx.app.inject({ method: "GET", url: BASE, headers: AUTH });
      expect(res.statusCode).toBe(400);
    });

    it("hides a dismissed nudge for that service", async () => {
      const dismiss = await ctx.app.inject({
        method: "POST",
        url: `${BASE}/dismiss`,
        headers: AUTH,
        payload: { venueId: "venue-1", signal: "eighty_sixed_items", serviceKey: "2026-12-19:v1" },
      });
      expect(dismiss.statusCode).toBe(200);
      const res = await ctx.app.inject({
        method: "GET",
        url: `${BASE}?venueId=venue-1`,
        headers: AUTH,
      });
      expect(res.json().data.nudges).toEqual([]);
    });

    it("refuses to dismiss for a venue the caller cannot read", async () => {
      const res = await ctx.app.inject({
        method: "POST",
        url: `${BASE}/dismiss`,
        headers: AUTH,
        payload: { venueId: "venue-2", signal: "overbooking", serviceKey: "2026-12-19:v1" },
      });
      expect(res.statusCode).toBe(404);
      expect(ctx.repo.dismiss).not.toHaveBeenCalled();
    });

    it("rejects an unknown signal on dismiss and on re-enable", async () => {
      const bad = { venueId: "venue-1", signal: "weather", serviceKey: "k" };
      const a = await ctx.app.inject({
        method: "POST",
        url: `${BASE}/dismiss`,
        headers: AUTH,
        payload: bad,
      });
      const b = await ctx.app.inject({
        method: "POST",
        url: `${BASE}/reenable`,
        headers: AUTH,
        payload: bad,
      });
      expect([a.statusCode, b.statusCode]).toEqual([400, 400]);
    });

    it("lists a suppressed signal, shows no nudge for it, and re-enables it", async () => {
      ctx.suppressed.add("venue-1|eighty_sixed_items");
      const before = await ctx.app.inject({
        method: "GET",
        url: `${BASE}?venueId=venue-1`,
        headers: AUTH,
      });
      expect(before.json().data.nudges).toEqual([]);
      expect(before.json().data.suppressedSignals).toEqual(["eighty_sixed_items"]);
      const re = await ctx.app.inject({
        method: "POST",
        url: `${BASE}/reenable`,
        headers: AUTH,
        payload: { venueId: "venue-1", signal: "eighty_sixed_items" },
      });
      expect(re.statusCode).toBe(200);
      const after = await ctx.app.inject({
        method: "GET",
        url: `${BASE}?venueId=venue-1`,
        headers: AUTH,
      });
      expect(after.json().data.suppressedSignals).toEqual([]);
      expect(after.json().data.nudges).toHaveLength(1);
    });
  });

  it("returns an empty list during active service and records nothing", async () => {
    ctx = await build(DURING);
    const res = await ctx.app.inject({
      method: "GET",
      url: `${BASE}?venueId=venue-1`,
      headers: AUTH,
    });
    expect(res.json().data).toEqual({ serviceKey: null, nudges: [], suppressedSignals: [] });
    expect(ctx.repo.recordShown).not.toHaveBeenCalled();
  });
});

describe("loadSourceAsCaller", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.venuesGet.mockResolvedValue({ ianaTimezone: "UTC" });
    apiMocks.availabilityGetConfigV2.mockResolvedValue({ config });
    apiMocks.briefingList.mockResolvedValue([]);
    apiMocks.menusList.mockResolvedValue([]);
  });

  it("ignores inactive menus with sold-out items and emits only the active menu id", async () => {
    apiMocks.menusList.mockResolvedValue([
      { id: "menu-inactive", status: "DRAFT" },
      { id: "menu-active-clean", status: "ACTIVE" },
      { id: "menu-active-86", status: "ACTIVE" },
    ]);
    apiMocks.menusGetById.mockImplementation(async (_venueId: string, menuId: string) => {
      if (menuId === "menu-inactive") {
        return {
          id: "menu-inactive",
          sections: [
            {
              items: [
                { name: "Dish 1", status: "SOLD_OUT" },
                { name: "Dish 2", status: "SOLD_OUT" },
              ],
            },
          ],
        };
      }
      if (menuId === "menu-active-clean") {
        return {
          id: "menu-active-clean",
          sections: [{ items: [{ name: "Dish 3", status: "AVAILABLE" }] }],
        };
      }
      return {
        id: "menu-active-86",
        sections: [
          {
            items: [
              { name: "Dish 4", status: "SOLD_OUT" },
              { name: "Dish 5", status: "AVAILABLE" },
            ],
          },
        ],
      };
    });

    const loaded = await loadSourceAsCaller("tok", "venue-1", BEFORE);

    expect(apiMocks.menusGetById).toHaveBeenCalledTimes(2);
    expect(apiMocks.menusGetById).not.toHaveBeenCalledWith("venue-1", "menu-inactive");
    expect(loaded.soldOutItemCount).toBe(1);
    expect(loaded.soldOutMenuId).toBe("menu-active-86");
  });

  it("counts a dish sold out on two menus once (#14732)", async () => {
    apiMocks.menusList.mockResolvedValue([
      { id: "lunch", status: "ACTIVE" },
      { id: "dinner", status: "ACTIVE" },
    ]);
    apiMocks.menusGetById.mockImplementation(async (_venueId: string, id: string) => ({
      id,
      sections: [
        {
          items: [
            { name: id === "lunch" ? "Ribeye" : "ribeye ", status: "SOLD_OUT" },
            { name: `${id} special`, status: "SOLD_OUT" },
          ],
        },
      ],
    }));

    const loaded = await loadSourceAsCaller("tok", "venue-1", BEFORE);

    expect(loaded.soldOutItemCount).toBe(3);
  });

  it("preserves briefing entry id and VIP tags so nudges link to /timeline?selected=<id>", async () => {
    apiMocks.briefingList.mockResolvedValue([
      {
        id: "res-vip-42",
        startTime: "2026-12-19T18:00:00.000Z",
        partySize: 2,
        status: "CONFIRMED",
        guest: { tags: ["VIP", "window"] },
      },
      {
        id: "res-regular-1",
        startTime: "2026-12-19T19:00:00.000Z",
        partySize: 4,
        status: "CONFIRMED",
        guest: null,
      },
    ]);

    const loaded = await loadSourceAsCaller("tok", "venue-1", BEFORE);
    const result = computePreServiceNudges({
      ...loaded,
      now: BEFORE,
      suppressed: new Set(),
      dismissed: new Set(),
    });

    expect(result.nudges).toContainEqual({
      signal: "vip_arrivals",
      serviceKey: "2026-12-19:v1",
      count: 1,
      action: { kind: "view_vip_arrivals", path: "/timeline?selected=res-vip-42" },
    });
  });

  it("emits soldOutMenuId: null when active menus have zero SOLD_OUT items", async () => {
    apiMocks.menusList.mockResolvedValue([{ id: "menu-active-clean", status: "ACTIVE" }]);
    apiMocks.menusGetById.mockResolvedValue({
      id: "menu-active-clean",
      sections: [{ items: [{ status: "AVAILABLE" }] }],
    });

    const loaded = await loadSourceAsCaller("tok", "venue-1", BEFORE);

    expect(loaded.soldOutItemCount).toBe(0);
    expect(loaded.soldOutMenuId).toBeNull();
  });
});
