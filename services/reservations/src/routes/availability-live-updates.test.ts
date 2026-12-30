import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { AVAILABILITY_CONFIG_PREFIX } from "@mbe/types";
import { buildApp } from "../app.js";
import { ReservationEventEmitter } from "../services/events.js";
import { perTestClientIp } from "../test/per-test-client-ip.js";

const configService = { saveV2: vi.fn() };
const changesService = { revert: vi.fn() };
const tonightService = { set: vi.fn(), end: vi.fn() };
const closureService = {
  createV2: vi.fn(),
  createManyV2: vi.fn(),
  reopenV2: vi.fn(),
  isTablePause: vi.fn(),
};

const sectionService = { delete: vi.fn() };

const VENUE = `${AVAILABILITY_CONFIG_PREFIX}/venue-1`;
const V2 = `${VENUE}/availability/v2`;
const outcomes = { cancel: 0, move: 0, keep_notify: 0, keep_silent: 0 };
const version = { version: 5, changeId: "chg-1" };
const closureResult = { ruleId: "exc-new", ...version, outcomes };
const tonightResult = {
  ...closureResult,
  serviceDate: "2026-10-25",
  expiresAt: "2026-10-26T07:00:00.000Z",
};
const target = {
  kind: "exception",
  exception: {
    id: "exc-new",
    kind: "closed",
    startsOn: "2026-12-24",
    endsOn: "2026-12-24",
    source: "manual",
  },
};
const change = { expectedVersion: 4, changes: { upsert: {}, remove: {} } };
const pause = { expectedVersion: 4, ruleId: "t-new", change: { type: "pause_online" } };
const batch = { expectedVersion: 4, items: [{ target, decisions: [] }] };

type Write = [
  what: string,
  method: "POST" | "PUT" | "DELETE",
  url: string,
  body: object | undefined,
  save: ReturnType<typeof vi.fn>,
  outcome: object,
];

const WRITES: Write[] = [
  [
    "saved hours",
    "PUT",
    `${V2}/config`,
    change,
    configService.saveV2,
    { kind: "saved", ...version },
  ],
  [
    "a closure",
    "POST",
    `${V2}/closures`,
    { expectedVersion: 4, target, decisions: [] },
    closureService.createV2,
    { kind: "saved", result: closureResult },
  ],
  [
    "several closures",
    "POST",
    `${V2}/closures/batch`,
    batch,
    closureService.createManyV2,
    { kind: "saved", result: { version: 5, results: [closureResult] } },
  ],
  [
    "a reopened closure",
    "DELETE",
    `${V2}/closures/exc-new`,
    { tellCancelledGuests: false },
    closureService.reopenV2,
    { kind: "reopened", result: version },
  ],
  [
    "a Tonight change",
    "POST",
    `${VENUE}/tonight`,
    pause,
    tonightService.set,
    { kind: "saved", result: tonightResult },
  ],
  [
    "an ended Tonight change",
    "DELETE",
    `${VENUE}/tonight/t-new`,
    undefined,
    tonightService.end,
    { kind: "ended", result: version },
  ],
  [
    "an undone change",
    "POST",
    `${VENUE}/availability/changes/chg-1/revert`,
    { expectedVersion: 4 },
    changesService.revert,
    { kind: "saved", ...version },
  ],
];

describe("live updates for availability writes (#14959)", () => {
  let app: FastifyInstance;
  let nextTest: () => void;
  const originalEnv = process.env;
  const events = new ReservationEventEmitter();
  const sent: string[] = [];
  events.onChange((event) => {
    if (event.type === "availability:changed") sent.push(event.venueId);
  });

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
      AUTH_BYPASS_IN_TESTS: "true",
    };
    app = await buildApp({
      logger: false,
      reservationEvents: events,
      services: {
        availabilityConfigService: configService,
        availabilityChangesService: changesService,
        tonightCommandService: tonightService,
        closureCommandService: closureService,
        floorPlanSectionService: sectionService,
      } as never,
    });
    await app.ready();
    ({ nextTest } = perTestClientIp(app));
  });

  beforeEach(() => nextTest());

  afterEach(() => {
    sent.length = 0;
    vi.resetAllMocks();
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  const send = ([, method, url, body]: Write) =>
    app.inject({
      method,
      url,
      headers: { "x-auth-bypass": "true", "idempotency-key": "k-1" },
      ...(body ? { payload: body } : {}),
    });

  it.each(WRITES)("tells other screens about %s", async (...write) => {
    const [, , , , save, outcome] = write;
    save.mockResolvedValueOnce(outcome);
    const response = await send(write);
    expect(response.statusCode, response.body).toBe(200);
    expect(sent).toEqual(["venue-1"]);
  });

  // Deleting a closed section rewrites its closure as a closure of its tables.
  it("tells other screens about a deleted section", async () => {
    const remove = () =>
      app.inject({
        method: "DELETE",
        url: "/api/v1/floor-plan-sections/sec-1?venueId=venue-1",
        headers: { "x-auth-bypass": "true" },
      });
    sectionService.delete.mockResolvedValueOnce(false);
    expect((await remove()).statusCode).toBe(404);
    expect(sent).toEqual([]);

    sectionService.delete.mockResolvedValueOnce(true);
    expect((await remove()).statusCode).toBe(204);
    expect(sent).toEqual(["venue-1"]);
  });

  it.each(WRITES)("says nothing when %s is refused", async (...write) => {
    const [, , , , save] = write;
    save.mockResolvedValueOnce({ kind: "version_conflict", winningChange: null });
    const response = await send(write);
    expect(response.statusCode).toBeGreaterThanOrEqual(400);
    expect(sent).toEqual([]);
  });
});
