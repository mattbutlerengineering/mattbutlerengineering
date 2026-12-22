import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import type { VenueRoleLookup } from "@mbe/auth/fastify";
import {
  AVAILABILITY_CONFIG_PREFIX,
  AvailabilityCheckResultSchema,
  AvailabilityConfigProblemSchema,
  AvailabilityConfigSaveResultSchema,
  AvailabilityConfigStateSchema,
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

const CONFIG = {
  schedules: [{ id: "sch-1", name: "Regular", kind: "regular", isRegular: true }],
  venueServices: [],
  scheduleServices: [],
  assignments: [],
  dateRules: [],
};

const PUT_BODY = {
  expectedVersion: 2,
  changes: { upsert: {}, remove: {} },
  scopeConflicts: "keep",
};

const svc = {
  get: vi.fn(),
  listDays: vi.fn(),
  save: vi.fn(),
  check: vi.fn(),
  traceDay: vi.fn(),
  walkRequest: vi.fn(),
  preview: vi.fn(),
};
const impactSvc = { impact: vi.fn() };
const commandSvc = { mayClose: vi.fn(), create: vi.fn(), reopen: vi.fn() };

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

describe("availability config routes", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;

  // One app per file: every service is an injected mock that resetAllMocks()
  // clears, and the rate-limit bucket is rotated per test (perTestClientIp).
  // The few tests that need a different lookup build their own app via appWith().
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

  describe("GET /config", () => {
    it("returns the config, its version and source", async () => {
      svc.get.mockResolvedValueOnce({ config: CONFIG, version: 0, source: "legacy" });

      const res = await app.inject({ method: "GET", url: `${BASE}/config`, headers: ADMIN });

      expect(res.statusCode).toBe(200);
      const data = res.json().data;
      expect(AvailabilityConfigStateSchema.parse(data)).toEqual({
        config: CONFIG,
        version: 0,
        source: "legacy",
      });
      expect(svc.get).toHaveBeenCalledWith("venue-1", expect.any(Date));
    });

    // #8259 (Sentry HOSPITALITY-H, release 37de61b8b): the client rejected
    // `dateRules[0].payload` — a tonight rule that reached it as `{ version: 1 }`.
    // The response serializer chose the first union branch (pacing) for every
    // payload because toResponseJsonSchema stripped `required`; fixed by #7736.
    // This pins it at the route: every rule kind survives serialization and
    // parses with the client's schema. Fails 4 tonight cases with #7736 reverted.
    it.each([
      ["tonight pacing", { kind: "tonight", payload: { version: 1, pacing: { covers: 8 } } }],
      ["tonight close early", { kind: "tonight", payload: { version: 1, closeAt: 1260 } }],
      [
        "tonight stop",
        { kind: "tonight", payload: { version: 1, stop: { from: 1140, to: 1200 } } },
      ],
      [
        "special hours",
        {
          kind: "special_hours",
          payload: {
            version: 1,
            services: [
              {
                venueServiceId: "vs-1",
                opensAt: 1020,
                lastSeatingAt: 1260,
                closesAt: 1320,
                seating: { version: 1, interval: 30 },
                bookingTypes: ["online"],
              },
            ],
          },
        },
      ],
      [
        "tonight block tables (as stored)",
        {
          kind: "tonight",
          targetKind: "tables",
          tableIds: ["t-1"],
          venueServiceId: null,
          bookingTypes: [],
          repeat: null,
          window: null,
          seriesId: null,
          guestMessage: null,
          staffNote: null,
          expiresAt: "2026-10-27T07:00:00.000Z",
          payload: { version: 1, stop: { from: 0, to: 1439 } },
        },
      ],
      [
        "tonight pause online (as stored)",
        {
          kind: "tonight",
          targetKind: "booking",
          bookingTypes: ["online"],
          expiresAt: null,
          payload: { version: 1, stop: { from: 0, to: 1439 } },
        },
      ],
      [
        "special hours with fixed seatings",
        {
          kind: "special_hours",
          payload: {
            version: 1,
            services: [
              {
                venueServiceId: "vs-1",
                opensAt: 1020,
                lastSeatingAt: 1260,
                closesAt: 1320,
                seating: { version: 1, fixed: [1080, 1200] },
                bookingTypes: ["online"],
              },
            ],
          },
        },
      ],
      ["closure", { kind: "closure" }],
      ["skip", { kind: "skip" }],
      ["use schedule", { kind: "use_schedule", useScheduleId: "sch-1" }],
    ])("serializes a %s date rule so the client schema accepts it (#8259)", async (_l, rule) => {
      const dateRule = {
        id: "rule-1",
        targetKind: "venue",
        startsOn: "2026-10-26",
        endsOn: "2026-10-26",
        ...rule,
      };
      const config = { ...CONFIG, dateRules: [dateRule] };
      svc.get.mockResolvedValueOnce({ config, version: 3, source: "rows" });

      const res = await app.inject({ method: "GET", url: `${BASE}/config`, headers: ADMIN });

      expect(res.statusCode).toBe(200);
      const parsed = AvailabilityConfigStateSchema.safeParse(res.json().data);
      expect(parsed.error?.issues).toBeUndefined();
      expect(parsed.data?.config.dateRules[0]).toMatchObject(rule);
    });

    it("404s for an unknown venue", async () => {
      svc.get.mockResolvedValueOnce(null);
      const res = await app.inject({ method: "GET", url: `${BASE}/config`, headers: ADMIN });
      expect(res.statusCode).toBe(404);
    });

    it("401s without auth", async () => {
      const res = await app.inject({ method: "GET", url: `${BASE}/config` });
      expect(res.statusCode).toBe(401);
      expect(svc.get).not.toHaveBeenCalled();
    });
  });

  describe("PUT /config", () => {
    const put = (target: FastifyInstance, payload: unknown = PUT_BODY, headers = ADMIN) =>
      target.inject({ method: "PUT", url: `${BASE}/config`, headers, payload: payload as object });

    it("saves and returns the new version and change id", async () => {
      svc.save.mockResolvedValueOnce({ kind: "saved", version: 3, changeId: "chg-1" });

      const res = await put(app);

      expect(res.statusCode).toBe(200);
      expect(AvailabilityConfigSaveResultSchema.parse(res.json().data)).toEqual({
        version: 3,
        changeId: "chg-1",
      });
      expect(svc.save).toHaveBeenCalledWith(
        expect.objectContaining({ venueId: "venue-1", body: PUT_BODY, actorId: expect.any(String) })
      );
    });

    const ROW = {
      id: "ss-1",
      scheduleId: "sch-1",
      venueServiceId: "vs-dinner",
      opensAt: 1020,
      lastSeatingAt: 1260,
      closesAt: 1320,
      seating: { version: 1, interval: 15 },
      bookingTypes: ["online", "phone"],
    };
    const savedRow = () => svc.save.mock.calls[0]![0].body.changes.upsert.scheduleServices[0];

    it("saves a varied week and hands the store the days and hour sets as sent", async () => {
      svc.save.mockResolvedValueOnce({ kind: "saved", version: 3, changeId: "chg-2" });
      const varied = {
        ...ROW,
        weekdays: [1, 2, 3, 4],
        dayHours: {
          version: 1,
          sets: [{ ...ROW, weekdays: [5], closesAt: 1380, lastSeatingAt: 1320 }],
        },
      };
      const payload = {
        ...PUT_BODY,
        changes: { upsert: { scheduleServices: [varied] }, remove: {} },
      };

      const res = await put(app, payload);

      expect(res.statusCode).toBe(200);
      expect(res.json().data).toEqual({ version: 3, changeId: "chg-2" });
      expect(savedRow()).toEqual(varied);
    });

    it("refuses a row that omits the two fields, so a stale client cannot erase a varied week", async () => {
      // A client loaded at the current version (a varied week is stored) builds a fresh
      // row without `weekdays` and `dayHours`: defaulting them would erase the week.
      const payload = { ...PUT_BODY, changes: { upsert: { scheduleServices: [ROW] }, remove: {} } };

      const res = await put(app, payload);

      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ status: 400, title: expect.any(String) });
      expect(res.json().detail).toContain("scheduleServices/0");
      expect(res.json().detail).toContain("weekdays");
      expect(svc.save).not.toHaveBeenCalled();
    });

    it.each(["weekdays", "dayHours"])("refuses a row that omits only %s", async (field) => {
      const row = { ...ROW, weekdays: [], dayHours: { version: 1, sets: [] } } as Record<
        string,
        unknown
      >;
      delete row[field];
      const payload = { ...PUT_BODY, changes: { upsert: { scheduleServices: [row] }, remove: {} } };

      const res = await put(app, payload);

      expect(res.statusCode).toBe(400);
      expect(JSON.stringify(res.json())).toContain(field);
      expect(svc.save).not.toHaveBeenCalled();
    });

    it("answers a weekday_clash with 422 invalid-config and the issue paths", async () => {
      svc.save.mockResolvedValueOnce({
        kind: "invalid",
        issues: [
          {
            code: "weekday_clash",
            path: "scheduleServices[0].dayHours.sets[0].weekdays",
            message: "Tuesday is claimed twice.",
            weekday: 1,
          },
        ],
      });

      const res = await put(app);

      expect(res.statusCode).toBe(422);
      const problem = AvailabilityConfigProblemSchema.parse(res.json());
      expect(problem).toMatchObject({
        code: "invalid-config",
        issues: [
          expect.objectContaining({
            code: "weekday_clash",
            path: "scheduleServices[0].dayHours.sets[0].weekdays",
          }),
        ],
      });
    });

    it("answers a stale version with 409 version-conflict naming the winning change", async () => {
      const winningChange = {
        id: "chg-9",
        actorId: "auth0|ana",
        at: "2026-10-25T18:42:00.000Z",
        kind: "config",
        summary: "Availability updated: 1 added, 0 changed, 0 removed",
      };
      svc.save.mockResolvedValueOnce({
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

    it("sends every change since the draft's version through response validation", async () => {
      const change = (id: string, minute: number) => ({
        id,
        actorId: `auth0|${id}`,
        at: `2026-10-25T18:0${minute}:00.000Z`,
        kind: "config",
        summary: "Availability updated: 1 added, 0 changed, 0 removed",
      });
      svc.save.mockResolvedValueOnce({
        kind: "version_conflict",
        winningChange: change("B", 2),
        currentVersion: 6,
        changesSince: { total: 3, changes: [change("B", 2), change("A", 1)] },
      });

      const res = await put(app, { ...PUT_BODY, expectedVersion: 3 });

      expect(res.statusCode).toBe(409);
      const problem = AvailabilityConfigProblemSchema.parse(res.json());
      expect(problem.changesSince).toEqual({
        total: 3,
        changes: [change("B", 2), change("A", 1)],
      });
    });

    it("omits changesSince when the service sends none (an older conflict shape)", async () => {
      svc.save.mockResolvedValueOnce({
        kind: "version_conflict",
        winningChange: null,
        currentVersion: 6,
      });

      const res = await put(app);

      expect(res.statusCode).toBe(409);
      expect(res.json()).not.toHaveProperty("changesSince");
    });

    it("answers an invalid config with 422 and the issue paths", async () => {
      const issues = [
        {
          path: "scheduleServices[0].lastSeatingAt",
          code: "last_seating_after_close",
          message: "Last seating can't be after closing.",
        },
      ];
      svc.save.mockResolvedValueOnce({ kind: "invalid", issues });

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
      svc.save.mockResolvedValueOnce({ kind: "stranded", reservations });

      const res = await put(app);

      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ code: "stranded-bookings", reservations });
    });

    it("rejects a malformed body before the store", async () => {
      const res = await put(app, { changes: {} });
      expect(res.statusCode).toBe(400);
      expect(svc.save).not.toHaveBeenCalled();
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

      const res = await put(scoped, PUT_BODY, { authorization: "Bearer host" } as never);

      expect(res.statusCode).toBe(403);
      expect(svc.save).not.toHaveBeenCalled();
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
    ])("400s for %s", async (_label, query) => {
      const res = await app.inject({ method: "GET", url: `${BASE}/days?${query}`, headers: ADMIN });
      expect(res.statusCode).toBe(400);
      expect(svc.listDays).not.toHaveBeenCalled();
    });
  });

  describe("POST /closures/impact", () => {
    const rule = {
      id: "dr-new",
      kind: "closure",
      targetKind: "venue",
      startsOn: "2026-12-24",
      endsOn: "2026-12-24",
    };
    const post = (target: FastifyInstance, payload: unknown = { rule }, headers = ADMIN) =>
      target.inject({
        method: "POST",
        url: `${AVAILABILITY_CONFIG_PREFIX}/venue-1/closures/impact`,
        headers,
        payload: payload as object,
      });

    beforeEach(() => commandSvc.mayClose.mockResolvedValue(true));

    it("sends each booking's proposed move start, and a null one, through the response schema", async () => {
      const reservation = {
        id: "r1",
        startTime: "2026-12-25T04:00:00.000Z",
        endTime: "2026-12-25T05:30:00.000Z",
        partySize: 4,
        guestName: "Rivera",
        deposit: null,
        runsIntoClosure: false,
      };
      const impact = {
        reservations: 2,
        covers: 8,
        depositsHeld: 0,
        groups: [
          {
            groupKey: "2026-12-24:shortened",
            date: "2026-12-24",
            kind: "shortened",
            covers: 8,
            depositsHeld: 0,
            reservations: [
              { ...reservation, proposedStart: "2026-12-25T02:00:00.000Z" },
              { ...reservation, id: "r2", proposedStart: null },
            ],
          },
        ],
      };
      impactSvc.impact.mockResolvedValueOnce({ kind: "ok", impact });

      const res = await post(app);

      expect(res.statusCode).toBe(200);
      const sent = ClosureImpactSchema.parse(res.json().data);
      expect(sent.groups[0]!.reservations.map((r) => r.proposedStart)).toEqual([
        "2026-12-25T02:00:00.000Z",
        null,
      ]);
    });

    it("returns the affected bookings", async () => {
      const impact = { reservations: 0, covers: 0, depositsHeld: 0, groups: [] };
      impactSvc.impact.mockResolvedValueOnce({ kind: "ok", impact });

      const res = await post(app);

      expect(res.statusCode).toBe(200);
      expect(ClosureImpactSchema.parse(res.json().data)).toEqual(impact);
      expect(impactSvc.impact).toHaveBeenCalledWith(
        "venue-1",
        expect.objectContaining(rule),
        expect.any(Date),
        undefined,
        undefined
      );
    });

    it("previews a series edit against the rows it replaces", async () => {
      const impact = { reservations: 0, covers: 0, depositsHeld: 0, groups: [] };
      impactSvc.impact.mockResolvedValueOnce({ kind: "ok", impact });
      const alongside = { upsert: [], remove: ["dr-old"] };

      const res = await post(app, { rule, alongside });

      expect(res.statusCode).toBe(200);
      expect(impactSvc.impact).toHaveBeenCalledWith(
        "venue-1",
        expect.objectContaining(rule),
        expect.any(Date),
        undefined,
        alongside
      );
    });

    it("refuses a Host a series edit, even when the draft is an emergency close", async () => {
      commandSvc.mayClose.mockResolvedValueOnce(true);
      const scoped = await asHost();

      const res = await post(scoped, { rule, alongside: { upsert: [], remove: ["dr-old"] } }, {
        authorization: "Bearer host",
      } as never);

      expect(res.statusCode).toBe(403);
      expect(impactSvc.impact).not.toHaveBeenCalled();
      await scoped.close();
    });

    it("answers a draft that does not validate with 422 invalid-config", async () => {
      const issues = [{ path: "dateRules[0]", code: "unknown_reference", message: "Unknown." }];
      impactSvc.impact.mockResolvedValueOnce({ kind: "invalid", issues });

      const res = await post(app);

      expect(res.statusCode).toBe(422);
      expect(res.json()).toMatchObject({ code: "invalid-config", issues });
    });

    it("400s a range that is too long, 404s an unknown venue", async () => {
      impactSvc.impact.mockResolvedValueOnce({ kind: "too_long" });
      expect((await post(app)).statusCode).toBe(400);
      impactSvc.impact.mockResolvedValueOnce({ kind: "not_found" });
      expect((await post(app)).statusCode).toBe(404);
    });

    it("rejects a malformed body before the store", async () => {
      expect((await post(app, {})).statusCode).toBe(400);
      expect(impactSvc.impact).not.toHaveBeenCalled();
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
      commandSvc.mayClose.mockResolvedValueOnce(false);
      const scoped = await asHost();

      const res = await post(scoped, { rule }, { authorization: "Bearer host" } as never);

      expect(res.statusCode).toBe(403);
      expect(commandSvc.mayClose).toHaveBeenCalledWith(
        "venue-1",
        false,
        expect.anything(),
        expect.any(Date)
      );
      expect(impactSvc.impact).not.toHaveBeenCalled();
      await scoped.close();
    });

    it("lets a Host preview the emergency close the venue allows", async () => {
      commandSvc.mayClose.mockResolvedValueOnce(true);
      impactSvc.impact.mockResolvedValueOnce({
        kind: "ok",
        impact: { reservations: 0, covers: 0, depositsHeld: 0, groups: [] },
      });
      const scoped = await asHost();

      const res = await post(scoped, { rule }, { authorization: "Bearer host" } as never);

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
        {
          authorization: "Bearer other",
        },
        other
      );

      expect(res.statusCode).toBe(403);
      expect(svc.traceDay).not.toHaveBeenCalled();
      await other.close();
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

    it("defaults the channel to online", async () => {
      svc.walkRequest.mockResolvedValueOnce({ kind: "ok", result: walkResult("online") });
      await get("date=2026-11-06&time=19:00&partySize=4");
      expect(svc.walkRequest).toHaveBeenCalledWith(
        "venue-1",
        expect.objectContaining({ channel: "online" }),
        expect.any(Date)
      );
    });

    it("the reason codes the response carries are the pipeline's 14, in both channels", () => {
      expect([...WALK_REASON_CODES]).toEqual([...REASON_CODES]);
      expect(WALK_REASON_CODES).toHaveLength(14);
    });

    it.each(REASON_CODES.flatMap((code) => [[code, "online"] as const, [code, "phone"] as const]))(
      "returns a refusal coded %s on the %s channel",
      async (code, channel) => {
        svc.walkRequest.mockResolvedValueOnce({ kind: "ok", result: walkResult(channel, code) });

        const res = await get(`date=2026-11-06&time=19:00&partySize=4&channel=${channel}`);

        expect(res.statusCode).toBe(200);
        expect(WalkResultSchema.parse(res.json().data)).toMatchObject({
          code,
          outcome: "unavailable",
        });
      }
    );

    it("400s a time that does not exist on the venue's clock", async () => {
      svc.walkRequest.mockResolvedValueOnce({ kind: "nonexistent_time" });
      expect((await get()).statusCode).toBe(400);
    });

    it("400s a date more than a year ahead and a malformed query", async () => {
      expect((await get("date=2999-01-01&time=19:00&partySize=2")).statusCode).toBe(400);
      expect((await get("date=2026-11-06&time=7pm&partySize=2")).statusCode).toBe(400);
      expect((await get("date=2026-11-06&time=19:00&partySize=0")).statusCode).toBe(400);
      expect((await get("date=2026-11-06&time=19:00&partySize=2&channel=fax")).statusCode).toBe(
        400
      );
      expect(svc.walkRequest).not.toHaveBeenCalled();
    });

    it("404s an unknown venue", async () => {
      svc.walkRequest.mockResolvedValueOnce({ kind: "venue_not_found" });
      expect((await get()).statusCode).toBe(404);
    });

    it("401s without auth", async () => {
      expect((await get("date=2026-11-06&time=19:00&partySize=4", {})).statusCode).toBe(401);
      expect(svc.walkRequest).not.toHaveBeenCalled();
    });
  });

  describe("POST /preview", () => {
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
        url: `${BASE}/preview`,
        headers: ADMIN,
        payload: payload as never,
      });

    it("returns the preview, defaulting the scope conflict mode and page offset", async () => {
      svc.preview.mockResolvedValueOnce({ kind: "ok", result });

      const res = await post(app);

      expect(res.statusCode).toBe(200);
      expect(PreviewResultSchema.parse(res.json().data)).toEqual(result);
      expect(svc.preview).toHaveBeenCalledWith({
        venueId: "venue-1",
        body: expect.objectContaining({ strandedOffset: 0 }),
        now: expect.any(Date),
      });
      expect(svc.preview.mock.calls[0]?.[0].body.draft.scopeConflicts).toBe("keep");
    });

    it("answers a timeout with 503 preview-timeout", async () => {
      svc.preview.mockResolvedValueOnce({ kind: "timeout" });
      const res = await post(app);
      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ code: "preview-timeout" });
    });

    it("answers an invalid draft with 422 and the issue paths", async () => {
      const issues = [{ path: "schedules[0]", code: "x", message: "m" }];
      svc.preview.mockResolvedValueOnce({ kind: "invalid", issues });
      const res = await post(app);
      expect(res.statusCode).toBe(422);
      expect(res.json()).toMatchObject({ code: "invalid-config", issues });
    });

    it("answers an unknown venue with 404", async () => {
      svc.preview.mockResolvedValueOnce({ kind: "not_found" });
      expect((await post(app)).statusCode).toBe(404);
    });

    it("rejects a malformed body before the store", async () => {
      const res = await post(app, { ...PREVIEW, scope: [] });
      expect(res.statusCode).toBe(400);
      expect(svc.preview).not.toHaveBeenCalled();
    });

    it("returns 401 without auth even when query/body are missing", async () => {
      expect((await app.inject({ method: "PUT", url: `${BASE}/config` })).statusCode).toBe(401);
      expect((await app.inject({ method: "GET", url: `${BASE}/days` })).statusCode).toBe(401);
      expect((await app.inject({ method: "POST", url: `${BASE}/preview` })).statusCode).toBe(401);
      expect((await app.inject({ method: "PUT", url: `${BASE}/v2/config` })).statusCode).toBe(401);
      expect((await app.inject({ method: "POST", url: `${BASE}/v2/preview` })).statusCode).toBe(
        401
      );
      expect(
        (await app.inject({ method: "POST", url: `${BASE}/v2/closures/impact` })).statusCode
      ).toBe(401);
      expect(svc.save).not.toHaveBeenCalled();
      expect(svc.listDays).not.toHaveBeenCalled();
      expect(svc.preview).not.toHaveBeenCalled();
    });
  });
});
