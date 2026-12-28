import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";

let currentUserId: string | undefined = "user-1";

vi.mock("@mbe/auth/fastify", () => ({
  requireAuth: vi.fn(
    async (
      req: { user?: { id: string } },
      reply: { code: (n: number) => { send: (b: unknown) => unknown } }
    ) => {
      if (!currentUserId) {
        return reply
          .code(401)
          .send({ type: "about:blank", title: "Unauthorized", status: 401, detail: "Sign in." });
      }
      req.user = { id: currentUserId };
    }
  ),
}));

import { genAgentUndoRoutes, UNDO_RATE_LIMIT } from "./gen-agent-undo.js";
import { UNDO_WINDOW_MS } from "./gen-undo-window.js";
import { createMemoryUndoTokenStore } from "../lib/gen-undo-store.js";

const NOW = Date.parse("2026-12-14T20:00:00.000Z");
const URL = "/api/gen/agent/undo";
const BODY = { venueId: "v1", changeId: "chg_1" };
const AUTH = { authorization: "Bearer staff-token" };

const entry = (over: object = {}) => ({
  id: "chg_1",
  at: new Date(NOW - 60_000).toISOString(),
  notifiedGuests: false,
  revertedById: null,
  revertible: true,
  summary: "Paused online booking",
  ...over,
});

function problem(status: number, code?: string) {
  return Object.assign(new Error(`${status}`), {
    problemDetails: { type: "about:blank", title: "x", status, detail: "x", code },
  });
}

function mockApi(items: object[] | Error = [entry()]) {
  return {
    availability: {
      listChanges: vi.fn(async () => {
        if (items instanceof Error) throw items;
        return { total: items.length, offset: 0, items };
      }),
      getConfigV2: vi.fn().mockResolvedValue({ version: 7 }),
      revertChange: vi.fn().mockResolvedValue({ version: 8, changeId: "chg_2" }),
    },
    tables: {
      get: vi.fn().mockResolvedValue({ id: "t1", status: "DIRTY" }),
      updateStatus: vi.fn().mockResolvedValue({ id: "t1", status: "OCCUPIED" }),
    },
    reservations: {
      get: vi.fn().mockResolvedValue({ id: "r1", partySize: 4, notes: null }),
      update: vi.fn().mockResolvedValue({ id: "r1", partySize: 2 }),
    },
  };
}

describe("POST /api/gen/agent/undo", () => {
  let app: FastifyInstance;
  let api: ReturnType<typeof mockApi>;
  const createApi = vi.fn();

  async function build(clock = NOW) {
    createApi.mockReturnValue(api);
    app = Fastify({ logger: false });
    await app.register(rateLimit, { global: true, max: 1000, timeWindow: "1 minute" });
    await app.register(genAgentUndoRoutes, { createApi, now: () => clock });
    await app.ready();
  }

  const post = (body: unknown = BODY, headers: Record<string, string> = AUTH) =>
    app.inject({ method: "POST", url: URL, payload: body as object, headers });

  beforeEach(() => {
    currentUserId = "user-1";
    createApi.mockReset();
    api = mockApi();
  });

  afterEach(async () => {
    await app.close();
  });

  it("reverts inside the window with the caller's own token and returns the new change", async () => {
    await build();
    const res = await post();

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ data: { version: 8, changeId: "chg_2" } });
    expect(createApi).toHaveBeenCalledWith("staff-token");
    expect(api.availability.revertChange).toHaveBeenCalledWith("v1", "chg_1", 7);
  });

  it("answers 409 undo-window-closed after the window, and does not revert", async () => {
    await build(NOW - 60_000 + UNDO_WINDOW_MS);
    const res = await post();

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ type: "/errors/undo-window-closed", status: 409 });
    expect(api.availability.revertChange).not.toHaveBeenCalled();
  });

  it("a second undo answers 409 and does not revert twice", async () => {
    api = mockApi([entry({ revertedById: "chg_2", revertible: false })]);
    await build();
    const res = await post();

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ type: "/errors/already-undone" });
    expect(api.availability.revertChange).not.toHaveBeenCalled();
  });

  it("never undoes a change that told guests, in plain words", async () => {
    api = mockApi([entry({ notifiedGuests: true, revertible: false })]);
    await build();
    const res = await post();

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({
      type: "/errors/not-undoable",
      detail: "Guests were already told, so this can't be undone.",
    });
    expect(api.availability.revertChange).not.toHaveBeenCalled();
  });

  it("answers 409 not-undoable when a newer change superseded it", async () => {
    api = mockApi([entry({ revertible: false })]);
    await build();
    const res = await post();

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({
      type: "/errors/not-undoable",
      detail: "A newer change was made, so this one can't be undone.",
      code: "superseded",
    });
    expect(api.availability.revertChange).not.toHaveBeenCalled();
  });

  it("answers 409 not-undoable with pre-fold copy for a non-revertable newest row", async () => {
    api = {
      availability: {
        listChanges: vi.fn(async () => ({
          total: 1,
          offset: 0,
          items: [entry({ revertible: false })],
          undoable: null,
        })),
        getConfigV2: vi.fn().mockResolvedValue({ version: 7 }),
        revertChange: vi.fn(),
      },
      tables: { get: vi.fn(), updateStatus: vi.fn() },
      reservations: { get: vi.fn(), update: vi.fn() },
    };
    await build();
    const res = await post();

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({
      type: "/errors/not-undoable",
      detail: "This change was saved before the schedule fold and can't be undone.",
    });
    expect(api.availability.revertChange).not.toHaveBeenCalled();
  });

  it("maps a server-side not-revertable refusal to pre-fold copy, not superseded", async () => {
    api.availability.revertChange.mockRejectedValue(problem(409, "not-revertable"));
    await build();
    const res = await post();

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({
      type: "/errors/not-undoable",
      detail: "This change was saved before the schedule fold and can't be undone.",
    });
  });

  it("answers 404 for a changeId that is not in the venue's history", async () => {
    api = mockApi([entry({ id: "someone-elses" })]);
    await build();
    const res = await post();

    expect(res.statusCode).toBe(404);
    expect(api.availability.revertChange).not.toHaveBeenCalled();
  });

  it.each([403, 404])("answers 404 with no data when the API says %i for the venue", async (s) => {
    api = mockApi(problem(s));
    await build();
    const res = await post();

    expect(res.statusCode).toBe(404);
    expect(JSON.stringify(res.json())).not.toContain("Paused online booking");
    expect(api.availability.revertChange).not.toHaveBeenCalled();
  });

  it("maps a server-side already-reverted race to 409", async () => {
    api.availability.revertChange.mockRejectedValue(problem(409, "already-reverted"));
    await build();
    const res = await post();

    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ type: "/errors/already-undone" });
  });

  it("maps a server-side guests-notified refusal to 409 not-undoable", async () => {
    api.availability.revertChange.mockRejectedValue(problem(409, "guests-notified"));
    await build();
    const res = await post();

    expect(res.json()).toMatchObject({ type: "/errors/not-undoable" });
  });

  it("answers 400 for a body without venueId and changeId", async () => {
    await build();
    expect((await post({ venueId: "v1" })).statusCode).toBe(400);
    expect((await post({ changeId: "c" })).statusCode).toBe(400);
  });

  it("answers 401 without sign-in and 401 without a bearer token", async () => {
    await build();
    expect((await post(BODY, {})).statusCode).toBe(401);
    currentUserId = undefined;
    expect((await post()).statusCode).toBe(401);
    expect(api.availability.listChanges).not.toHaveBeenCalled();
  });

  it("is rate limited per user", async () => {
    await build();
    for (let i = 0; i < UNDO_RATE_LIMIT.max; i++) await post();
    const res = await post();

    expect(res.statusCode).toBe(429);
    expect(res.headers["retry-after"]).toBeDefined();
  });

  it("logs ids only, never the change summary", async () => {
    const lines: string[] = [];
    createApi.mockReturnValue(api);
    app = Fastify({
      logger: { level: "info", stream: { write: (line: string) => lines.push(line) } },
    });
    await app.register(rateLimit, { global: true, max: 1000, timeWindow: "1 minute" });
    await app.register(genAgentUndoRoutes, { createApi, now: () => NOW });
    await app.ready();
    await post();

    const logged = lines.join("\n");
    expect(logged).toContain("chg_1");
    expect(logged).not.toContain("Paused online booking");
    expect(logged).not.toContain("staff-token");
  });

  describe("snapshot-backed undo tokens (update_table_status & modify_reservation)", () => {
    it("restores prior table status and rejects a second undo with 409 already-undone", async () => {
      const undoStore = createMemoryUndoTokenStore();
      const rec = undoStore.put({
        venueId: "v1",
        userId: "user-1",
        createdAt: new Date(NOW - 60_000).toISOString(),
        expiresAt: new Date(NOW - 60_000 + UNDO_WINDOW_MS).toISOString(),
        snapshot: {
          kind: "table_status",
          tableId: "t1",
          previousStatus: "OCCUPIED",
          newStatus: "DIRTY",
        },
      });
      createApi.mockReturnValue(api);
      app = Fastify({ logger: false });
      await app.register(rateLimit, { global: true, max: 1000, timeWindow: "1 minute" });
      await app.register(genAgentUndoRoutes, { createApi, now: () => NOW, undoStore });
      await app.ready();

      const first = await post({ venueId: "v1", undoToken: rec.token });
      expect(first.statusCode).toBe(200);
      expect(api.tables.updateStatus).toHaveBeenCalledWith("t1", "OCCUPIED");

      const second = await post({ venueId: "v1", undoToken: rec.token });
      expect(second.statusCode).toBe(409);
      expect(second.json()).toMatchObject({ type: "/errors/already-undone" });
      expect(api.tables.updateStatus).toHaveBeenCalledTimes(1);
    });

    it("restores prior reservation fields via undoToken", async () => {
      const undoStore = createMemoryUndoTokenStore();
      const rec = undoStore.put({
        venueId: "v1",
        userId: "user-1",
        createdAt: new Date(NOW - 30_000).toISOString(),
        expiresAt: new Date(NOW - 30_000 + UNDO_WINDOW_MS).toISOString(),
        snapshot: {
          kind: "modify_reservation",
          reservationId: "r1",
          previous: { partySize: 2, notes: "Window" },
          written: { partySize: 4, notes: "" },
        },
      });
      createApi.mockReturnValue(api);
      app = Fastify({ logger: false });
      await app.register(rateLimit, { global: true, max: 1000, timeWindow: "1 minute" });
      await app.register(genAgentUndoRoutes, { createApi, now: () => NOW, undoStore });
      await app.ready();

      const res = await post({ venueId: "v1", undoToken: rec.token });
      expect(res.statusCode).toBe(200);
      expect(api.reservations.update).toHaveBeenCalledWith("r1", {
        partySize: 2,
        notes: "Window",
      });
    });

    it.each([
      {
        what: "seated a party at the table",
        snapshot: {
          kind: "table_status",
          tableId: "t1",
          previousStatus: "DIRTY",
          newStatus: "AVAILABLE",
        },
        now: { table: { id: "t1", status: "OCCUPIED" } },
      },
      {
        what: "moved the booking again",
        snapshot: {
          kind: "modify_reservation",
          reservationId: "r1",
          previous: { date: "2026-12-14", startTime: "2026-12-15T00:00:00.000Z" },
          written: { date: "2026-12-14", startTime: "2026-12-15T01:00:00.000Z" },
        },
        now: { reservation: { date: "2026-12-14", startTime: "2026-12-15T02:00:00.000Z" } },
      },
      {
        what: "joined another table to the booking",
        snapshot: {
          kind: "modify_reservation",
          reservationId: "r1",
          previous: { tableId: "t1" },
          written: { tableId: "t2", combinationId: null },
        },
        now: { reservation: { tableId: "t2", combinationId: "c1" } },
      },
      {
        what: "cancelled the booking",
        snapshot: {
          kind: "modify_reservation",
          reservationId: "r1",
          previous: { notes: "" },
          written: { notes: "Window" },
        },
        now: { reservation: { notes: "Window", status: "CANCELLED" } },
      },
    ] as const)("refuses when a colleague has since $what (#14652)", async ({ snapshot, now }) => {
      const undoStore = createMemoryUndoTokenStore();
      const rec = undoStore.put({
        venueId: "v1",
        userId: "user-1",
        createdAt: new Date(NOW - 60_000).toISOString(),
        expiresAt: new Date(NOW - 60_000 + UNDO_WINDOW_MS).toISOString(),
        snapshot,
      });
      if ("table" in now) api.tables.get.mockResolvedValue(now.table);
      else api.reservations.get.mockResolvedValue(now.reservation);
      createApi.mockReturnValue(api);
      app = Fastify({ logger: false });
      await app.register(rateLimit, { global: true, max: 1000, timeWindow: "1 minute" });
      await app.register(genAgentUndoRoutes, { createApi, now: () => NOW, undoStore });
      await app.ready();

      const res = await post({ venueId: "v1", undoToken: rec.token });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({
        type: "/errors/not-undoable",
        detail: "A newer change was made, so this one can't be undone.",
        code: "superseded",
      });
      expect(api.tables.updateStatus).not.toHaveBeenCalled();
      expect(api.reservations.update).not.toHaveBeenCalled();
    });

    it("still undoes when only something else on the booking changed", async () => {
      const undoStore = createMemoryUndoTokenStore();
      const rec = undoStore.put({
        venueId: "v1",
        userId: "user-1",
        createdAt: new Date(NOW - 60_000).toISOString(),
        expiresAt: new Date(NOW - 60_000 + UNDO_WINDOW_MS).toISOString(),
        snapshot: {
          kind: "modify_reservation",
          reservationId: "r1",
          previous: { startTime: "2026-12-15T00:00:00.000Z" },
          written: { startTime: "2026-12-15T01:00:00.000Z" },
        },
      });
      api.reservations.get.mockResolvedValue({
        id: "r1",
        startTime: "2026-12-15T01:00:00Z",
        notes: "Birthday",
      });
      createApi.mockReturnValue(api);
      app = Fastify({ logger: false });
      await app.register(rateLimit, { global: true, max: 1000, timeWindow: "1 minute" });
      await app.register(genAgentUndoRoutes, { createApi, now: () => NOW, undoStore });
      await app.ready();

      expect((await post({ venueId: "v1", undoToken: rec.token })).statusCode).toBe(200);
      expect(api.reservations.update).toHaveBeenCalledWith("r1", {
        startTime: "2026-12-15T00:00:00.000Z",
      });
    });

    it("enforces user and venue isolation (404) and undo window expiry (409)", async () => {
      const undoStore = createMemoryUndoTokenStore();
      const rec = undoStore.put({
        venueId: "v1",
        userId: "user-1",
        createdAt: new Date(NOW - 60_000).toISOString(),
        expiresAt: new Date(NOW - 60_000 + UNDO_WINDOW_MS).toISOString(),
        snapshot: {
          kind: "table_status",
          tableId: "t1",
          previousStatus: "AVAILABLE",
          newStatus: "DIRTY",
        },
      });
      let clock = NOW;
      createApi.mockReturnValue(api);
      app = Fastify({ logger: false });
      await app.register(rateLimit, { global: true, max: 1000, timeWindow: "1 minute" });
      await app.register(genAgentUndoRoutes, { createApi, now: () => clock, undoStore });
      await app.ready();

      // Wrong venue -> 404
      expect((await post({ venueId: "v-other", undoToken: rec.token })).statusCode).toBe(404);
      // Wrong user -> 404
      currentUserId = "user-2";
      expect((await post({ venueId: "v1", undoToken: rec.token })).statusCode).toBe(404);
      currentUserId = "user-1";
      // Expired window -> 409
      clock = NOW - 60_000 + UNDO_WINDOW_MS;
      const expired = await post({ venueId: "v1", undoToken: rec.token });
      expect(expired.statusCode).toBe(409);
      expect(expired.json()).toMatchObject({ type: "/errors/undo-window-closed" });
      expect(api.tables.updateStatus).not.toHaveBeenCalled();
    });
  });
});
