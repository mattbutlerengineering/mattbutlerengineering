import { describe, it, expect, expectTypeOf } from "vitest";
import type { z } from "zod";
import { depositEndpoints, DEPOSITS_PREFIX } from "./deposits.js";
import {
  isProblemResponse,
  successResponse,
  type EndpointInput,
  type EndpointSuccess,
} from "./define.js";
import {
  CreateDepositBodySchema,
  DepositSchema,
  createDepositBodyJsonSchema,
  toRequestJsonSchema,
  toResponseJsonSchema,
} from "../schemas/index.js";

type Deposit = z.infer<typeof DepositSchema>;

/** "METHOD path" per definition, as `services/reservations/src/routes/deposits.ts` mounts them. */
const ROUTE_TABLE = [
  ["capture", "POST /api/v1/deposits/:id/capture"],
  ["create", "POST /api/v1/deposits"],
  ["forfeit", "POST /api/v1/deposits/:id/forfeit"],
  ["retryRefund", "POST /api/v1/deposits/:id/retry-refund"],
  ["settleRefund", "POST /api/v1/deposits/:id/settle-refund"],
  ["owedRefunds", "GET /api/v1/deposits/owed-refunds"],
  ["get", "GET /api/v1/deposits/:id"],
  ["lookup", "GET /api/v1/deposits"],
  ["refund", "POST /api/v1/deposits/:id/refund"],
] as const;

/**
 * Type-level contract, enforced by `pnpm --dir packages/types typecheck`
 * (vitest does not typecheck, so these live in a never-called function).
 */
function _typeLevelAssertions(): void {
  expectTypeOf<EndpointSuccess<typeof depositEndpoints.get>>().toEqualTypeOf<{ data: Deposit }>();
  expectTypeOf<EndpointSuccess<typeof depositEndpoints.lookup>>().toEqualTypeOf<{
    data: Deposit | Deposit[] | null;
  }>();
  expectTypeOf<EndpointInput<typeof depositEndpoints.capture>>().toEqualTypeOf<{
    params: { id: string };
    query: { despiteSeating?: "true" | undefined };
  }>();
  expectTypeOf<EndpointInput<typeof depositEndpoints.refund>>().toEqualTypeOf<{
    params: { id: string };
  }>();
}

void _typeLevelAssertions;

describe("depositEndpoints", () => {
  const e = depositEndpoints;

  it("declares exactly the six deposit routes, one definition each", () => {
    const declared = Object.entries(e).map(([name, def]) => [name, `${def.method} ${def.path}`]);
    expect(declared.sort()).toEqual(ROUTE_TABLE.map(([n, r]) => [n, r]).sort());
    expect(DEPOSITS_PREFIX).toBe("/api/v1/deposits");
  });

  it("keeps each route's success status: 201 create, 200 otherwise", () => {
    for (const [name, def] of Object.entries(e)) {
      expect(successResponse(def).status).toBe(name === "create" ? 201 : 200);
    }
  });

  it("declares the error statuses the hand-written routes declared, and no others", () => {
    const errorStatuses = (def: { responses: Record<number, unknown> }) =>
      Object.entries(def.responses)
        .filter(([, r]) => isProblemResponse(r as never))
        .map(([status]) => Number(status));
    expect(errorStatuses(e.create)).toEqual([400, 404]);
    expect(errorStatuses(e.lookup)).toEqual([400, 404]);
    expect(errorStatuses(e.get)).toEqual([404]);
    for (const def of [e.capture, e.refund, e.forfeit, e.retryRefund, e.settleRefund]) {
      expect(errorStatuses(def)).toEqual([404, 409, 422]);
    }
  });

  it("derives the create body JSON Schema the hand-written route used, byte for byte", () => {
    expect(toRequestJsonSchema(e.create.body)).toEqual(createDepositBodyJsonSchema);
    expect(e.create.body).toBe(CreateDepositBodySchema);
  });

  it("answers the shared deposit schema rather than a copy", () => {
    expect(e.get.responses[200].body.shape.data).toBe(DepositSchema);
    expect(e.create.responses[201].body.shape.data).toBe(DepositSchema);
  });

  it("derives a response allowlist of exactly the 17 deposit fields", () => {
    const schema = toResponseJsonSchema(e.get.responses[200].body) as {
      properties: { data: { properties: Record<string, unknown> } };
    };
    expect(Object.keys(schema.properties.data.properties).sort()).toEqual(
      [
        "id",
        "reservationId",
        "amountCents",
        "currency",
        "status",
        "stripePaymentIntentId",
        "stripeCustomerId",
        "heldAt",
        "appliedAt",
        "refundedAt",
        "forfeitedAt",
        "uncollectableAt",
        "postCaptureRefundCents",
        "refundOwedCents",
        "refundSettledCents",
        "createdAt",
        "updatedAt",
      ].sort()
    );
  });

  it("keeps null a union branch of the lookup answer, never `nullable` on an anyOf", () => {
    const schema = JSON.stringify(toResponseJsonSchema(e.lookup.responses[200].body));
    // `null` is its own anyOf branch (a typed, nullable enum of null), and no
    // `nullable` sits on the anyOf itself, which fast-json-stringify rejects.
    expect(schema).toContain('"enum":[null]');
    expect(schema).not.toContain('"data":{"nullable"');
  });
});
