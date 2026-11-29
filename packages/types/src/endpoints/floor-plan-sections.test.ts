import { describe, it, expect, expectTypeOf } from "vitest";
import type { ProblemDetails } from "../api.js";
import { z } from "zod";
import { floorPlanSectionEndpoints, FLOOR_PLAN_SECTIONS_PREFIX } from "./floor-plan-sections.js";
import {
  defineEndpoint,
  successResponse,
  type EndpointInput,
  type EndpointRouteGeneric,
  type EndpointSuccess,
} from "./define.js";
import {
  FloorPlanSectionSchema,
  TableSchema,
  assignSectionTablesBodyJsonSchema,
  createFloorPlanSectionBodyJsonSchema,
  floorPlanSectionListQueryJsonSchema,
  floorPlanSectionVenueQueryJsonSchema,
  reorderFloorPlanSectionsBodyJsonSchema,
  toRequestJsonSchema,
  toResponseJsonSchema,
  updateFloorPlanSectionBodyJsonSchema,
  type FloorPlanSection,
} from "../schemas/index.js";

type Table = z.infer<typeof TableSchema>;

/** "METHOD path" per definition, as `services/reservations/src/routes/floor-plan-sections.ts` mounts them. */
const ROUTE_TABLE = [
  ["list", "GET /api/v1/floor-plan-sections"],
  ["create", "POST /api/v1/floor-plan-sections"],
  ["reorder", "PUT /api/v1/floor-plan-sections/order"],
  ["update", "PATCH /api/v1/floor-plan-sections/:sectionId"],
  ["delete", "DELETE /api/v1/floor-plan-sections/:sectionId"],
  ["assignTables", "PUT /api/v1/floor-plan-sections/:sectionId/tables"],
] as const;

/**
 * Type-level contract, enforced by `pnpm --dir packages/types typecheck`
 * (vitest does not typecheck, so these live in a never-called function).
 */
function _typeLevelAssertions(): void {
  const e = floorPlanSectionEndpoints;
  expectTypeOf<EndpointSuccess<typeof e.list>>().toEqualTypeOf<{ data: FloorPlanSection[] }>();
  expectTypeOf<EndpointSuccess<typeof e.create>>().toEqualTypeOf<{ data: FloorPlanSection }>();
  expectTypeOf<EndpointSuccess<typeof e.update>>().toEqualTypeOf<{ data: FloorPlanSection }>();
  expectTypeOf<EndpointSuccess<typeof e.reorder>>().toEqualTypeOf<{ data: FloorPlanSection[] }>();
  expectTypeOf<EndpointSuccess<typeof e.assignTables>>().toEqualTypeOf<{ data: Table[] }>();
  expectTypeOf<EndpointSuccess<typeof e.delete>>().toEqualTypeOf<undefined>();

  expectTypeOf<EndpointInput<typeof e.list>>().toEqualTypeOf<{
    query: { venueId: string; floorPlanId?: string | undefined };
  }>();
  expectTypeOf<EndpointInput<typeof e.delete>>().toEqualTypeOf<{
    params: { sectionId: string };
    query: { venueId: string };
  }>();
  expectTypeOf<EndpointInput<typeof e.assignTables>>().toEqualTypeOf<{
    params: { sectionId: string };
    query: { venueId: string };
    body: { tableIds: string[] };
  }>();
  // A body-less 204 maps to `undefined`, so `reply.code(204).send()` type-checks.
  expectTypeOf<EndpointRouteGeneric<typeof e.delete>["Reply"][204]>().toEqualTypeOf<undefined>();
  expectTypeOf<
    EndpointRouteGeneric<typeof e.assignTables>["Reply"][keyof EndpointRouteGeneric<
      typeof e.assignTables
    >["Reply"]]
  >().toEqualTypeOf<{ data: Table[] } | ProblemDetails>();

  // A handler reply that mismatches the declared schema fails tsc: a list of
  // sections is not the list of tables an assignment answers.
  type AssignReply = EndpointRouteGeneric<
    typeof e.assignTables
  >["Reply"][keyof EndpointRouteGeneric<typeof e.assignTables>["Reply"]];
  const sections = {} as { data: FloorPlanSection[] };
  // @ts-expect-error — sections are not tables
  const _wrongSchema: AssignReply = sections;
  void _wrongSchema;

  // Wrong params fail tsc: the path segment is `:sectionId`, not `:id`.
  // @ts-expect-error — params key `id` does not match `:sectionId`
  defineEndpoint({ ...e.update, params: z.object({ id: z.string() }) });

  // A mismatched status fails tsc: create declares 201, so a second 2xx is refused...
  // @ts-expect-error — two 2xx responses (200 and 201)
  defineEndpoint({
    ...e.create,
    responses: { ...e.create.responses, 200: { body: z.object({}) } },
  });
  // ...and delete cannot lose its only 2xx.
  // @ts-expect-error — no 2xx response
  defineEndpoint({ ...e.delete, responses: {} });
}

void _typeLevelAssertions;

describe("floorPlanSectionEndpoints", () => {
  const e = floorPlanSectionEndpoints;

  it("declares exactly the six section routes, one definition each", () => {
    const declared = Object.entries(e).map(([name, def]) => [name, `${def.method} ${def.path}`]);
    expect(declared.sort()).toEqual(ROUTE_TABLE.map(([n, r]) => [n, r]).sort());
    expect(FLOOR_PLAN_SECTIONS_PREFIX).toBe("/api/v1/floor-plan-sections");
  });

  it("keeps each route's success status: 201 create, body-less 204 delete, 200 otherwise", () => {
    expect(successResponse(e.list).status).toBe(200);
    expect(successResponse(e.create).status).toBe(201);
    expect(successResponse(e.reorder).status).toBe(200);
    expect(successResponse(e.update).status).toBe(200);
    expect(successResponse(e.assignTables).status).toBe(200);
    expect(successResponse(e.delete).status).toBe(204);
    expect(e.delete.responses[204].body).toBeNull();
  });

  it("declares every error status as a problem response, so an undeclared status fails tsc", () => {
    for (const def of Object.values(e)) {
      const responses = Object.values(def.responses);
      expect(responses.filter((r) => !("kind" in r))).toHaveLength(1);
    }
  });

  it("derives the request JSON Schemas the hand-written routes used, byte for byte", () => {
    expect(toRequestJsonSchema(e.list.query)).toEqual(floorPlanSectionListQueryJsonSchema);
    for (const def of [e.create, e.reorder, e.update, e.delete, e.assignTables]) {
      expect(toRequestJsonSchema(def.query)).toEqual(floorPlanSectionVenueQueryJsonSchema);
    }
    expect(toRequestJsonSchema(e.create.body)).toEqual(createFloorPlanSectionBodyJsonSchema);
    expect(toRequestJsonSchema(e.update.body)).toEqual(updateFloorPlanSectionBodyJsonSchema);
    expect(toRequestJsonSchema(e.reorder.body)).toEqual(reorderFloorPlanSectionsBodyJsonSchema);
    expect(toRequestJsonSchema(e.assignTables.body)).toEqual(assignSectionTablesBodyJsonSchema);
  });

  it("answers the shared section and table schemas rather than copies", () => {
    expect(e.list.responses[200].body.shape.data.element).toBe(FloorPlanSectionSchema);
    expect(e.reorder.responses[200].body.shape.data.element).toBe(FloorPlanSectionSchema);
    expect(e.create.responses[201].body.shape.data).toBe(FloorPlanSectionSchema);
    expect(e.update.responses[200].body.shape.data).toBe(FloorPlanSectionSchema);
    expect(e.assignTables.responses[200].body.shape.data.element).toBe(TableSchema);
  });

  it("derives a response allowlist naming every field the service mappers emit", () => {
    const sectionKeys = Object.keys(
      (
        toResponseJsonSchema(e.create.responses[201].body) as {
          properties: { data: { properties: Record<string, unknown> } };
        }
      ).properties.data.properties
    );
    expect(sectionKeys).toEqual(Object.keys(FloorPlanSectionSchema.shape));
    const tableKeys = Object.keys(
      (
        toResponseJsonSchema(e.assignTables.responses[200].body) as {
          properties: { data: { items: { properties: Record<string, unknown> } } };
        }
      ).properties.data.items.properties
    );
    expect(tableKeys).toEqual(Object.keys(TableSchema.shape));
  });
});
