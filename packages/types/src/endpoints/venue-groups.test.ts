import { describe, it, expect, expectTypeOf } from "vitest";
import { z } from "zod";
import {
  venueGroupEndpoints,
  venueGroupTonightEndpoint,
  VENUE_GROUPS_PREFIX,
  VENUE_GROUP_TONIGHT_PREFIX,
} from "./venue-groups.js";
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
  VenueGroupSchema,
  createVenueGroupBodyJsonSchema,
  listVenueGroupsQueryJsonSchema,
  toRequestJsonSchema,
  toResponseJsonSchema,
  updateVenueGroupBodyJsonSchema,
} from "../schemas/index.js";

type Group = z.infer<typeof VenueGroupSchema>;

/** "METHOD path" per definition, as `services/reservations/src/routes/venues.ts` mounts them. */
const ROUTE_TABLE = [
  ["list", "GET /api/v1/venues/groups"],
  ["get", "GET /api/v1/venues/groups/:id"],
  ["create", "POST /api/v1/venues/groups"],
  ["update", "PATCH /api/v1/venues/groups/:id"],
  ["delete", "DELETE /api/v1/venues/groups/:id"],
] as const;

/**
 * Type-level contract, enforced by `pnpm --dir packages/types typecheck`
 * (vitest does not typecheck, so these live in a never-called function).
 */
function _typeLevelAssertions(): void {
  const e = venueGroupEndpoints;
  expectTypeOf<EndpointSuccess<typeof e.get>>().toEqualTypeOf<{ data: Group }>();
  expectTypeOf<EndpointSuccess<typeof e.delete>>().toEqualTypeOf<undefined>();
  expectTypeOf<EndpointInput<typeof e.get>>().toEqualTypeOf<{ params: { id: string } }>();
  expectTypeOf<
    EndpointRouteGeneric<typeof e.get>["Reply"][keyof EndpointRouteGeneric<typeof e.get>["Reply"]]
  >().toEqualTypeOf<{ data: Group } | ProblemDetails>();

  // Wrong params fail tsc: the path segment is `:id`, not `:groupId`.
  // @ts-expect-error — params key `groupId` does not match `:id`
  defineEndpoint({ ...e.update, params: z.object({ groupId: z.string() }) });
}

void _typeLevelAssertions;

describe("venueGroupEndpoints", () => {
  const e = venueGroupEndpoints;

  it("declares exactly the five venue group routes, one definition each", () => {
    const declared = Object.entries(e).map(([name, def]) => [name, `${def.method} ${def.path}`]);
    expect(declared.sort()).toEqual(ROUTE_TABLE.map(([n, r]) => [n, r]).sort());
    expect(VENUE_GROUPS_PREFIX).toBe("/api/v1/venues/groups");
  });

  it("keeps each route's success status: 201 create, body-less 204 delete, 200 otherwise", () => {
    for (const [name, def] of Object.entries(e)) {
      const expected = name === "create" ? 201 : name === "delete" ? 204 : 200;
      expect(successResponse(def).status).toBe(expected);
    }
    expect(e.delete.responses[204].body).toBeNull();
  });

  it("declares the error statuses the hand-written routes declared", () => {
    const errorStatuses = (def: { responses: Record<number, unknown> }) =>
      Object.entries(def.responses)
        .filter(([, r]) => isProblemResponse(r as never))
        .map(([status]) => Number(status));
    expect(errorStatuses(e.list)).toEqual([401, 500]);
    expect(errorStatuses(e.get)).toEqual([401, 403, 404]);
    expect(errorStatuses(e.create)).toEqual([400, 401, 403]);
    expect(errorStatuses(e.update)).toEqual([400, 401, 403, 404]);
    expect(errorStatuses(e.delete)).toEqual([401, 403, 404, 409]);
  });

  it("derives the request JSON Schemas the hand-written routes used, byte for byte", () => {
    expect(toRequestJsonSchema(e.list.query)).toEqual(listVenueGroupsQueryJsonSchema);
    expect(toRequestJsonSchema(e.create.body)).toEqual(createVenueGroupBodyJsonSchema);
    expect(toRequestJsonSchema(e.update.body)).toEqual(updateVenueGroupBodyJsonSchema);
  });

  it("derives the params JSON Schema the routes spelled inline", () => {
    for (const def of [e.get, e.update, e.delete]) {
      expect(toRequestJsonSchema(def.params)).toEqual({
        type: "object",
        properties: { id: { type: "string", description: "Unique venue group identifier" } },
        required: ["id"],
      });
    }
  });

  it("answers the shared venue group schema rather than a copy", () => {
    expect(e.list.responses[200].body.shape.data.element).toBe(VenueGroupSchema);
    for (const def of [e.get, e.update]) {
      expect(def.responses[200].body.shape.data).toBe(VenueGroupSchema);
    }
    expect(e.create.responses[201].body.shape.data).toBe(VenueGroupSchema);
  });

  it("derives a response allowlist naming every field the group carries", () => {
    const schema = toResponseJsonSchema(e.get.responses[200].body) as {
      properties: { data: { properties: Record<string, unknown> } };
    };
    // `mapPrismaVenueGroup` (services/venue.ts) emits exactly these keys; a key missing here
    // is dropped from the response by fast-json-stringify.
    expect(Object.keys(schema.properties.data.properties).sort()).toEqual(
      ["id", "name", "slug", "settings", "createdAt"].sort()
    );
  });
});

describe("venueGroupTonightEndpoint", () => {
  it("declares GET /api/v1/venue-groups/:groupId/tonight with counts-only allowlist and 401/403", () => {
    expect(VENUE_GROUP_TONIGHT_PREFIX).toBe("/api/v1/venue-groups");
    expect(venueGroupTonightEndpoint.method).toBe("GET");
    expect(venueGroupTonightEndpoint.path).toBe("/api/v1/venue-groups/:groupId/tonight");
    expect(successResponse(venueGroupTonightEndpoint).status).toBe(200);
    expect(toRequestJsonSchema(venueGroupTonightEndpoint.params)).toEqual({
      type: "object",
      properties: { groupId: { type: "string", description: "Unique venue group identifier" } },
      required: ["groupId"],
    });
    const errorStatuses = Object.entries(venueGroupTonightEndpoint.responses)
      .filter(([, r]) => isProblemResponse(r as never))
      .map(([status]) => Number(status));
    expect(errorStatuses).toEqual([401, 403]);

    const schema = toResponseJsonSchema(venueGroupTonightEndpoint.responses[200].body) as {
      properties: {
        data: {
          properties: {
            totals: { properties: Record<string, unknown> };
            venues: { items: { properties: Record<string, unknown> } };
          };
        };
      };
    };
    const venueKeys = Object.keys(schema.properties.data.properties.venues.items.properties);
    for (const piiKey of ["guestName", "guestEmail", "guestPhone", "email", "phone", "notes"]) {
      expect(venueKeys).not.toContain(piiKey);
    }
    expect(venueKeys.sort()).toEqual(
      [
        "venueId",
        "name",
        "slug",
        "ianaTimezone",
        "currencyCode",
        "serviceDate",
        "bookedCovers",
        "seatedCovers",
        "completedCovers",
        "activeWaitlistCount",
        "maxEstimatedWaitMinutes",
        "openDepositExposureCents",
        "openDepositCount",
        "lostDemandMissesToday",
        "hostEmergencyClose",
      ].sort()
    );
  });
});
