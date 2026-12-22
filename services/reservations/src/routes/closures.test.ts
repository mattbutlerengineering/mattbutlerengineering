import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import {
  AVAILABILITY_CONFIG_PREFIX,
  AvailabilityConfigProblemSchema,
  ClosureNoticePreviewSchema,
  ClosureResultSchema,
  ClosuresResultSchema,
  ClosureSummariesSchema,
  ReopenResultSchema,
} from "@mbe/types";
import { buildApp } from "../app.js";
import { ClosureRefundEnqueueError } from "../services/closure-refund.js";
import { jwtVerify } from "jose";
import { perTestClientIp } from "../test/per-test-client-ip.js";

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));

const SHARED_URL = `${AVAILABILITY_CONFIG_PREFIX}/venue-1/closures`;
const V2_URL = `${AVAILABILITY_CONFIG_PREFIX}/venue-1/availability/v2/closures`;
const ADMIN = { "x-auth-bypass": "true" };
const commandSvc = {
  mayCloseV2: vi.fn(),
  createV2: vi.fn(),
  createManyV2: vi.fn(),
  reopenV2: vi.fn(),
  isTablePause: vi.fn(),
};
const noticeSvc = {
  enqueueForClosure: vi.fn(),
  enqueueForReopen: vi.fn(),
  callList: vi.fn(),
  summaries: vi.fn(),
};
const closureRefunds = { enqueue: vi.fn(), retry: vi.fn() };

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
const BODY = {
  expectedVersion: 4,
  target,
  decisions: [{ groupKey: "2026-12-24:closed", action: "cancel" }],
};
const RESULT = {
  ruleId: "exc-new",
  version: 5,
  changeId: "chg-1",
  outcomes: { cancel: 2, move: 0, keep_notify: 0, keep_silent: 0 },
};
const SAVED = { kind: "saved", result: RESULT };

describe("closure routes (V2)", () => {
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
    app = await buildApp({
      logger: false,
      services: {
        closureCommandService: commandSvc as never,
        closureNoticeService: noticeSvc as never,
      },
      closureRefunds,
    });
    await app.ready();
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

  describe("POST /availability/v2/closures", () => {
    const post = (
      payload: unknown = BODY,
      headers: Record<string, string> = { ...ADMIN, "idempotency-key": "k-1" }
    ) => app.inject({ method: "POST", url: V2_URL, headers, payload: payload as object });

    it("saves with the Idempotency-Key and returns the result", async () => {
      commandSvc.createV2.mockResolvedValueOnce(SAVED);

      const res = await post();

      expect(res.statusCode).toBe(200);
      expect(ClosureResultSchema.parse(res.json().data)).toEqual(RESULT);
      expect(commandSvc.createV2).toHaveBeenCalledWith(
        expect.objectContaining({
          venueId: "venue-1",
          idempotencyKey: "k-1",
          caller: expect.objectContaining({ isManager: true }),
          body: BODY,
        })
      );
    });

    it("400s without an Idempotency-Key", async () => {
      const res = await post(BODY, ADMIN);
      expect(res.statusCode).toBe(400);
      expect(commandSvc.createV2).not.toHaveBeenCalled();
    });

    it("rejects a malformed body", async () => {
      expect((await post({ target })).statusCode).toBe(400);
      expect(commandSvc.createV2).not.toHaveBeenCalled();
    });

    it("409s with the current version and every change since the draft", async () => {
      const change = {
        id: "chg-9",
        actorId: "auth0|ana",
        at: "2026-11-01T12:00:00.000Z",
        kind: "closure",
        summary: "Closure extended",
      };
      commandSvc.createV2.mockResolvedValueOnce({
        kind: "version_conflict",
        winningChange: change,
        currentVersion: 7,
        changesSince: { total: 1, changes: [change] },
      });

      const res = await post();

      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({
        code: "version-conflict",
        currentVersion: 7,
        changesSince: { total: 1, changes: [change] },
      });
    });

    it.each([
      [{ kind: "forbidden" }, 403, undefined],
      [{ kind: "not_found" }, 404, undefined],
      [{ kind: "too_long" }, 400, undefined],
      [{ kind: "version_conflict", winningChange: null }, 409, "version-conflict"],
      [{ kind: "key_reused" }, 409, "idempotency-key-reused"],
      [{ kind: "closure_exists" }, 409, "closure-exists"],
      [{ kind: "decision_required", groupKeys: ["g"] }, 422, "decision-required"],
      [{ kind: "invalid_decision", groupKeys: ["g"] }, 422, "invalid-decision"],
      [{ kind: "move_unavailable", reservationIds: ["r"] }, 422, "move-unavailable"],
      [{ kind: "invalid", issues: [] }, 422, "invalid-config"],
    ])("maps %j to %i", async (outcome, status, code) => {
      commandSvc.createV2.mockResolvedValueOnce(outcome);

      const res = await post();

      expect(res.statusCode).toBe(status);
      if (code) expect(AvailabilityConfigProblemSchema.parse(res.json()).code).toBe(code);
    });
  });

  describe("POST /availability/v2/closures/batch", () => {
    const BATCH_URL = `${V2_URL}/batch`;
    const second = {
      kind: "exception" as const,
      exception: {
        ...target.exception,
        id: "exc-25",
        startsOn: "2026-12-25",
        endsOn: "2026-12-25",
      },
    };
    const BATCH = {
      expectedVersion: 4,
      items: [
        { target, decisions: [{ groupKey: "2026-12-24:closed", action: "cancel" }] },
        { target: second, decisions: [] },
      ],
    };
    const BATCH_RESULT = {
      version: 6,
      results: [
        RESULT,
        { ...RESULT, ruleId: "exc-25", version: 6, outcomes: { ...RESULT.outcomes, cancel: 0 } },
      ],
    };
    const post = (
      payload: unknown = BATCH,
      headers: Record<string, string> = { ...ADMIN, "idempotency-key": "k-1" }
    ) => app.inject({ method: "POST", url: BATCH_URL, headers, payload: payload as object });

    it("saves every item with the Idempotency-Key and returns each result", async () => {
      commandSvc.createManyV2.mockResolvedValueOnce({ kind: "saved", result: BATCH_RESULT });

      const res = await post();

      expect(res.statusCode).toBe(200);
      expect(ClosuresResultSchema.parse(res.json().data)).toEqual(BATCH_RESULT);
      expect(commandSvc.createManyV2).toHaveBeenCalledWith(
        expect.objectContaining({ venueId: "venue-1", idempotencyKey: "k-1", body: BATCH })
      );
    });

    it("answers a refused batch with its problem", async () => {
      commandSvc.createManyV2.mockResolvedValueOnce({
        kind: "decision_required",
        groupKeys: ["2026-12-25:closed"],
      });

      const res = await post();

      expect(res.statusCode).toBe(422);
      expect(AvailabilityConfigProblemSchema.parse(res.json()).code).toBe("decision-required");
    });

    it("400s without an Idempotency-Key and for an empty or malformed batch", async () => {
      expect((await post(BATCH, ADMIN)).statusCode).toBe(400);
      expect((await post({ expectedVersion: 4, items: [] })).statusCode).toBe(400);
      expect(commandSvc.createManyV2).not.toHaveBeenCalled();
    });

    it("answers a Host with 403", async () => {
      commandSvc.createManyV2.mockResolvedValueOnce({ kind: "forbidden" });
      expect((await post()).statusCode).toBe(403);
    });
  });

  describe("GET /closures", () => {
    it("lists the outcome summary of every closure", async () => {
      const summary = {
        ruleId: "exc-new",
        total: 14,
        cancelled: 14,
        sent: 11,
        rebooked: 1,
        unreachable: 2,
        refundFailed: 1,
        refundFailures: [
          { outcomeId: "o-1", guestName: "Rivera", amountCents: 4000, currency: "usd" },
        ],
        refundPending: 0,
      };
      noticeSvc.summaries.mockResolvedValueOnce([summary]);

      const res = await app.inject({ method: "GET", url: SHARED_URL, headers: ADMIN });

      expect(res.statusCode).toBe(200);
      expect(ClosureSummariesSchema.parse(res.json().data)).toEqual([summary]);
      expect(noticeSvc.summaries).toHaveBeenCalledWith("venue-1");
    });
  });

  describe("GET /closures/:ruleId/call-list", () => {
    it("returns only the guests the service puts on the call list", async () => {
      noticeSvc.callList.mockResolvedValueOnce([
        {
          outcomeId: "o-1",
          reservationId: "r-1",
          guestName: "Rivera",
          partySize: 4,
          startTime: new Date("2026-12-24T22:30:00Z"),
          guestPhone: "+15555550100",
        },
      ]);

      const res = await app.inject({
        method: "GET",
        url: `${SHARED_URL}/exc-new/call-list`,
        headers: ADMIN,
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().data).toEqual([
        {
          outcomeId: "o-1",
          reservationId: "r-1",
          guestName: "Rivera",
          partySize: 4,
          startTime: "2026-12-24T22:30:00.000Z",
          guestPhone: "+15555550100",
        },
      ]);
      expect(noticeSvc.callList).toHaveBeenCalledWith("venue-1", "exc-new");
    });
  });

  describe("POST /closures/:ruleId/refunds/retry", () => {
    const retry = () =>
      app.inject({ method: "POST", url: `${SHARED_URL}/exc-new/refunds/retry`, headers: ADMIN });

    it("re-enqueues through closureRefunds.retry", async () => {
      closureRefunds.retry.mockResolvedValueOnce(2);

      const res = await retry();

      expect(res.statusCode).toBe(200);
      expect(res.json().data).toEqual({ enqueued: 2 });
      expect(closureRefunds.retry).toHaveBeenCalledWith("venue-1", "exc-new");
    });

    it("answers 503 saying how many were queued before the queue failed", async () => {
      closureRefunds.retry.mockRejectedValueOnce(new ClosureRefundEnqueueError(2, new Error("x")));

      const res = await retry();

      expect(res.statusCode).toBe(503);
      expect(res.json().detail).toContain("2 queued");
    });

    it("answers 503 when the queue fails before anything was queued", async () => {
      closureRefunds.retry.mockRejectedValueOnce(new Error("redis down"));
      expect((await retry()).statusCode).toBe(503);
    });

    it("403s a Host without calling closureRefunds.retry", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: {
          sub: "auth0|host",
          iss: "https://test.auth0.com/",
          aud: "https://api.example.com",
          permissions: [],
        },
        protectedHeader: { alg: "RS256" },
      } as never);
      const scoped = await buildApp({
        logger: false,
        services: { closureCommandService: commandSvc as never },
        closureRefunds,
        venueMembershipLookup: vi.fn(async () => true),
        venueRoleLookup: vi.fn(async () => "staff" as const),
      });
      await scoped.ready();

      const res = await scoped.inject({
        method: "POST",
        url: `${SHARED_URL}/exc-new/refunds/retry`,
        headers: { authorization: "Bearer host" },
      });

      expect(res.body).toContain("Manager");
      expect(res.statusCode).toBe(403);
      expect(closureRefunds.retry).not.toHaveBeenCalled();
      await scoped.close();
    });
  });

  describe("DELETE /availability/v2/closures/:ruleId", () => {
    const del = (payload: unknown = { tellCancelledGuests: true }) =>
      app.inject({
        method: "DELETE",
        url: `${V2_URL}/exc-new`,
        headers: ADMIN,
        payload: payload as object,
      });

    it("reopens and returns the new version", async () => {
      commandSvc.reopenV2.mockResolvedValueOnce({
        kind: "reopened",
        result: { version: 6, changeId: "chg-2" },
      });

      const res = await del();

      expect(res.statusCode).toBe(200);
      expect(ReopenResultSchema.parse(res.json().data)).toEqual({ version: 6, changeId: "chg-2" });
      expect(commandSvc.reopenV2).toHaveBeenCalledWith(
        expect.objectContaining({
          venueId: "venue-1",
          ruleId: "exc-new",
          tellCancelledGuests: true,
        })
      );
    });

    it("hands the date and seen target to the store", async () => {
      commandSvc.reopenV2.mockResolvedValueOnce({
        kind: "reopened",
        result: { version: 6, changeId: "chg-2" },
      });
      await del({ tellCancelledGuests: false, seen: target, date: "2026-12-24" });
      expect(commandSvc.reopenV2).toHaveBeenLastCalledWith(
        expect.objectContaining({ date: "2026-12-24", seen: target })
      );
    });

    it("404s an unknown closure and 403s a Host outside the limits", async () => {
      commandSvc.reopenV2.mockResolvedValueOnce({ kind: "not_found" });
      expect((await del()).statusCode).toBe(404);
      commandSvc.reopenV2.mockResolvedValueOnce({ kind: "forbidden" });
      expect((await del()).statusCode).toBe(403);
    });

    it("422s a reopen that would leave bookings without service", async () => {
      commandSvc.reopenV2.mockResolvedValueOnce({
        kind: "invalid",
        issues: [{ path: "reservations.r1", code: "strands_booking", message: "no service" }],
      });

      const res = await del();

      expect(res.statusCode).toBe(422);
      expect(res.json()).toMatchObject({
        code: "invalid-config",
        issues: [{ path: "reservations.r1", code: "strands_booking" }],
      });
    });

    it("rejects a body without tellCancelledGuests", async () => {
      expect((await del({})).statusCode).toBe(400);
    });
  });

  describe("POST /closures/notice-preview", () => {
    const venueSvc = { getById: vi.fn() };
    const PREVIEW = `${SHARED_URL}/notice-preview`;
    const body = {
      action: "cancel",
      closureDate: "2026-12-24",
      startTime: "2026-12-25T02:30:00.000Z",
      partySize: 4,
      guestName: "Okafor-Zielinski",
      message: "Closed for a private event",
      refund: { amountCents: 4000, currency: "usd" },
    };
    let previewApp: FastifyInstance;
    const lines: string[] = [];

    beforeAll(async () => {
      venueSvc.getById.mockResolvedValue({
        name: "Rivera Bistro",
        ianaTimezone: "America/Los_Angeles",
      });
      previewApp = await buildApp({
        logger: { level: "trace", stream: { write: (line: string) => void lines.push(line) } },
        services: {
          closureCommandService: commandSvc as never,
          closureNoticeService: noticeSvc as never,
          venueService: venueSvc as never,
        },
        closureRefunds,
      });
      previewApp.addHook("onResponse", async (request) => {
        previewApp.log.trace({ reqId: request.id }, "notice-preview request completed");
      });
      await previewApp.ready();
    });

    beforeEach(() => {
      lines.length = 0;
      venueSvc.getById.mockResolvedValue({
        name: "Rivera Bistro",
        ianaTimezone: "America/Los_Angeles",
      });
    });

    afterAll(async () => {
      await previewApp.close();
    });

    const post = (payload: unknown = body) =>
      previewApp.inject({
        method: "POST",
        url: PREVIEW,
        headers: ADMIN,
        payload: payload as object,
      });

    it("answers with the notice the job would send, in the venue's name and zone", async () => {
      const res = await post();

      expect(res.statusCode).toBe(200);
      const data = ClosureNoticePreviewSchema.parse(res.json().data);
      expect(data.sms).toContain("Rivera Bistro is closed Thu Dec 24");
      expect(data.sms).toContain("6:30 PM table for 4 is cancelled");
      expect(data.email.text).toContain("Hi Okafor-Zielinski,");
      expect(data.email.text).toContain("Closed for a private event");
      expect(venueSvc.getById).toHaveBeenCalledWith("venue-1");
    });

    it("takes a booking with no name, no message and no deposit", async () => {
      const res = await post({ ...body, guestName: null, message: null, refund: null });
      expect(res.statusCode).toBe(200);
      const text = res.json().data.email.text as string;
      expect(text).not.toContain("Hi ");
      expect(text).not.toContain("deposit");
    });

    it("says nothing of a refund when the estimate is 0", async () => {
      const res = await post({ ...body, refund: { amountCents: 0, currency: "usd" } });
      expect(res.statusCode).toBe(200);
      const data = ClosureNoticePreviewSchema.parse(res.json().data);
      expect(data.email.text).not.toContain("deposit");
      expect(data.sms).not.toContain("$0");
    });

    it("words the preview in the language the booking was made in", async () => {
      const fr = (await post({ ...body, locale: "fr-CA" })).json().data;
      expect(fr.email.subject).toContain("est annulée");
      expect(fr.sms).toContain("[le lien propre au client]");
      expect((await post({ ...body, locale: "en-GB" })).statusCode).toBe(400);
    });

    it("404s an unknown venue and 400s an unknown action", async () => {
      venueSvc.getById.mockResolvedValueOnce(null);
      expect((await post()).statusCode).toBe(404);
      expect((await post({ ...body, action: "keep_silent" })).statusCode).toBe(400);
    });

    it("keeps the guest's name out of every log line", async () => {
      await post();
      expect(lines.length).toBeGreaterThan(0);
      expect(lines.join("")).not.toContain("Okafor-Zielinski");
    });

    it("returns 401 without auth even when body is missing", async () => {
      expect((await app.inject({ method: "POST", url: V2_URL })).statusCode).toBe(401);
      expect((await app.inject({ method: "POST", url: `${V2_URL}/batch` })).statusCode).toBe(401);
      expect((await app.inject({ method: "POST", url: PREVIEW })).statusCode).toBe(401);
    });
  });
});
