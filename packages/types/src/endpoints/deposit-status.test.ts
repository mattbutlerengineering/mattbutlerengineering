import { describe, it, expect, expectTypeOf } from "vitest";
import { z } from "zod";
import { depositStatusEndpoints, RESERVATION_DEPOSIT_STATUS_PATH } from "./deposit-status.js";
import {
  defineEndpoint,
  successResponse,
  type EndpointInput,
  type EndpointRouteGeneric,
  type EndpointSuccess,
} from "./define.js";
import type { ProblemDetails } from "../api.js";
import {
  DepositStatusViewSchema,
  toRequestJsonSchema,
  toResponseJsonSchema,
  type DepositStatusView,
} from "../schemas/index.js";

/**
 * Type-level contract, enforced by `pnpm --dir packages/types typecheck`
 * (vitest does not typecheck, so these live in a never-called function).
 */
function _typeLevelAssertions(): void {
  expectTypeOf<EndpointInput<typeof depositStatusEndpoints.get>>().toEqualTypeOf<{
    params: { id: string };
  }>();
  expectTypeOf<EndpointSuccess<typeof depositStatusEndpoints.get>>().toEqualTypeOf<{
    data: DepositStatusView | null;
  }>();
  type Route = EndpointRouteGeneric<typeof depositStatusEndpoints.get>;
  expectTypeOf<Route["Params"]>().toEqualTypeOf<{ id: string }>();
  expectTypeOf<Route["Reply"][keyof Route["Reply"]]>().toEqualTypeOf<
    { data: DepositStatusView | null } | ProblemDetails
  >();

  // A handler reply that mismatches the declared 200 schema fails tsc.
  const withStripeId = {} as { data: { stripePaymentIntentId: string } };
  // @ts-expect-error — not the allowlisted deposit status view
  const _wrongSchema: Route["Reply"][keyof Route["Reply"]] = withStripeId;
  void _wrongSchema;

  // A mismatched status fails tsc: a second 2xx beside the declared 200 is refused...
  // @ts-expect-error — two 2xx responses (200 and 201)
  defineEndpoint({
    ...depositStatusEndpoints.get,
    responses: { ...depositStatusEndpoints.get.responses, 201: { body: z.object({}) } },
  });
  // ...and so are params that do not name the path's `:id`.
  // @ts-expect-error — params key `reservationId` does not match `:id`
  defineEndpoint({
    ...depositStatusEndpoints.get,
    params: z.object({ reservationId: z.string() }),
  });
}

void _typeLevelAssertions;

describe("depositStatusEndpoints", () => {
  const { get } = depositStatusEndpoints;

  it("declares the one venue-member deposit read", () => {
    expect(Object.keys(depositStatusEndpoints)).toEqual(["get"]);
    expect(`${get.method} ${get.path}`).toBe("GET /api/v1/reservations/:id/deposit-status");
    expect(RESERVATION_DEPOSIT_STATUS_PATH).toBe(get.path);
  });

  it("declares the statuses the route declared: 200, and 401/403/404 as problems", () => {
    expect(Object.keys(get.responses)).toEqual(["200", "401", "403", "404"]);
    expect(successResponse(get).status).toBe(200);
    for (const status of [401, 403, 404] as const) {
      expect(get.responses[status]).toHaveProperty("kind", "problem");
    }
  });

  it("answers the shared deposit status view or null, never a copy of it", () => {
    expect(get.responses[200].body.shape.data.unwrap()).toBe(DepositStatusViewSchema);
    expect(get.responses[200].body.safeParse({ data: null }).success).toBe(true);
  });

  it("derives a response allowlist of exactly the thirteen member-facing fields", () => {
    const schema = toResponseJsonSchema(get.responses[200].body) as {
      properties: { data: { nullable: boolean; properties: Record<string, unknown> } };
    };
    expect(schema.properties.data.nullable).toBe(true);
    expect(Object.keys(schema.properties.data.properties)).toEqual([
      "status",
      "amountCents",
      "currency",
      "heldAt",
      "appliedAt",
      "refundedAt",
      "forfeitedAt",
      "uncollectableAt",
      "postCaptureRefundCents",
      "refundOwedCents",
      "refundSettledCents",
      "refundAmountCents",
      "upgradeFeeChargedCents",
    ]);
    expect(JSON.stringify(schema)).not.toMatch(/stripe|required/i);
  });

  it("derives the params schema the hand-written route used", () => {
    expect(toRequestJsonSchema(get.params)).toEqual({
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    });
  });
});
