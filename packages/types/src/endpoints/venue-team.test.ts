import { describe, it, expect, expectTypeOf } from "vitest";
import { z } from "zod";
import { venueTeamEndpoints } from "./venue-team.js";
import {
  defineEndpoint,
  successResponse,
  type EndpointInput,
  type EndpointRouteGeneric,
  type EndpointSuccess,
} from "./define.js";
import type { ProblemDetails } from "../api.js";
import {
  VenueTeamSchema,
  toRequestJsonSchema,
  toResponseJsonSchema,
  venueTeamResponseJsonSchema,
  type VenueTeam,
} from "../schemas/index.js";

/**
 * Type-level contract, enforced by `pnpm --dir packages/types typecheck`
 * (vitest does not typecheck, so these live in a never-called function).
 */
function _typeLevelAssertions(): void {
  const { get } = venueTeamEndpoints;
  expectTypeOf<EndpointInput<typeof get>>().toEqualTypeOf<{ params: { id: string } }>();
  expectTypeOf<EndpointSuccess<typeof get>>().toEqualTypeOf<{ data: VenueTeam }>();
  type Route = EndpointRouteGeneric<typeof get>;
  expectTypeOf<Route["Params"]>().toEqualTypeOf<{ id: string }>();
  expectTypeOf<Route["Reply"]>().toEqualTypeOf<{ data: VenueTeam } | ProblemDetails>();

  // A handler reply that mismatches the declared 200 schema fails tsc: the
  // emergency-close grant alone is not the team.
  const grantOnly = {} as { data: { hostEmergencyClose: boolean } };
  // @ts-expect-error — not the team shape
  const _wrongSchema: Route["Reply"] = grantOnly;
  void _wrongSchema;

  // Wrong params fail tsc: the path segment is `:id`.
  // @ts-expect-error — params key `venueId` does not match `:id`
  defineEndpoint({ ...get, params: z.object({ venueId: z.string() }) });
  // A missing 2xx fails tsc.
  // @ts-expect-error — no 2xx response
  defineEndpoint({ ...get, responses: {} });
}

void _typeLevelAssertions;

describe("venueTeamEndpoints", () => {
  const { get } = venueTeamEndpoints;

  it("declares the one team read", () => {
    expect(Object.keys(venueTeamEndpoints)).toEqual(["get"]);
    expect(`${get.method} ${get.path}`).toBe("GET /api/v1/venues/:id/team");
  });

  it("declares only the 200 the route declared", () => {
    expect(Object.keys(get.responses)).toEqual(["200"]);
    expect(successResponse(get).status).toBe(200);
  });

  it("answers the shared team schema, not a copy", () => {
    expect(get.responses[200].body.shape.data).toBe(VenueTeamSchema);
  });

  it("derives the JSON Schemas the hand-written route used, byte for byte", () => {
    expect(toResponseJsonSchema(get.responses[200].body)).toEqual({
      type: "object",
      properties: { data: venueTeamResponseJsonSchema },
    });
    expect(toRequestJsonSchema(get.params)).toEqual({
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    });
  });
});
