import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { AVAILABILITY_CONFIG_PREFIX } from "@mbe/types";
import { buildApp } from "../app.js";
import { perTestClientIp } from "../test/per-test-client-ip.js";

/**
 * The four closure routes against the real `buildApp` wiring: only the transactions are faked, so
 * a command service built without its after-commit effects fails here.
 */

const commits = vi.hoisted(() => ({
  createClosureV2: vi.fn(),
  createClosuresV2: vi.fn(),
  reopenClosureV2: vi.fn(),
  setTonight: vi.fn(),
  loadClosureChanges: vi.fn(),
}));

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));

vi.mock("../services/closure-command-v2.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createClosureV2: commits.createClosureV2,
  createClosuresV2: commits.createClosuresV2,
  reopenClosureV2: commits.reopenClosureV2,
}));

vi.mock("../services/tonight-command.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  setTonight: commits.setTonight,
}));

vi.mock("../services/closure-changes.js", () => ({
  loadClosureChanges: commits.loadClosureChanges,
}));

const VENUE_URL = `${AVAILABILITY_CONFIG_PREFIX}/venue-1`;
const HEADERS = { "x-auth-bypass": "true", "idempotency-key": "k-1" };
const noticeSvc = { enqueueForClosure: vi.fn(), enqueueForReopen: vi.fn() };
const closureRefunds = { enqueue: vi.fn(), retry: vi.fn() };
const CHANGES = { cancelled: [], moved: [] };
const PLAN = { venueId: "venue-1", ruleId: "exc-1", carried: [], refunds: true, givenBack: null };
const RESULT = {
  ruleId: "exc-1",
  version: 5,
  changeId: "chg-1",
  outcomes: { cancel: 1, move: 0, keep_notify: 0, keep_silent: 0 },
};
const target = {
  kind: "exception" as const,
  exception: {
    id: "exc-1",
    kind: "closed" as const,
    startsOn: "2026-12-24",
    endsOn: "2026-12-24",
    source: "manual" as const,
  },
};

describe("closure after-commit effects, wired by buildApp", () => {
  let app: FastifyInstance;
  let nextTest: () => void;
  const originalEnv = process.env;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
      AUTH_BYPASS_IN_TESTS: "true",
    };
    app = await buildApp({
      logger: false,
      services: { closureNoticeService: noticeSvc as never },
      closureRefunds,
    });
    await app.ready();
    ({ nextTest } = perTestClientIp(app));
  });

  beforeEach(() => {
    nextTest();
    commits.loadClosureChanges.mockResolvedValue(CHANGES);
  });

  afterEach(() => {
    vi.resetAllMocks();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  const post = (url: string, payload: object) =>
    app.inject({ method: "POST", url: `${VENUE_URL}${url}`, headers: HEADERS, payload });

  const expectClosureEffects = (settle: ReturnType<typeof vi.spyOn>) => {
    expect(commits.loadClosureChanges).toHaveBeenCalledWith("venue-1", "exc-1", []);
    expect(settle).toHaveBeenCalledWith("venue-1", CHANGES);
    expect(closureRefunds.enqueue).toHaveBeenCalledWith("venue-1", "exc-1", []);
    expect(noticeSvc.enqueueForClosure).toHaveBeenCalledWith(
      expect.objectContaining({ venueId: "venue-1", ruleId: "exc-1", carried: [] })
    );
  };

  it("POST /availability/v2/closures publishes, refunds and notifies", async () => {
    const settle = vi.spyOn(app.transitions, "settleClosure");
    commits.createClosureV2.mockResolvedValueOnce({
      kind: "saved",
      result: RESULT,
      postCommit: PLAN,
    });

    const res = await post("/availability/v2/closures", {
      expectedVersion: 4,
      target,
      decisions: [],
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ data: RESULT });
    expectClosureEffects(settle);
  });

  it("POST /availability/v2/closures/batch publishes, refunds and notifies for each item", async () => {
    const settle = vi.spyOn(app.transitions, "settleClosure");
    commits.createClosuresV2.mockResolvedValueOnce({
      kind: "saved",
      result: { version: 5, results: [RESULT] },
      postCommit: [PLAN, { ...PLAN, ruleId: "exc-2" }],
    });

    const res = await post("/availability/v2/closures/batch", {
      expectedVersion: 4,
      items: [{ target, decisions: [] }],
    });

    expect(res.statusCode).toBe(200);
    expectClosureEffects(settle);
    expect(closureRefunds.enqueue).toHaveBeenCalledWith("venue-1", "exc-2", []);
    expect(noticeSvc.enqueueForClosure).toHaveBeenCalledTimes(2);
  });

  it("DELETE /availability/v2/closures/:ruleId sends the reopen notice", async () => {
    const notice = { venueId: "venue-1", ruleId: "exc-1" };
    commits.reopenClosureV2.mockResolvedValueOnce({
      kind: "reopened",
      result: { version: 6, changeId: "chg-2" },
      notice,
    });

    const res = await app.inject({
      method: "DELETE",
      url: `${VENUE_URL}/availability/v2/closures/exc-1`,
      headers: HEADERS,
      payload: { tellCancelledGuests: true },
    });

    expect(res.statusCode).toBe(200);
    expect(noticeSvc.enqueueForReopen).toHaveBeenCalledWith(expect.objectContaining(notice));
  });

  it("POST /tonight publishes, refunds and notifies for a close-early", async () => {
    const settle = vi.spyOn(app.transitions, "settleClosure");
    commits.setTonight.mockResolvedValueOnce({
      kind: "saved",
      result: { ...RESULT, serviceDate: "2026-12-24", expiresAt: "2026-12-25T08:00:00.000Z" },
      postCommit: PLAN,
    });

    const res = await post("/tonight", {
      expectedVersion: 4,
      ruleId: "exc-1",
      change: { type: "close_early", closeAt: 1260 },
    });

    expect(res.statusCode).toBe(200);
    expectClosureEffects(settle);
  });
});
