import { describe, it, expect, expectTypeOf } from "vitest";
import { z } from "zod";
import { floorPlanEndpoints, FLOOR_PLANS_PREFIX } from "./floor-plans.js";
import {
  defineEndpoint,
  successResponse,
  type EndpointInput,
  type EndpointRouteGeneric,
  type EndpointSuccess,
} from "./define.js";
import {
  FloorPlanSchema,
  TableSchema,
  assignTableBodyJsonSchema,
  createFloorPlanBodyJsonSchema,
  listFloorPlansQueryJsonSchema,
  toRequestJsonSchema,
  toResponseJsonSchema,
  updateFloorPlanBodyJsonSchema,
  updateTablePositionsBodyJsonSchema,
} from "../schemas/index.js";

type FloorPlan = z.infer<typeof FloorPlanSchema>;
type Table = z.infer<typeof TableSchema>;

/** "METHOD path" per definition, as `services/reservations/src/routes/floor-plans.ts` mounts them. */
const ROUTE_TABLE = [
  ["list", "GET /api/v1/floor-plans"],
  ["getActiveForVenue", "GET /api/v1/floor-plans/venue/:venueId/active"],
  ["get", "GET /api/v1/floor-plans/:id"],
  ["create", "POST /api/v1/floor-plans"],
  ["clone", "POST /api/v1/floor-plans/:id/clone"],
  ["update", "PATCH /api/v1/floor-plans/:id"],
  ["activate", "POST /api/v1/floor-plans/:id/activate"],
  ["updateTablePositions", "POST /api/v1/floor-plans/tables/positions"],
  ["assignTable", "POST /api/v1/floor-plans/tables/:tableId/assign"],
  ["removeTable", "POST /api/v1/floor-plans/tables/:tableId/remove"],
  ["proposal", "POST /api/v1/floor-plans/:id/proposal"],
  ["delete", "DELETE /api/v1/floor-plans/:id"],
] as const;

/**
 * Type-level contract, enforced by `pnpm --dir packages/types typecheck`
 * (vitest does not typecheck, so these live in a never-called function).
 */
function _typeLevelAssertions(): void {
  const e = floorPlanEndpoints;
  expectTypeOf<EndpointSuccess<typeof e.get>>().toEqualTypeOf<{ data: FloorPlan }>();
  expectTypeOf<EndpointSuccess<typeof e.updateTablePositions>>().toEqualTypeOf<{
    data: Table[];
  }>();
  expectTypeOf<EndpointSuccess<typeof e.assignTable>>().toEqualTypeOf<{ data: Table }>();
  expectTypeOf<EndpointSuccess<typeof e.delete>>().toEqualTypeOf<undefined>();
  expectTypeOf<EndpointInput<typeof e.get>>().toEqualTypeOf<{ params: { id: string } }>();
  expectTypeOf<EndpointInput<typeof e.assignTable>["params"]>().toEqualTypeOf<{
    tableId: string;
  }>();
  // A body-less 204 maps to `undefined`, so `reply.code(204).send()` type-checks.
  expectTypeOf<EndpointRouteGeneric<typeof e.delete>["Reply"][204]>().toEqualTypeOf<undefined>();
  expectTypeOf<
    EndpointRouteGeneric<typeof e.get>["Reply"][keyof EndpointRouteGeneric<typeof e.get>["Reply"]]
  >().toEqualTypeOf<{ data: FloorPlan }>();

  // A handler reply that mismatches the declared schema fails tsc.
  type TableReply = EndpointRouteGeneric<typeof e.assignTable>["Reply"][keyof EndpointRouteGeneric<
    typeof e.assignTable
  >["Reply"]];
  const plan = {} as { data: FloorPlan };
  // @ts-expect-error — a floor plan is not a table
  const _wrongSchema: TableReply = plan;
  void _wrongSchema;

  // Wrong params fail tsc: the path segment is `:id`, not `:planId`.
  // @ts-expect-error — params key `planId` does not match `:id`
  defineEndpoint({ ...e.update, params: z.object({ planId: z.string() }) });
}

void _typeLevelAssertions;

describe("floorPlanEndpoints", () => {
  const e = floorPlanEndpoints;

  it("declares exactly the twelve floor plan routes, one definition each", () => {
    const declared = Object.entries(e).map(([name, def]) => [name, `${def.method} ${def.path}`]);
    expect(declared.sort()).toEqual(ROUTE_TABLE.map(([n, r]) => [n, r]).sort());
    expect(FLOOR_PLANS_PREFIX).toBe("/api/v1/floor-plans");
  });

  it("keeps each route's success status: 201 creates and clones, body-less 204 delete, 200 otherwise", () => {
    for (const [name, def] of Object.entries(e)) {
      const expected = name === "create" || name === "clone" ? 201 : name === "delete" ? 204 : 200;
      expect(successResponse(def).status).toBe(expected);
    }
    expect(e.delete.responses[204].body).toBeNull();
  });

  it("declares every error status as a problem response, so an undeclared status fails tsc", () => {
    for (const [name, def] of Object.entries(e)) {
      const responses = Object.values(def.responses);
      // The proposal's 409 is the exception: it carries the blocked or stale rows.
      expect(responses.filter((r) => !("kind" in r))).toHaveLength(name === "proposal" ? 2 : 1);
    }
  });

  it("derives the request JSON Schemas the hand-written routes used, byte for byte", () => {
    expect(toRequestJsonSchema(e.list.query)).toEqual(listFloorPlansQueryJsonSchema);
    expect(toRequestJsonSchema(e.create.body)).toEqual(createFloorPlanBodyJsonSchema);
    expect(toRequestJsonSchema(e.update.body)).toEqual(updateFloorPlanBodyJsonSchema);
    expect(toRequestJsonSchema(e.updateTablePositions.body)).toEqual(
      updateTablePositionsBodyJsonSchema
    );
    expect(toRequestJsonSchema(e.assignTable.body)).toEqual(assignTableBodyJsonSchema);
  });

  it("derives the params JSON Schemas for each path segment", () => {
    expect(toRequestJsonSchema(e.get.params)).toEqual({
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    });
    expect(Object.keys(e.getActiveForVenue.params.shape)).toEqual(["venueId"]);
    expect(Object.keys(e.removeTable.params.shape)).toEqual(["tableId"]);
  });

  it("answers the shared floor plan and table schemas rather than copies", () => {
    expect(e.list.responses[200].body.shape.data.element).toBe(FloorPlanSchema);
    for (const def of [e.getActiveForVenue, e.get, e.update, e.activate]) {
      expect(def.responses[200].body.shape.data).toBe(FloorPlanSchema);
    }
    expect(e.create.responses[201].body.shape.data).toBe(FloorPlanSchema);
    expect(e.clone.responses[201].body.shape.data).toBe(FloorPlanSchema);
    expect(e.updateTablePositions.responses[200].body.shape.data.element).toBe(TableSchema);
    expect(e.assignTable.responses[200].body.shape.data).toBe(TableSchema);
    expect(e.removeTable.responses[200].body.shape.data).toBe(TableSchema);
  });

  it("derives a response allowlist naming every field the service mappers emit", () => {
    const keysOf = (schema: unknown, ...path: string[]): string[] => {
      const node = path.reduce<Record<string, unknown>>(
        (acc, key) => acc[key] as Record<string, unknown>,
        schema as Record<string, unknown>
      );
      return Object.keys(node);
    };
    // `mapPrismaFloorPlan` (services/floor-plan.ts) emits exactly these keys.
    expect(
      keysOf(toResponseJsonSchema(e.get.responses[200].body), "properties", "data", "properties")
    ).toEqual([
      "id",
      "venueId",
      "name",
      "isActive",
      "layoutJson",
      "tables",
      "createdAt",
      "updatedAt",
    ]);
    // `toTable` (services/serializers.ts) emits exactly these keys.
    expect(
      keysOf(
        toResponseJsonSchema(e.assignTable.responses[200].body),
        "properties",
        "data",
        "properties"
      )
    ).toEqual([
      "id",
      "name",
      "tableNumber",
      "capacity",
      "minCovers",
      "maxCovers",
      "location",
      "isActive",
      "priority",
      "status",
      "venueId",
      "floorPlanId",
      "sectionId",
      "features",
      "upgradeFeeCents",
      "minimumSpendCents",
      "shapeMetadata",
      "createdAt",
      "updatedAt",
    ]);
  });
});
