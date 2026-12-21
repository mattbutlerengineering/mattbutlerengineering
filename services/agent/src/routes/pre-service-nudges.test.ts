import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import type { AvailabilityConfig, NudgeSignal } from "@mbe/types";

vi.mock("@mbe/auth/fastify", () => ({
  requireAuth: vi.fn(async (req: { user?: { id: string } }) => {
    req.user = { id: "user-1" };
  }),
}));

import { preServiceNudgeRoutes, type NudgeSource } from "./pre-service-nudges.js";
import type { PreServiceNudgeRepository } from "../services/pre-service-nudge-repository.js";

const BASE = "/api/gen/pre-service-nudges";
const AUTH = { authorization: "Bearer tok" };
const config = {
  schedules: [{ id: "s1", name: "Regular", kind: "regular", isRegular: true }],
  venueServices: [{ id: "v1", name: "Dinner", position: 0 }],
  scheduleServices: [
    {
      id: "ss1",
      scheduleId: "s1",
      venueServiceId: "v1",
      opensAt: 1020,
      lastSeatingAt: 1320,
      closesAt: 1380,
      seating: { version: 1, interval: 15 },
      bookingTypes: ["online"],
      weekdays: [],
      dayHours: { version: 1, sets: [] },
    },
  ],
  assignments: [{ id: "a1", scheduleId: "s1", weekdays: [0, 1, 2, 3, 4, 5, 6], precedence: 0 }],
  dateRules: [],
} as unknown as AvailabilityConfig;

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
