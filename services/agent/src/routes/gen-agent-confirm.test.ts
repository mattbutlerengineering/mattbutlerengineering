import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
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

const streamTextMock = vi.fn();
vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    streamText: (...args: unknown[]) => streamTextMock(...args),
  };
});

import { CONFIRM_PATH, CONFIRM_RATE_LIMIT, genAgentConfirmRoutes } from "./gen-agent.js";
import { genAgentUndoRoutes } from "./gen-agent-undo.js";
import { GEN_WRITE_TOOL_NAMES } from "./gen-runner.js";
import { createMemoryUndoTokenStore } from "../lib/gen-undo-store.js";
import { formatConfirmSummary, DEPOSIT_RELEASE_SAVED } from "./gen-confirm-summary.js";
import { createMemoryChatConversationRepository } from "../services/chat-conversation-repository.js";
import type { ConfirmedRunStore, StoredRun } from "../lib/gen-confirmed-run-types.js";
import type { AutonomySettingsMap } from "../services/agent-autonomy-policy.js";

const AUTH = { authorization: "Bearer staff-jwt" };

function createMemoryConfirmedRunStore(): ConfirmedRunStore {
  const map = new Map<string, StoredRun>();
  return {
    async claim(key, input) {
      const existing = map.get(key);
      if (existing) return { claimed: false, run: existing };
      map.set(key, { input, settled: false, outcome: undefined });
      return { claimed: true };
    },
    async finish(key, outcome) {
      const existing = map.get(key);
      if (existing) map.set(key, { ...existing, settled: true, outcome });
    },
    async release(key) {
      map.delete(key);
    },
  };
}

/** Reads answer what the last write left, as the real API does: Undo looks before it writes. */
function createMockApi() {
  let writes = 0;
  const changedAt = () => new Date(Date.UTC(2026, 11, 20, 18, 0, writes++)).toISOString();
  let table = {
    id: "t1",
    name: "Table 3",
    tableNumber: "3",
    status: "OCCUPIED",
    updatedAt: changedAt(),
  };
  let booking: Record<string, unknown> = {
    id: "r1",
    venueId: "v1",
    date: "2026-12-20",
    startTime: "2026-12-20T19:00:00.000Z",
    endTime: "2026-12-20T20:30:00.000Z",
    partySize: 2,
    tableId: "t1",
    notes: "Window seat",
    guestName: "Ada",
    status: "CONFIRMED",
  };
  return {
    tables: {
      list: vi.fn(async () => ({ data: [table] })),
      get: vi.fn(async () => table),
      updateStatus: vi.fn(
        async (_id: string, status: string) =>
          (table = { ...table, status, updatedAt: changedAt() })
      ),
    },
    reservations: {
      get: vi.fn(async () => booking),
      // Naming a table without a join drops the join.
      update: vi.fn(async (_id: string, patch: Record<string, unknown>) => {
        booking = {
          ...booking,
          ...("tableId" in patch ? { combinationId: null } : {}),
          ...patch,
        };
        return booking;
      }),
      create: vi.fn().mockResolvedValue({ id: "r2", guestName: "Garcia", status: "CONFIRMED" }),
    },
    venues: {
      get: vi.fn().mockResolvedValue({ id: "v1", settings: null }),
    },
    availability: {
      listChanges: vi.fn().mockResolvedValue({ total: 0, offset: 0, items: [] }),
    },
  };
}

describe("POST /api/gen/agent/confirm (#12940)", () => {
  let app: FastifyInstance;
  let api: ReturnType<typeof createMockApi>;
  let undoStore: ReturnType<typeof createMemoryUndoTokenStore>;
  let confirmedRunStore: ConfirmedRunStore;
  let conversations: ReturnType<typeof createMemoryChatConversationRepository>;
  let autonomy: AutonomySettingsMap;
  const autonomyGet = vi.fn(async () => autonomy);
  const createApi = vi.fn();

  const DEFAULT_AUTONOMY: AutonomySettingsMap = {
    reservations: "confirm",
    availability: "confirm",
    menus: "confirm",
    guests: "confirm",
    settings: "confirm",
  };

  const delegate = <T extends object>(get: () => T): T =>
    new Proxy({} as T, {
      get: (_target, prop) => {
        const current = get() as Record<PropertyKey, unknown>;
        const value = current[prop];
        return typeof value === "function" ? value.bind(current) : value;
      },
    });

  beforeAll(async () => {
    api = createMockApi();
    undoStore = createMemoryUndoTokenStore();
    confirmedRunStore = createMemoryConfirmedRunStore();
    conversations = createMemoryChatConversationRepository();
    autonomy = DEFAULT_AUTONOMY;

    app = Fastify({ logger: false });
    await app.register(rateLimit, { global: true, max: 1000, timeWindow: "1 minute" });
    await app.register(genAgentConfirmRoutes, {
      createApi,
      confirmedRunStore: delegate(() => confirmedRunStore),
      autonomyRepository: { get: autonomyGet },
      conversationRepository: delegate(() => conversations),
      undoStore: delegate(() => undoStore),
    });
    await app.register(genAgentUndoRoutes, {
      createApi,
      undoStore: delegate(() => undoStore),
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  async function build(opts: { autonomy?: AutonomySettingsMap } = {}) {
    autonomy = opts.autonomy ?? DEFAULT_AUTONOMY;
    createApi.mockReturnValue(api);
  }

  const post = (body: unknown, headers: Record<string, string> = AUTH) =>
    app.inject({ method: "POST", url: CONFIRM_PATH, payload: body as object, headers });

  beforeEach(() => {
    currentUserId = "user-1";
    streamTextMock.mockReset();
    createApi.mockReset();
    api = createMockApi();
    undoStore = createMemoryUndoTokenStore();
    confirmedRunStore = createMemoryConfirmedRunStore();
    conversations = createMemoryChatConversationRepository();
    autonomy = DEFAULT_AUTONOMY;
  });

  it("executes update_table_status directly with 0 LLM calls and returns undoToken", async () => {
    await build();

    const res = await post({
      venueId: "v1",
      locale: "en-US",
      actionConfirm: {
        actionId: "act-1",
        toolName: "update_table_status",
        toolInput: { table: "3", status: "DIRTY" },
      },
    });

    expect(res.statusCode).toBe(200);
    expect(streamTextMock).not.toHaveBeenCalled();
    expect(createApi).toHaveBeenCalledWith("staff-jwt");
    expect(api.tables.updateStatus).toHaveBeenCalledWith("t1", "DIRTY");

    const body = res.json();
    expect(body).toMatchObject({
      ok: true,
      outcome: "saved",
      toolName: "update_table_status",
      actionId: "act-1",
      summary: "Updated table 3 to dirty.",
      undoToken: expect.stringMatching(/^undo_/),
      undoableUntil: expect.any(String),
    });

    // 1-tap Undo restores prior table status ("OCCUPIED").
    const undoRes = await app.inject({
      method: "POST",
      url: "/api/gen/agent/undo",
      headers: AUTH,
      payload: { venueId: "v1", undoToken: body.undoToken },
    });
    expect(undoRes.statusCode).toBe(200);
    expect(api.tables.updateStatus).toHaveBeenLastCalledWith("t1", "OCCUPIED");
  });

  it("leaves a table alone that was turned since, though its status reads the same (#14658)", async () => {
    await build();
    await api.tables.updateStatus("t1", "AVAILABLE");
    const res = await post({
      venueId: "v1",
      actionConfirm: {
        actionId: "act-turn",
        toolName: "update_table_status",
        toolInput: { table: "3", status: "OCCUPIED" },
      },
    });
    // The host clears the table and seats the next party.
    await api.tables.updateStatus("t1", "DIRTY");
    await api.tables.updateStatus("t1", "OCCUPIED");

    const undo = await app.inject({
      method: "POST",
      url: "/api/gen/agent/undo",
      headers: AUTH,
      payload: { venueId: "v1", undoToken: res.json().undoToken },
    });
    expect(undo.statusCode).toBe(409);
    expect(undo.json()).toMatchObject({ code: "superseded" });
    expect(api.tables.updateStatus).toHaveBeenLastCalledWith("t1", "OCCUPIED");
  });

  it("executes modify_reservation and restores exact prior fields on Undo", async () => {
    await build();

    const res = await post({
      venueId: "v1",
      timeZone: "UTC",
      locale: "es-MX",
      actionConfirm: {
        actionId: "act-mod-1",
        toolName: "modify_reservation",
        toolInput: { reservationId: "r1", partySize: 4, notes: "Birthday" },
      },
    });

    expect(res.statusCode).toBe(200);
    expect(streamTextMock).not.toHaveBeenCalled();
    const body = res.json();
    expect(body).toMatchObject({
      ok: true,
      outcome: "saved",
      summary: "Reservación actualizada.",
      undoToken: expect.stringMatching(/^undo_/),
    });

    const undoRes = await app.inject({
      method: "POST",
      url: "/api/gen/agent/undo",
      headers: AUTH,
      payload: { venueId: "v1", undoToken: body.undoToken },
    });
    expect(undoRes.statusCode).toBe(200);
    expect(api.reservations.update).toHaveBeenLastCalledWith("r1", {
      partySize: 2,
      notes: "Window seat",
    });
  });

  it("undoes a note on a booking that was already completed (#14652)", async () => {
    await build();
    await api.reservations.update("r1", { status: "COMPLETED" });
    const res = await post({
      venueId: "v1",
      timeZone: "UTC",
      actionConfirm: {
        actionId: "act-mod-done",
        toolName: "modify_reservation",
        toolInput: { reservationId: "r1", notes: "Left a scarf" },
      },
    });
    const undo = await app.inject({
      method: "POST",
      url: "/api/gen/agent/undo",
      headers: AUTH,
      payload: { venueId: "v1", undoToken: res.json().undoToken },
    });
    expect(undo.statusCode).toBe(200);
    expect(api.reservations.update).toHaveBeenLastCalledWith("r1", { notes: "Window seat" });
  });

  it("puts a moved booking back on all its joined tables on Undo (#14596)", async () => {
    await build();
    await api.reservations.update("r1", { tableId: "t1", combinationId: "c1" });

    const res = await post({
      venueId: "v1",
      timeZone: "UTC",
      actionConfirm: {
        actionId: "act-mod-joined",
        toolName: "modify_reservation",
        toolInput: { reservationId: "r1", tableId: "t9" },
      },
    });
    await app.inject({
      method: "POST",
      url: "/api/gen/agent/undo",
      headers: AUTH,
      payload: { venueId: "v1", undoToken: res.json().undoToken },
    });

    expect(api.reservations.update).toHaveBeenLastCalledWith("r1", {
      tableId: "t1",
      combinationId: "c1",
    });
  });

  it("returns localized deterministic summaries across en-US, es-MX, and fr-CA", async () => {
    await build();

    const fr = await post({
      venueId: "v1",
      locale: "fr-CA",
      actionConfirm: {
        actionId: "act-fr",
        toolName: "update_table_status",
        toolInput: { table: "3", status: "READY" },
      },
    });
    expect(fr.statusCode).toBe(200);
    expect(fr.json().summary).toBe("Table 3 mise à jour (prête).");

    const es = await post({
      venueId: "v1",
      locale: "es-MX",
      actionConfirm: {
        actionId: "act-es",
        toolName: "update_table_status",
        toolInput: { table: "3", status: "AVAILABLE" },
      },
    });
    expect(es.statusCode).toBe(200);
    expect(es.json().summary).toBe("Mesa 3 actualizada a disponible.");
  });

  it("enforces auth (401 without sign-in or bearer token)", async () => {
    await build();
    const payload = {
      venueId: "v1",
      actionConfirm: {
        actionId: "act-auth",
        toolName: "update_table_status",
        toolInput: { table: "3", status: "READY" },
      },
    };

    const noBearer = await post(payload, {});
    expect(noBearer.statusCode).toBe(401);
    expect(noBearer.headers["content-type"]).toContain("application/problem+json");

    currentUserId = undefined;
    const noAuth = await post(payload, AUTH);
    expect(noAuth.statusCode).toBe(401);
    expect(api.tables.updateStatus).not.toHaveBeenCalled();
  });

  it("enforces AgentAutonomySetting and returns 403 when task category is observe/propose", async () => {
    await build({
      autonomy: {
        reservations: "observe",
        availability: "confirm",
        menus: "confirm",
        guests: "confirm",
        settings: "confirm",
      },
    });

    const res = await post({
      venueId: "v1",
      actionConfirm: {
        actionId: "act-auto",
        toolName: "update_table_status",
        toolInput: { table: "3", status: "READY" },
      },
    });

    expect(res.statusCode).toBe(403);
    expect(res.headers["content-type"]).toContain("application/problem+json");
    expect(res.json()).toMatchObject({
      type: "/errors/permission-denied",
      status: 403,
    });
    expect(api.tables.updateStatus).not.toHaveBeenCalled();
  });

  it("fails closed with 503 when autonomy settings cannot be loaded", async () => {
    await build();
    autonomyGet.mockRejectedValueOnce(new Error("db unavailable"));

    const res = await post({
      venueId: "v1",
      actionConfirm: {
        actionId: "act-autonomy-down",
        toolName: "update_table_status",
        toolInput: { table: "3", status: "READY" },
      },
    });

    expect(res.statusCode).toBe(503);
    expect(res.headers["content-type"]).toContain("application/problem+json");
    expect(api.tables.updateStatus).not.toHaveBeenCalled();
  });

  it("returns 400 RFC 7807 Problem Details + fieldErrors when edited fields fail Zod validation", async () => {
    await build();

    const res = await post({
      venueId: "v1",
      actionConfirm: {
        actionId: "act-bad",
        toolName: "update_table_status",
        toolInput: { table: "3", status: "NOT_A_REAL_STATUS" },
      },
    });

    expect(res.statusCode).toBe(400);
    expect(res.headers["content-type"]).toContain("application/problem+json");
    const body = res.json();
    expect(body).toMatchObject({
      type: "/errors/invalid-action-input",
      status: 400,
      fieldErrors: {
        status: expect.any(String),
      },
      toolInput: { table: "3", status: "NOT_A_REAL_STATUS" },
    });
    expect(body.fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: "status",
          value: "NOT_A_REAL_STATUS",
          error: expect.any(String),
        }),
      ])
    );
    expect(api.tables.updateStatus).not.toHaveBeenCalled();
  });

  it("enforces GenConfirmedRun idempotency so a resent confirm never writes twice", async () => {
    await build();
    const payload = {
      venueId: "v1",
      actionConfirm: {
        actionId: "act-idem",
        toolName: "update_table_status",
        toolInput: { table: "3", status: "DIRTY" },
      },
    };

    const first = await post(payload);
    const second = await post(payload);

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(api.tables.updateStatus).toHaveBeenCalledTimes(1);
    expect(second.json().undoToken).toBe(first.json().undoToken);
  });

  it("records the confirmed result in conversation history when conversationId is provided", async () => {
    await build();
    const { id: conversationId } = await conversations.create("user-1", "v1");

    const res = await post({
      venueId: "v1",
      conversationId,
      locale: "en-US",
      actionConfirm: {
        actionId: "act-hist",
        toolName: "update_table_status",
        toolInput: { table: "3", status: "READY" },
      },
    });

    expect(res.statusCode).toBe(200);
    const thread = await conversations.get(
      { id: conversationId, userId: "user-1", venueId: "v1" },
      { limit: 10 }
    );
    expect(thread?.messages).toHaveLength(1);
    expect(thread?.messages[0]).toMatchObject({
      idempotencyKey: "confirm:act-hist",
      role: "assistant",
      content: "Updated table 3 to ready.",
      toolState: {
        confirmedAction: {
          actionId: "act-hist",
          toolName: "update_table_status",
          outcome: "saved",
          undoToken: res.json().undoToken,
        },
      },
    });
  });

  it("skips recording history in incognito mode", async () => {
    await build();
    const { id: conversationId } = await conversations.create("user-1", "v1");

    const res = await post({
      venueId: "v1",
      conversationId,
      incognito: true,
      actionConfirm: {
        actionId: "act-incog",
        toolName: "update_table_status",
        toolInput: { table: "3", status: "READY" },
      },
    });

    expect(res.statusCode).toBe(200);
    const thread = await conversations.get(
      { id: conversationId, userId: "user-1", venueId: "v1" },
      { limit: 10 }
    );
    expect(thread?.messages).toHaveLength(0);
  });

  it("rejects a non-write toolName with 400", async () => {
    await build();
    const res = await post({
      venueId: "v1",
      actionConfirm: {
        actionId: "act-read",
        toolName: "check_availability",
        toolInput: {},
      },
    });
    expect(res.statusCode).toBe(400);
  });

  it("enforces per-user rate limit", async () => {
    currentUserId = "rate-limit-user";
    await build();
    for (let i = 0; i < CONFIRM_RATE_LIMIT.max; i++) {
      const r = await post({
        venueId: "v1",
        actionConfirm: {
          actionId: `act-rl-${i}`,
          toolName: "update_table_status",
          toolInput: { table: "3", status: "DIRTY" },
        },
      });
      expect(r.statusCode).toBe(200);
    }
    const limited = await post({
      venueId: "v1",
      actionConfirm: {
        actionId: "act-rl-over",
        toolName: "update_table_status",
        toolInput: { table: "3", status: "DIRTY" },
      },
    });
    expect(limited.statusCode).toBe(429);
    expect(limited.headers["retry-after"]).toBeDefined();
  });
});

describe("formatConfirmSummary exhaustiveness", () => {
  it("produces non-empty localized summaries for every write tool in en-US, es-MX, and fr-CA", () => {
    for (const toolName of GEN_WRITE_TOOL_NAMES) {
      for (const locale of ["en-US", "es-MX", "fr-CA"] as const) {
        const text = formatConfirmSummary({
          toolName,
          toolInput: {},
          result: { outcome: "saved" },
          locale,
        });
        expect(text.trim().length).toBeGreaterThan(0);
      }
    }
  });
});

describe("formatConfirmSummary create_reservation guestName branch", () => {
  it.each([
    ["en-US", "Reservation created for Ada."],
    ["es-MX", "Reservación creada para Ada."],
    ["fr-CA", "Réservation créée pour Ada."],
  ] as const)("names the guest in %s", (locale, expected) => {
    const text = formatConfirmSummary({
      toolName: "create_reservation",
      toolInput: { guestName: "Ada" },
      result: { outcome: "saved" },
      locale,
    });
    expect(text).toBe(expected);
  });

  it("falls back to the generic saved message when toolInput has no guestName", () => {
    const text = formatConfirmSummary({
      toolName: "create_reservation",
      toolInput: {},
      result: { outcome: "saved" },
      locale: "en-US",
    });
    expect(text).toBe("Reservation created.");
  });
});

describe("formatConfirmSummary update_table_status branch", () => {
  it.each([
    ["en-US", "Updated table 12 to ready."],
    ["es-MX", "Mesa 12 actualizada a lista."],
    ["fr-CA", "Table 12 mise à jour (prête)."],
  ] as const)("names the table and status in %s", (locale, expected) => {
    const text = formatConfirmSummary({
      toolName: "update_table_status",
      toolInput: { table: "12", status: "READY" },
      result: { outcome: "saved" },
      locale,
    });
    expect(text).toBe(expected);
  });

  it("lowercases a status with no localized label instead of dropping the table reference", () => {
    const text = formatConfirmSummary({
      toolName: "update_table_status",
      toolInput: { table: "7", status: "RESERVED" },
      result: { outcome: "saved" },
      locale: "en-US",
    });
    expect(text).toBe("Updated table 7 to reserved.");
  });

  it("falls back to the generic saved message when toolInput has no table reference", () => {
    const text = formatConfirmSummary({
      toolName: "update_table_status",
      toolInput: { status: "READY" },
      result: { outcome: "saved" },
      locale: "en-US",
    });
    expect(text).toBe("Table status updated.");
  });

  it("falls back to the generic saved message when toolInput has no status", () => {
    const text = formatConfirmSummary({
      toolName: "update_table_status",
      toolInput: { table: "12" },
      result: { outcome: "saved" },
      locale: "en-US",
    });
    expect(text).toBe("Table status updated.");
  });
});

describe("formatConfirmSummary unchanged branch", () => {
  it.each([
    ["en-US", "No changes were needed."],
    ["es-MX", "No fue necesario hacer cambios."],
    ["fr-CA", "Aucune modification n’était nécessaire."],
  ] as const)("reports no changes needed in %s", (locale, expected) => {
    const text = formatConfirmSummary({
      toolName: "update_venue_settings",
      toolInput: {},
      result: { outcome: "saved", unchanged: true },
      locale,
      unchanged: true,
    });
    expect(text).toBe(expected);
  });
});

describe("formatConfirmSummary when the contact is another guest's (#14821)", () => {
  it.each([
    ["en-US", "No guest was added: that phone or email is Bob Smith's. Try a different one."],
    ["es-MX", "No se agregó el cliente: ese teléfono o correo es de Bob Smith. Prueba con otro."],
    [
      "fr-CA",
      "Aucun client ajouté : ce téléphone ou ce courriel appartient à Bob Smith. Essayez-en un autre.",
    ],
  ] as const)("does not say a guest was added in %s", (locale, expected) => {
    const text = formatConfirmSummary({
      toolName: "add_guest",
      toolInput: { name: "Ana Smith" },
      result: { alreadyOnFile: true, unchanged: true, guest: { name: "Bob Smith" } },
      locale,
      unchanged: true,
    });
    expect(text).toBe(expected);
  });
});

describe("formatConfirmSummary when a deposit was released before the failure (#12940)", () => {
  it.each([
    [
      "en-US",
      "The deposit was released, but the reply may not be recorded. Check the recovery case.",
    ],
    [
      "es-MX",
      "El depósito se liberó, pero es posible que la respuesta no se haya registrado. Revisa el caso.",
    ],
    [
      "fr-CA",
      "Le dépôt a été libéré, mais la réponse n’est peut-être pas enregistrée. Vérifiez le dossier.",
    ],
  ] as const)("never says nothing was saved in %s", (locale, expected) => {
    const text = formatConfirmSummary({
      toolName: "send_recovery_reply",
      toolInput: {},
      result: { error: `${DEPOSIT_RELEASE_SAVED} was already saved. Check the recovery case.` },
      locale,
      failed: true,
    });
    expect(text).toBe(expected);
  });

  it("takes the deposit-released message over the unsure message", () => {
    const text = formatConfirmSummary({
      toolName: "send_recovery_reply",
      toolInput: {},
      result: { error: `${DEPOSIT_RELEASE_SAVED} was already saved. Check the recovery case.` },
      locale: "en-US",
      failed: true,
      unsure: true,
    });
    expect(text).toBe(
      "The deposit was released, but the reply may not be recorded. Check the recovery case."
    );
  });
});

describe("formatConfirmSummary failed branch without a deposit release", () => {
  it("passes through the result's own error detail in en-US", () => {
    const text = formatConfirmSummary({
      toolName: "update_venue_settings",
      toolInput: {},
      result: { error: "The venue's hours could not be parsed." },
      locale: "en-US",
      failed: true,
    });
    expect(text).toBe("The venue's hours could not be parsed.");
  });

  it.each([
    ["es-MX", "No se pudo completar ese cambio. No se guardó nada."],
    ["fr-CA", "Impossible d’effectuer cette modification. Rien n’a été enregistré."],
  ] as const)(
    "uses the generic failed message in %s even when the result carries an error detail",
    (locale, expected) => {
      const text = formatConfirmSummary({
        toolName: "update_venue_settings",
        toolInput: {},
        result: { error: "The venue's hours could not be parsed." },
        locale,
        failed: true,
      });
      expect(text).toBe(expected);
    }
  );

  it("uses the generic failed message in en-US when the result carries no error detail", () => {
    const text = formatConfirmSummary({
      toolName: "update_venue_settings",
      toolInput: {},
      result: {},
      locale: "en-US",
      failed: true,
    });
    expect(text).toBe("Couldn't complete that change. Nothing was saved.");
  });

  it("prefers the unsure message over the raw error detail when the save is unsure", () => {
    const text = formatConfirmSummary({
      toolName: "update_venue_settings",
      toolInput: {},
      result: { error: "timed out" },
      locale: "en-US",
      failed: true,
      unsure: true,
    });
    expect(text).toBe(
      "Couldn't confirm the change was saved. Check the current state before trying again."
    );
  });

  it("falls back to the generic failed message instead of throwing when result is null", () => {
    const text = formatConfirmSummary({
      toolName: "update_venue_settings",
      toolInput: {},
      result: null,
      locale: "en-US",
      failed: true,
    });
    expect(text).toBe("Couldn't complete that change. Nothing was saved.");
  });
});
