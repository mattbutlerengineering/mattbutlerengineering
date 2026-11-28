/**
 * #9657 slice 2: an endpoint definition whose response body names
 * `ReservationSchema` / `ReservationHoldSchema` must serialize exactly like
 * today's hand-written holds routes, which point at the registered
 * `Reservation#` / `ReservationHold#` schemas. The hand-written response
 * schemas are captured from the real `holdRoutes` plugin, not copied.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import Fastify, { type FastifyInstance, type RouteOptions } from "fastify";
import {
  defineEndpoint,
  ReservationHoldSchema,
  ReservationSchema,
  RESERVATION_HOLD_SCHEMA_ID,
  SHARED_RESPONSE_REFS,
} from "@mbe/types";
import { registerEndpoint } from "@mbe/service-bootstrap";

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

import { registerSchemas } from "../schemas/index.js";
import { holdRoutes, HoldSchema } from "./holds.js";
import { createMockReservation } from "../test/mocks.js";

const apps: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
});

/** Response schemas of the real hand-written holds routes, keyed by `METHOD url`. */
async function handWrittenHoldResponses(): Promise<Map<string, Record<string, unknown>>> {
  const captured = new Map<string, Record<string, unknown>>();
  const app = Fastify({ logger: false });
  apps.push(app);
  registerSchemas(app);
  app.decorate("services", { holdService: { maybeCleanup: async () => undefined } } as never);
  app.addHook("onRoute", (route: RouteOptions) => {
    const schema = route.schema as { response?: Record<string, unknown> } | undefined;
    if (schema?.response) captured.set(`${String(route.method)} ${route.url}`, schema.response);
  });
  await app.register(holdRoutes, { prefix: "/api/v1/holds" });
  await app.ready();
  return captured;
}

// This service has no direct `zod` dependency, so the envelopes are built
// from an existing Zod object: `.pick({})` is an empty `z.object()`, and
// `shape.id` is a plain `z.string()`.
const emptyObject = ReservationHoldSchema.pick({});

const typedConfirm = defineEndpoint({
  method: "POST",
  path: "/x/typed-confirm",
  responses: {
    201: {
      body: emptyObject.extend({
        data: ReservationSchema,
        manageToken: ReservationHoldSchema.shape.id.optional(),
      }),
    },
  },
});

const typedHold = defineEndpoint({
  method: "GET",
  path: "/x/typed-hold",
  responses: { 200: { body: emptyObject.extend({ data: ReservationHoldSchema }) } },
});

const reservation = {
  ...createMockReservation({ venueId: "venue-1", guestId: "guest-1" }),
  // A column the wire contract does not list must be dropped by both.
  internalNote: "never on the wire",
};

const hold = {
  id: "hold-1",
  venueId: "venue-1",
  tableId: "table-123",
  date: "2026-02-15",
  startTime: new Date("2026-02-15T18:00:00.000Z"),
  endTime: new Date("2026-02-15T20:00:00.000Z"),
  partySize: 4,
  sessionId: "sess-1",
  expiresAt: new Date("2026-02-15T17:10:00.000Z"),
  createdAt: new Date("2026-02-15T17:00:00.000Z"),
  internalNote: "never on the wire",
};

describe("shared response refs for Reservation and ReservationHold", () => {
  it("pins the holds plugin's schema $id to the ref definitions emit", () => {
    expect(HoldSchema.$id).toBe(RESERVATION_HOLD_SCHEMA_ID);
    expect(SHARED_RESPONSE_REFS.get(ReservationHoldSchema)).toBe(`${HoldSchema.$id}#`);
  });

  it("serializes a real fixture byte-identically through the hand-written and the derived schema", async () => {
    const handWritten = await handWrittenHoldResponses();
    const confirm201 = handWritten.get("POST /api/v1/holds/:id/confirm")?.["201"];
    const get200 = handWritten.get("GET /api/v1/holds/:id")?.["200"];
    expect(confirm201).toBeDefined();
    expect(get200).toBeDefined();

    const app = Fastify({ logger: false });
    apps.push(app);
    registerSchemas(app);
    app.addSchema(HoldSchema);
    const confirmBody = { data: reservation, manageToken: "tok-1" };
    const holdBody = { data: hold };
    await app.register(
      async (plugin) => {
        plugin.post("/hand-confirm", { schema: { response: { 201: confirm201 } } }, (_r, reply) =>
          reply.code(201).send(confirmBody)
        );
        plugin.get("/hand-hold", { schema: { response: { 200: get200 } } }, async () => holdBody);
        registerEndpoint(plugin, typedConfirm, {
          docs: {},
          handler: async (_r, reply) => reply.code(201).send(confirmBody as never),
        });
        registerEndpoint(plugin, typedHold, {
          docs: {},
          handler: async () => holdBody as never,
        });
      },
      { prefix: "/x" }
    );
    await app.ready();

    const [handConfirm, typedConfirmRes, handHold, typedHoldRes] = await Promise.all([
      app.inject({ method: "POST", url: "/x/hand-confirm" }),
      app.inject({ method: "POST", url: "/x/typed-confirm" }),
      app.inject({ method: "GET", url: "/x/hand-hold" }),
      app.inject({ method: "GET", url: "/x/typed-hold" }),
    ]);

    expect(typedConfirmRes.statusCode).toBe(201);
    expect(typedConfirmRes.body).toBe(handConfirm.body);
    expect(typedConfirmRes.json().data.internalNote).toBeUndefined();
    expect(typedConfirmRes.json().data.id).toBe(reservation.id);
    expect(typedConfirmRes.json().manageToken).toBe("tok-1");

    expect(typedHoldRes.statusCode).toBe(200);
    expect(typedHoldRes.body).toBe(handHold.body);
    expect(typedHoldRes.json().data).toMatchObject({
      id: "hold-1",
      startTime: "2026-02-15T18:00:00.000Z",
    });
    expect(typedHoldRes.json().data.internalNote).toBeUndefined();
  });
});
