import { describe, it, expect, expectTypeOf } from "vitest";
import { z } from "zod";
import { waitlistEndpoints, WAITLIST_PREFIX } from "./waitlist.js";
import {
  defineEndpoint,
  isProblemResponse,
  successResponse,
  type EndpointInput,
  type EndpointRouteGeneric,
  type EndpointSuccess,
} from "./define.js";
import type { ProblemDetails } from "../api.js";
import {
  WaitlistEntrySchema,
  createWaitlistBodyJsonSchema,
  listWaitlistQueryJsonSchema,
  toRequestJsonSchema,
  toResponseJsonSchema,
} from "../schemas/index.js";

type Entry = z.infer<typeof WaitlistEntrySchema>;

/** "METHOD path" per definition, as `services/reservations/src/routes/waitlist.ts` mounts them. */
const ROUTE_TABLE = [
  ["create", "POST /api/v1/waitlist"],
  ["list", "GET /api/v1/waitlist"],
  ["get", "GET /api/v1/waitlist/:id"],
  ["notify", "PUT /api/v1/waitlist/:id/notify"],
  ["seat", "PUT /api/v1/waitlist/:id/seat"],
  ["cancel", "PUT /api/v1/waitlist/:id/cancel"],
  ["expire", "PUT /api/v1/waitlist/:id/expire"],
] as const;

/**
 * Type-level contract, enforced by `pnpm --dir packages/types typecheck`
 * (vitest does not typecheck, so these live in a never-called function).
 */
function _typeLevelAssertions(): void {
  const e = waitlistEndpoints;
  expectTypeOf<EndpointSuccess<typeof e.get>>().toEqualTypeOf<{ data: Entry }>();
  expectTypeOf<EndpointInput<typeof e.seat>>().toEqualTypeOf<{ params: { id: string } }>();
  expectTypeOf<
    EndpointRouteGeneric<typeof e.get>["Reply"][keyof EndpointRouteGeneric<typeof e.get>["Reply"]]
  >().toEqualTypeOf<{ data: Entry } | ProblemDetails>();

  // Wrong params fail tsc: the path segment is `:id`, not `:entryId`.
  // @ts-expect-error — params key `entryId` does not match `:id`
  defineEndpoint({ ...e.seat, params: z.object({ entryId: z.string() }) });
}

void _typeLevelAssertions;

describe("waitlistEndpoints", () => {
  const e = waitlistEndpoints;

  it("declares exactly the seven waitlist routes, one definition each", () => {
    const declared = Object.entries(e).map(([name, def]) => [name, `${def.method} ${def.path}`]);
    expect(declared.sort()).toEqual(ROUTE_TABLE.map(([n, r]) => [n, r]).sort());
    expect(WAITLIST_PREFIX).toBe("/api/v1/waitlist");
  });

  it("keeps each route's success status: 201 create, 200 otherwise", () => {
    for (const [name, def] of Object.entries(e)) {
      expect(successResponse(def).status).toBe(name === "create" ? 201 : 200);
    }
  });

  it("declares the error statuses the hand-written routes declared", () => {
    const errorStatuses = (def: { responses: Record<number, unknown> }) =>
      Object.entries(def.responses)
        .filter(([, r]) => isProblemResponse(r as never))
        .map(([status]) => Number(status));
    expect(errorStatuses(e.create)).toEqual([400, 500]);
    expect(errorStatuses(e.list)).toEqual([400]);
    for (const def of [e.get, e.notify, e.seat, e.cancel, e.expire]) {
      expect(errorStatuses(def)).toEqual([404]);
    }
  });

  it("derives the request JSON Schemas the hand-written routes used, byte for byte", () => {
    expect(toRequestJsonSchema(e.create.body)).toEqual(createWaitlistBodyJsonSchema);
    expect(toRequestJsonSchema(e.list.query)).toEqual(listWaitlistQueryJsonSchema);
  });

  it("derives the params JSON Schema the routes spelled inline", () => {
    for (const def of [e.get, e.notify, e.seat, e.cancel, e.expire]) {
      expect(toRequestJsonSchema(def.params)).toEqual({
        type: "object",
        properties: { id: { type: "string" } },
        required: ["id"],
      });
    }
  });

  it("answers the shared waitlist entry schema rather than a copy", () => {
    expect(e.list.responses[200].body.shape.data.element).toBe(WaitlistEntrySchema);
    for (const def of [e.get, e.notify, e.seat, e.cancel, e.expire]) {
      expect(def.responses[200].body.shape.data).toBe(WaitlistEntrySchema);
    }
    expect(e.create.responses[201].body.shape.data).toBe(WaitlistEntrySchema);
  });

  it("answers a coded problem distinguishing why notify lost the race (#12443)", () => {
    const conflict = e.notify.responses[409];
    expect(isProblemResponse(conflict as never)).toBe(false);
    expect(conflict.body.shape.code.options).toEqual(["already-notified", "not-waiting"]);
  });

  it("answers coded RFC 7807 problems when waitlist SMS is unconfigured or fails (#12989)", () => {
    const failed = e.notify.responses[502];
    const unconfigured = e.notify.responses[503];
    expect(isProblemResponse(failed as never)).toBe(false);
    expect(isProblemResponse(unconfigured as never)).toBe(false);
    expect(failed.body.shape.code.value).toBe("sms-delivery-failed");
    expect(unconfigured.body.shape.code.value).toBe("sms-not-configured");
  });

  it("derives a response allowlist naming every field the entry carries", () => {
    const schema = toResponseJsonSchema(e.get.responses[200].body) as {
      properties: { data: { properties: Record<string, unknown> } };
    };
    // `WaitlistEntryData` (services/waitlist.ts) carries exactly these keys; a key missing here
    // is dropped from the response by fast-json-stringify.
    expect(Object.keys(schema.properties.data.properties).sort()).toEqual(
      [
        "id",
        "venueId",
        "partySize",
        "guestName",
        "guestPhone",
        "guestEmail",
        "position",
        "estimatedWaitMinutes",
        "status",
        "notifiedAt",
        "notifiedChannel",
        "expiresAt",
        "createdAt",
        "updatedAt",
      ].sort()
    );
  });
});
