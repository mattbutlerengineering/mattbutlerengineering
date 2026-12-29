import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import type { VenueRoleLookup } from "@mbe/auth/fastify";
import {
  AVAILABILITY_CONFIG_PREFIX,
  AvailabilityCheckResultSchema,
  AvailabilityConfigProblemSchema,
  AvailabilityConfigSaveResultSchema,
  AvailabilityConfigV2StateSchema,
  AvailabilityDaySummarySchema,
  ClosureImpactSchema,
  DayTraceResultSchema,
  PreviewResultSchema,
  WALK_REASON_CODES,
  WalkResultSchema,
} from "@mbe/types";
import { REASON_CODES } from "@mbe/availability";
import { buildApp } from "../app.js";
import { perTestClientIp } from "../test/per-test-client-ip.js";

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));

import { jwtVerify } from "jose";

const BASE = `${AVAILABILITY_CONFIG_PREFIX}/venue-1/availability`;
const ADMIN = { "x-auth-bypass": "true" };

const CONFIG_V2 = {
  venueServices: [],
  weeklySchedules: [{ id: "sch-1", name: "Regular", isDefault: true }],
  weeklyScheduleServices: [],
  dateExceptions: [],
  availabilityBlocks: [],
  availabilityBlockTables: [],
};

const PUT_V2_BODY = {
  expectedVersion: 2,
  changes: { upsert: {}, remove: {} },
};

const svc = {
  getV2: vi.fn(),
  saveV2: vi.fn(),
  previewV2: vi.fn(),
  listDays: vi.fn(),
  check: vi.fn(),
  traceDay: vi.fn(),
  walkRequest: vi.fn(),
  stay: vi.fn(),
};
const impactSvc = { impactV2: vi.fn() };
const commandSvc = { mayCloseV2: vi.fn(), createV2: vi.fn(), reopenV2: vi.fn() };

async function appWith(
  options: {
    venueRoleLookup?: VenueRoleLookup;
    venueMembershipLookup?: () => Promise<boolean>;
  } = {}
) {
  const app = await buildApp({
    logger: false,
    services: {
      availabilityConfigService: svc as never,
      closureImpactService: impactSvc as never,
      closureCommandService: commandSvc as never,
    },
    ...options,
  });
  await app.ready();
  return app;
}

describe("availability config routes (V2)", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;
  let nextTest: () => void;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
      AUTH_BYPASS_IN_TESTS: "true",
    };
    app = await appWith();
    ({ nextTest } = perTestClientIp(app));
  });

  beforeEach(() => {
    nextTest();
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  describe("GET /v2/config", () => {
    it("returns the V2 config, its version and source", async () => {
      svc.getV2.mockResolvedValueOnce({ config: CONFIG_V2, version: 0, source: "legacy" });

      const res = await app.inject({ method: "GET", url: `${BASE}/v2/config`, headers: ADMIN });

      expect(res.statusCode).toBe(200);
      expect(AvailabilityConfigV2StateSchema.parse(res.json().data)).toEqual({
        config: CONFIG_V2,
        version: 0,
        source: "legacy",
      });
      expect(svc.getV2).toHaveBeenCalledWith("venue-1", expect.any(Date));
    });

    it("404s for an unknown venue", async () => {
      svc.getV2.mockResolvedValueOnce(null);
      const res = await app.inject({ method: "GET", url: `${BASE}/v2/config`, headers: ADMIN });
      expect(res.statusCode).toBe(404);
    });

    it("401s without auth", async () => {
      const res = await app.inject({ method: "GET", url: `${BASE}/v2/config` });
      expect(res.statusCode).toBe(401);
      expect(svc.getV2).not.toHaveBeenCalled();
    });
  });

  describe("PUT /v2/config", () => {
    const put = (target: FastifyInstance, payload: unknown = PUT_V2_BODY, headers = ADMIN) =>
      target.inject({
        method: "PUT",
        url: `${BASE}/v2/config`,
        headers,
        payload: payload as object,
      });

    it("saves V2 config and returns the new version and change id", async () => {
      svc.saveV2.mockResolvedValueOnce({ kind: "saved", version: 3, changeId: "chg-1" });

      const res = await put(app);

      expect(res.statusCode).toBe(200);
      expect(AvailabilityConfigSaveResultSchema.parse(res.json().data)).toEqual({
        version: 3,
        changeId: "chg-1",
      });
      expect(svc.saveV2).toHaveBeenCalledWith(
        expect.objectContaining({
          venueId: "venue-1",
          body: PUT_V2_BODY,
          actorId: expect.any(String),
        })
      );
    });

    it("answers a stale version with 409 version-conflict naming the winning change", async () => {
      const winningChange = {
        id: "chg-9",
        actorId: "auth0|ana",
        at: "2026-10-25T18:42:00.000Z",
        kind: "config",
        summary: "Availability updated: 1 added, 0 changed, 0 removed",
      };
      svc.saveV2.mockResolvedValueOnce({
        kind: "version_conflict",
        winningChange,
        currentVersion: 6,
      });

      const res = await put(app);

      expect(res.statusCode).toBe(409);
      const problem = AvailabilityConfigProblemSchema.parse(res.json());
      expect(problem.code).toBe("version-conflict");
      expect(problem.currentVersion).toBe(6);
      expect(problem.winningChange).toEqual(winningChange);
    });

    it("answers an invalid config with 422 and the issue paths", async () => {
      const issues = [
        {
          path: "dateExceptions[0]",
          code: "exception_conflict",
          message: "Overlaps an existing exception.",
        },
      ];
      svc.saveV2.mockResolvedValueOnce({ kind: "invalid", issues });

      const res = await put(app);

      expect(res.statusCode).toBe(422);
      expect(res.json()).toMatchObject({ code: "invalid-config", issues });
    });

    it("answers a change that strands bookings with 409 stranded-bookings", async () => {
      const reservations = [
        {
          id: "res-1",
          startTime: "2026-11-07T03:00:00.000Z",
          partySize: 4,
          reason: "closed",
          guestName: "Okafor",
          serviceDate: "2026-11-06",
        },
      ];
      svc.saveV2.mockResolvedValueOnce({ kind: "stranded", reservations });

      const res = await put(app);

      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ code: "stranded-bookings", reservations });
    });

    it("refuses a staff (Host) member with 403", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: {
          sub: "auth0|host",
          iss: "https://test.auth0.com/",
          aud: "https://api.example.com",
          permissions: [],
        },
        protectedHeader: { alg: "RS256" },
      } as never);
      const scoped = await appWith({ venueRoleLookup: vi.fn(async () => "staff" as const) });

      const res = await put(scoped, PUT_V2_BODY, { authorization: "Bearer host" } as never);

      expect(res.statusCode).toBe(403);
      expect(svc.saveV2).not.toHaveBeenCalled();
      await scoped.close();
    });
  });

  describe("GET /days", () => {
    const day = {
      serviceDate: "2026-11-06",
      label: "Regular",
      scheduleId: "sch-1",
      serviceCount: 1,
      closures: [],
      bookingOpen: { online: true, phone: true, waitlist: true },
      services: [
        {
          venueServiceId: "vs-dinner",
          name: "Dinner",
          opensAt: 1020,
          lastSeatingAt: 1260,
          closesAt: 1320,
        },
      ],
    };

    it("returns one summary per date", async () => {
      svc.listDays.mockResolvedValueOnce([day]);

      const res = await app.inject({
        method: "GET",
        url: `${BASE}/days?from=2026-11-06&to=2026-11-06`,
        headers: ADMIN,
      });

      expect(res.statusCode).toBe(200);
      expect(AvailabilityDaySummarySchema.parse(res.json().data[0])).toEqual(day);
      expect(svc.listDays).toHaveBeenCalledWith(
        "venue-1",
        "2026-11-06",
        "2026-11-06",
        expect.any(Date)
      );
    });

    it.each([
      ["to before from", "from=2026-11-06&to=2026-11-05"],
      ["more than 62 days", "from=2026-01-01&to=2026-03-15"],
      ["not a date", "from=2026-13-01&to=2026-11-05"],
      ["calendar-impossible from date", "from=2026-02-31&to=2026-03-02"],
      ["calendar-impossible to date", "from=2026-04-28&to=2026-04-31"],
    ])("400s for %s", async (_label, query) => {
      const res = await app.inject({ method: "GET", url: `${BASE}/days?${query}`, headers: ADMIN });
      expect(res.statusCode).toBe(400);
      expect(svc.listDays).not.toHaveBeenCalled();
    });
  });

  describe("POST /v2/closures/impact", () => {
    const target = {
      kind: "exception" as const,
      exception: {
        id: "exc-new",
        kind: "closed" as const,
        startsOn: "2026-12-24",
        endsOn: "2026-12-24",
        source: "manual" as const,
      },
    };
    const post = (targetApp: FastifyInstance, payload: unknown = { target }, headers = ADMIN) =>
      targetApp.inject({
        method: "POST",
        url: `${BASE}/v2/closures/impact`,
        headers,
        payload: payload as object,
      });

    beforeEach(() => commandSvc.mayCloseV2.mockResolvedValue(true));

    it("returns the affected bookings", async () => {
      const impact = { reservations: 0, covers: 0, depositsHeld: 0, groups: [] };
      impactSvc.impactV2.mockResolvedValueOnce({ kind: "ok", impact });

      const res = await post(app);

      expect(res.statusCode).toBe(200);
      expect(ClosureImpactSchema.parse(res.json().data)).toEqual(impact);
      expect(impactSvc.impactV2).toHaveBeenCalledWith(
        "venue-1",
        expect.objectContaining({ kind: "exception" }),
        expect.any(Date),
        undefined,
        undefined
      );
    });

    it("answers a draft that does not validate with 422 invalid-config", async () => {
      const issues = [
        { path: "dateExceptions[0]", code: "exception_conflict", message: "Conflict." },
      ];
      impactSvc.impactV2.mockResolvedValueOnce({ kind: "invalid", issues });

      const res = await post(app);

      expect(res.statusCode).toBe(422);
      expect(res.json()).toMatchObject({ code: "invalid-config", issues });
    });

    it("400s a range that is too long, 404s an unknown venue", async () => {
      impactSvc.impactV2.mockResolvedValueOnce({ kind: "too_long" });
      expect((await post(app)).statusCode).toBe(400);
      impactSvc.impactV2.mockResolvedValueOnce({ kind: "not_found" });
      expect((await post(app)).statusCode).toBe(404);
    });

    const asHost = async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: {
          sub: "auth0|host",
          iss: "https://test.auth0.com/",
          aud: "https://api.example.com",
          permissions: [],
        },
        protectedHeader: { alg: "RS256" },
      } as never);
      return appWith({
        venueRoleLookup: vi.fn(async () => "staff" as const),
        venueMembershipLookup: vi.fn(async () => true),
      });
    };

    it("refuses a Host outside the emergency-close limits with 403", async () => {
      commandSvc.mayCloseV2.mockResolvedValueOnce(false);
      const scoped = await asHost();

      const res = await post(scoped, { target }, { authorization: "Bearer host" } as never);

      expect(res.statusCode).toBe(403);
      expect(impactSvc.impactV2).not.toHaveBeenCalled();
      await scoped.close();
    });

    it("lets a Host preview the emergency close the venue allows", async () => {
      commandSvc.mayCloseV2.mockResolvedValueOnce(true);
      impactSvc.impactV2.mockResolvedValueOnce({
        kind: "ok",
        impact: { reservations: 0, covers: 0, depositsHeld: 0, groups: [] },
      });
      const scoped = await asHost();

      const res = await post(scoped, { target }, { authorization: "Bearer host" } as never);

      expect(res.statusCode).toBe(200);
      await scoped.close();
    });
  });

  describe("POST /check", () => {
    const CHECK_BODY = { start: "2026-11-06T19:00:00.000Z", partySize: 4, channel: "phone" };
    const post = (payload: unknown = CHECK_BODY, headers: Record<string, string> = ADMIN) =>
      app.inject({
        method: "POST",
        url: `${BASE}/check`,
        headers,
        payload: payload as object,
      });

    it("returns the booking gate's verdict for the venue", async () => {
      const verdict = { kind: "soft", limits: ["pacing"], message: "This booking is over." };
      svc.check.mockResolvedValueOnce(verdict);

      const res = await post({ ...CHECK_BODY, tableId: "t1" });

      expect(res.statusCode).toBe(200);
      expect(AvailabilityCheckResultSchema.parse(res.json().data)).toEqual(verdict);
      expect(svc.check).toHaveBeenCalledWith(
        "venue-1",
        { ...CHECK_BODY, tableId: "t1" },
        expect.any(Date)
      );
    });

    it("400s for a non-phone channel", async () => {
      const res = await post({ ...CHECK_BODY, channel: "online" });
      expect(res.statusCode).toBe(400);
      expect(svc.check).not.toHaveBeenCalled();
    });

    it("401s without auth", async () => {
      const res = await post(CHECK_BODY, {});
      expect(res.statusCode).toBe(401);
      expect(svc.check).not.toHaveBeenCalled();
    });
  });

  describe("GET /trace", () => {
    const TRACE = {
      serviceDate: "2026-11-06",
      partySize: 4,
      channel: "online",
      day: {
        serviceDate: "2026-11-06",
        scheduleId: "sch-1",
        services: [],
        closures: [],
        bookingOpen: { online: true, phone: true, waitlist: true },
        explanation: [],
      },
      times: [
        {
          serviceId: "vs-1",
          serviceName: "Dinner",
          minute: 1020,
          time: "5:00 PM",
          startsAt: "2026-11-07T01:00:00.000Z",
          outcome: "removed",
          reason: { code: "no_free_table", suitableTables: 1 },
        },
      ],
      basis: "current_rules",
    };
    const get = (
      query = "date=2026-11-06&partySize=4",
      headers: Record<string, string> = ADMIN,
      target: FastifyInstance = app
    ) => target.inject({ method: "GET", url: `${BASE}/trace?${query}`, headers });

    it("returns the day trace for the venue, date and party", async () => {
      svc.traceDay.mockResolvedValueOnce(TRACE);

      const res = await get();

      expect(res.statusCode).toBe(200);
      expect(DayTraceResultSchema.parse(res.json().data)).toEqual(TRACE);
      expect(svc.traceDay).toHaveBeenCalledWith("venue-1", "2026-11-06", 4, expect.any(Date));
    });

    it("serialises a time removed by the online party limit", async () => {
      const limited = {
        ...TRACE,
        times: [
          { ...TRACE.times[0], reason: { code: "party_size", partySize: 4, maxPartySize: 2 } },
        ],
      };
      svc.traceDay.mockResolvedValueOnce(limited);

      const res = await get();

      expect(res.statusCode).toBe(200);
      expect(DayTraceResultSchema.parse(res.json().data)).toEqual(limited);
    });

    it("keeps the service's minimum on a time removed for too small a party (#14746)", async () => {
      const reason = { code: "party_size", partySize: 2, maxPartySize: 8, minPartySize: 6 };
      svc.traceDay.mockResolvedValueOnce({ ...TRACE, times: [{ ...TRACE.times[0], reason }] });

      const res = await get();

      expect(res.json().data.times[0].reason).toEqual(reason);
    });

    it("labels a past date as what today's rules produce", async () => {
      svc.traceDay.mockResolvedValueOnce({ ...TRACE, basis: "current_rules_past_date" });
      const res = await get("date=2020-01-01&partySize=2");
      expect(res.statusCode).toBe(200);
      expect(res.json().data.basis).toBe("current_rules_past_date");
    });

    it("400s a date more than a year ahead and a malformed query", async () => {
      expect((await get("date=2999-01-01&partySize=2")).statusCode).toBe(400);
      expect((await get("date=nope&partySize=2")).statusCode).toBe(400);
      expect((await get("date=2026-11-06&partySize=0")).statusCode).toBe(400);
      expect(svc.traceDay).not.toHaveBeenCalled();
    });

    it("400s a calendar-impossible date", async () => {
      for (const date of ["2026-02-31", "2026-04-31"]) {
        const res = await get(`date=${date}&partySize=2`);
        expect(res.statusCode).toBe(400);
        expect(res.json()).toMatchObject({
          status: 400,
          detail: expect.stringContaining("real date"),
        });
      }
      expect(svc.traceDay).not.toHaveBeenCalled();
    });

    it("404s an unknown venue", async () => {
      svc.traceDay.mockResolvedValueOnce(null);
      expect((await get()).statusCode).toBe(404);
    });

    it("401s without auth", async () => {
      expect((await get("date=2026-11-06&partySize=4", {})).statusCode).toBe(401);
      expect(svc.traceDay).not.toHaveBeenCalled();
    });

    it("403s staff of another venue", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: {
          sub: "auth0|other",
          iss: "https://test.auth0.com/",
          aud: "https://api.example.com",
          permissions: [],
        },
        protectedHeader: { alg: "RS256" },
      } as never);
      const other = await appWith({
        venueRoleLookup: vi.fn(async () => null),
        venueMembershipLookup: vi.fn(async () => false),
      });

      const res = await get(
        "date=2026-11-06&partySize=4",
        { authorization: "Bearer other" },
        other
      );

      expect(res.statusCode).toBe(403);
      expect(svc.traceDay).not.toHaveBeenCalled();
      await other.close();
    });
  });

  describe("GET /stay (#14745)", () => {
    const get = (query: string) =>
      app.inject({ method: "GET", url: `${BASE}/stay?${query}`, headers: ADMIN });

    it("returns how long the party stays", async () => {
      svc.stay.mockResolvedValueOnce({ minutes: 60 });

      const res = await get("start=2026-11-06T17:00:00.000Z&partySize=4");

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ data: { minutes: 60 } });
      expect(svc.stay).toHaveBeenCalledWith(
        "venue-1",
        { start: "2026-11-06T17:00:00.000Z", partySize: 4 },
        expect.any(Date)
      );
    });

    it("404s an unknown venue and 400s a start with no zone", async () => {
      svc.stay.mockResolvedValueOnce(null);
      expect((await get("start=2026-11-06T17:00:00.000Z&partySize=4")).statusCode).toBe(404);
      expect((await get("start=2026-11-06T17:00:00&partySize=4")).statusCode).toBe(400);
    });
  });

  describe("GET /walk", () => {
    const STEP = { gate: "venue_gate", index: 1, status: "pass", facts: { channel: "online" } };
    const walkResult = (channel: "online" | "phone", code?: string) => ({
      request: { date: "2026-11-06", time: "19:00", partySize: 4, channel },
      outcome: code ? "unavailable" : "available",
      ...(code ? { code, stoppedAt: 1 } : {}),
      softLimits: [],
      serviceDate: "2026-11-06",
      minute: 1140,
      steps: [code ? { ...STEP, status: "stop", code } : STEP],
    });
    const get = (
      query = "date=2026-11-06&time=19:00&partySize=4&channel=online",
      headers: Record<string, string> = ADMIN,
      target: FastifyInstance = app
    ) => target.inject({ method: "GET", url: `${BASE}/walk?${query}`, headers });

    it.each(["online", "phone"] as const)(
      "walks one %s request through the pipeline",
      async (channel) => {
        svc.walkRequest.mockResolvedValueOnce({ kind: "ok", result: walkResult(channel) });

        const res = await get(`date=2026-11-06&time=19:00&partySize=4&channel=${channel}`);

        expect(res.statusCode).toBe(200);
        expect(WalkResultSchema.parse(res.json().data)).toEqual(walkResult(channel));
        expect(svc.walkRequest).toHaveBeenCalledWith(
          "venue-1",
          { date: "2026-11-06", time: "19:00", partySize: 4, channel },
          expect.any(Date)
        );
      }
    );

    it("the reason codes the response carries are the pipeline's 14, in both channels", () => {
      expect([...WALK_REASON_CODES]).toEqual([...REASON_CODES]);
      expect(WALK_REASON_CODES).toHaveLength(14);
    });

    it("400s a time that does not exist on the venue's clock", async () => {
      svc.walkRequest.mockResolvedValueOnce({ kind: "nonexistent_time" });
      expect((await get()).statusCode).toBe(400);
    });

    it("400s a calendar-impossible date", async () => {
      const res = await get("date=2026-02-31&time=19:00&partySize=4&channel=online");
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({
        status: 400,
        detail: expect.stringContaining("real date"),
      });
      expect(svc.walkRequest).not.toHaveBeenCalled();
    });

    it("404s an unknown venue", async () => {
      svc.walkRequest.mockResolvedValueOnce({ kind: "venue_not_found" });
      expect((await get()).statusCode).toBe(404);
    });
  });

  describe("POST /v2/preview", () => {
    const PREVIEW = {
      draft: { changes: { upsert: {}, remove: {} } },
      scope: { from: "2026-11-01" },
      focusDate: "2026-11-02",
    };
    const result = {
      version: 3,
      days: [{ serviceDate: "2026-11-02", added: [1050], removed: [] }],
      focusDay: {
        serviceDate: "2026-11-02",
        label: "Regular",
        scheduleId: "sch-1",
        serviceCount: 0,
        closures: [],
        bookingOpen: { online: true, phone: true, waitlist: true },
        services: [],
      },
      stranded: { total: 0, offset: 0, items: [] },
    };
    const post = (a: FastifyInstance, payload: unknown = PREVIEW) =>
      a.inject({
        method: "POST",
        url: `${BASE}/v2/preview`,
        headers: ADMIN,
        payload: payload as never,
      });

    it("returns the V2 preview", async () => {
      svc.previewV2.mockResolvedValueOnce({ kind: "ok", result });

      const res = await post(app);

      expect(res.statusCode).toBe(200);
      expect(PreviewResultSchema.parse(res.json().data)).toEqual(result);
      expect(svc.previewV2).toHaveBeenCalledWith({
        venueId: "venue-1",
        body: expect.objectContaining({ strandedOffset: 0 }),
        now: expect.any(Date),
      });
    });

    it("answers a timeout with 503 preview-timeout", async () => {
      svc.previewV2.mockResolvedValueOnce({ kind: "timeout" });
      const res = await post(app);
      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ code: "preview-timeout" });
    });

    it("answers an invalid draft with 422 and the issue paths", async () => {
      const issues = [{ path: "weeklySchedules[0]", code: "x", message: "m" }];
      svc.previewV2.mockResolvedValueOnce({ kind: "invalid", issues });
      const res = await post(app);
      expect(res.statusCode).toBe(422);
      expect(res.json()).toMatchObject({ code: "invalid-config", issues });
    });

    it("answers an unknown venue with 404", async () => {
      svc.previewV2.mockResolvedValueOnce({ kind: "not_found" });
      expect((await post(app)).statusCode).toBe(404);
    });

    it("returns 401 without auth even when query/body are missing", async () => {
      expect((await app.inject({ method: "GET", url: `${BASE}/days` })).statusCode).toBe(401);
      expect((await app.inject({ method: "PUT", url: `${BASE}/v2/config` })).statusCode).toBe(401);
      expect((await app.inject({ method: "POST", url: `${BASE}/v2/preview` })).statusCode).toBe(
        401
      );
      expect(
        (await app.inject({ method: "POST", url: `${BASE}/v2/closures/impact` })).statusCode
      ).toBe(401);
      expect(svc.saveV2).not.toHaveBeenCalled();
      expect(svc.listDays).not.toHaveBeenCalled();
      expect(svc.previewV2).not.toHaveBeenCalled();
    });
  });
});
