import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { AVAILABILITY_CONFIG_PREFIX } from "@mbe/types";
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

/**
 * A write-scoped token may only pause and resume tables (#9778, ADR-041): the
 * V2 closure routes accept exactly the non-windowed, non-repeating table block
 * shape `pause_tables` sends, and a reopen only of a block stored as a table pause.
 */
const WRITER = { authorization: "Bearer mbe_pat_writer", "idempotency-key": "k-1" };
const SESSION = { authorization: "Bearer a.jwt.token", "idempotency-key": "k-1" };
const READ_ONLY_TYPE = "urn:mbe:problem:token-read-only";
const V2_URL = `${AVAILABILITY_CONFIG_PREFIX}/venue-1/availability/v2/closures`;

const tokens = {
  mint: vi.fn(),
  list: vi.fn(async () => []),
  revoke: vi.fn(),
  authenticate: vi.fn(),
};
const commandSvc = {
  mayCloseV2: vi.fn(async () => true),
  createV2: vi.fn(),
  createManyV2: vi.fn(),
  reopenV2: vi.fn(),
  isTablePause: vi.fn(),
};
const impactSvc = { impactV2: vi.fn() };
const auditSvc = { record: vi.fn(), recordStatus: vi.fn() };

const tableBlockV2 = {
  id: "blk-pause",
  targetKind: "table",
  tableIds: ["t-patio-1", "t-patio-2"],
  startsOn: "2026-12-01",
  endsOn: "2026-12-03",
  repeatWeekdays: [],
  excludedDates: [],
  window: null,
  source: "manual",
};
const SAVED = {
  kind: "saved",
  result: {
    ruleId: "blk-pause",
    version: 5,
    changeId: "chg-1",
    outcomes: { cancel: 0, move: 0, keep_notify: 0, keep_silent: 0 },
  },
};
const REOPENED = {
  kind: "reopened",
  result: { version: 6, changeId: "chg-2", notified: 0, stillClosed: null },
};

describe("write-scoped token on the V2 closure routes (#9778, ADR-041)", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;
  let nextTest: () => void;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
    };
    delete process.env.AUTH_BYPASS_IN_TESTS;
    app = await buildApp({
      logger: false,
      services: {
        accessTokenService: tokens as never,
        accessTokenAuditService: auditSvc as never,
        closureCommandService: commandSvc as never,
        closureImpactService: impactSvc as never,
      },
      venueMembershipLookup: async () => true,
      venueRoleLookup: async () => "manager" as const,
    });
    await app.ready();
    ({ nextTest } = perTestClientIp(app));
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  beforeEach(() => {
    nextTest();
    tokens.authenticate.mockImplementation(async (t: string) =>
      t === "mbe_pat_writer" ? { id: "tok-2", userSub: "auth0|me", write: true } : null
    );
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: { sub: "auth0|me", iss: "https://test.auth0.com/", aud: "https://api.example.com" },
      protectedHeader: { alg: "RS256" },
    } as never);
    auditSvc.record.mockResolvedValue("audit-1");
    auditSvc.recordStatus.mockResolvedValue(undefined);
    commandSvc.mayCloseV2.mockResolvedValue(true);
    commandSvc.createV2.mockResolvedValue(SAVED);
    commandSvc.reopenV2.mockResolvedValue(REOPENED);
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  it("allows a write-scoped PAT to create a non-windowed, non-repeating table block", async () => {
    const res = await app.inject({
      method: "POST",
      url: V2_URL,
      headers: WRITER,
      payload: {
        expectedVersion: 4,
        target: { kind: "block", block: tableBlockV2 },
        decisions: [],
      },
    });
    expect(res.statusCode).toBe(200);
    expect(commandSvc.createV2).toHaveBeenCalledOnce();
    expect(auditSvc.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tokenId: "tok-2",
        method: "POST",
        route: `${AVAILABILITY_CONFIG_PREFIX}/:id/availability/v2/closures`,
        venueId: "venue-1",
      })
    );
    expect(auditSvc.recordStatus).toHaveBeenCalledWith("audit-1", res.statusCode);
  });

  it("writes no audit row for a session caller (#9780)", async () => {
    await app.inject({
      method: "POST",
      url: V2_URL,
      headers: SESSION,
      payload: {
        expectedVersion: 4,
        target: { kind: "block", block: tableBlockV2 },
        decisions: [],
      },
    });
    expect(auditSvc.record).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a windowed table block",
      {
        kind: "block",
        block: { ...tableBlockV2, window: { version: 1, from: 1080, to: 1200 } },
      },
    ],
    ["a repeating table block", { kind: "block", block: { ...tableBlockV2, repeatWeekdays: [5] } }],
    [
      "a section block",
      {
        kind: "block",
        block: {
          id: "blk-sec",
          targetKind: "section",
          sectionId: "sec-1",
          startsOn: "2026-12-01",
          endsOn: "2026-12-01",
          repeatWeekdays: [],
          excludedDates: [],
          source: "manual",
        },
      },
    ],
    [
      "a venue block",
      {
        kind: "block",
        block: {
          id: "blk-v",
          targetKind: "venue",
          startsOn: "2026-12-01",
          endsOn: "2026-12-01",
          repeatWeekdays: [],
          excludedDates: [],
          source: "manual",
        },
      },
    ],
    [
      "a channel block",
      {
        kind: "block",
        block: {
          id: "blk-c",
          targetKind: "channel",
          channels: ["online"],
          startsOn: "2026-12-01",
          endsOn: "2026-12-01",
          repeatWeekdays: [],
          excludedDates: [],
          source: "manual",
        },
      },
    ],
    [
      "a DateException",
      {
        kind: "exception",
        exception: {
          id: "exc-1",
          kind: "closed",
          startsOn: "2026-12-01",
          endsOn: "2026-12-01",
          source: "manual",
        },
      },
    ],
  ])("rejects %s from a write-scoped PAT with 403", async (_label, target) => {
    const res = await app.inject({
      method: "POST",
      url: V2_URL,
      headers: WRITER,
      payload: { expectedVersion: 4, target, decisions: [] },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().type).toBe(READ_ONLY_TYPE);
    expect(commandSvc.createV2).not.toHaveBeenCalled();
  });

  it("refuses decisions on affected bookings", async () => {
    const res = await app.inject({
      method: "POST",
      url: V2_URL,
      headers: WRITER,
      payload: {
        expectedVersion: 4,
        target: { kind: "block", block: tableBlockV2 },
        decisions: [{ groupKey: "2026-12-01:closed", action: "cancel" }],
      },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().type).toBe(READ_ONLY_TYPE);
    expect(commandSvc.createV2).not.toHaveBeenCalled();
  });

  it("previews V2 closure impact for a token without saving anything", async () => {
    impactSvc.impactV2.mockResolvedValue({
      kind: "ok",
      impact: { reservations: 0, covers: 0, depositsHeld: 0, groups: [] },
    });
    await app.inject({
      method: "POST",
      url: `${V2_URL}/impact`,
      headers: WRITER,
      payload: { target: { kind: "block", block: tableBlockV2 } },
    });
    expect(impactSvc.impactV2).toHaveBeenCalledOnce();
    expect(commandSvc.createV2).not.toHaveBeenCalled();
    expect(commandSvc.createManyV2).not.toHaveBeenCalled();
    expect(commandSvc.reopenV2).not.toHaveBeenCalled();
  });

  it("allows resuming a stored V2 table block and rejects non-table blocks", async () => {
    commandSvc.isTablePause.mockResolvedValueOnce(true);
    const ok = await app.inject({
      method: "DELETE",
      url: `${V2_URL}/blk-pause`,
      headers: WRITER,
      payload: { tellCancelledGuests: false },
    });
    expect(ok.statusCode).toBe(200);
    expect(commandSvc.reopenV2).toHaveBeenCalledOnce();

    commandSvc.isTablePause.mockResolvedValueOnce(false);
    const denied = await app.inject({
      method: "DELETE",
      url: `${V2_URL}/blk-venue`,
      headers: WRITER,
      payload: { tellCancelledGuests: false },
    });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().type).toBe(READ_ONLY_TYPE);
  });

  it("refuses telling cancelled guests or a one-date reopen", async () => {
    commandSvc.isTablePause.mockResolvedValue(true);
    for (const payload of [
      { tellCancelledGuests: true },
      { tellCancelledGuests: false, date: "2026-12-02" },
    ]) {
      const res = await app.inject({
        method: "DELETE",
        url: `${V2_URL}/blk-pause`,
        headers: WRITER,
        payload,
      });
      expect(res.statusCode).toBe(403);
      expect(res.json().type).toBe(READ_ONLY_TYPE);
      expect(commandSvc.reopenV2).not.toHaveBeenCalled();
    }
  });

  it("leaves a session caller's reopen unrestricted", async () => {
    const res = await app.inject({
      method: "DELETE",
      url: `${V2_URL}/blk-pause`,
      headers: SESSION,
      payload: { tellCancelledGuests: true },
    });
    expect(res.statusCode).toBe(200);
    expect(commandSvc.isTablePause).not.toHaveBeenCalled();
    expect(commandSvc.reopenV2).toHaveBeenCalledOnce();
  });
});
