import { describe, it, expect, expectTypeOf } from "vitest";
import { z } from "zod";
import { tableEndpoints, TABLES_PREFIX } from "./tables.js";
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
  TableSchema,
  createTableBodyJsonSchema,
  listTablesQueryJsonSchema,
  toRequestJsonSchema,
  toResponseJsonSchema,
  updateTableBodyJsonSchema,
  updateTableStatusBodyJsonSchema,
} from "../schemas/index.js";

type Table = z.infer<typeof TableSchema>;

/** "METHOD path" per definition, as `services/reservations/src/routes/tables.ts` mounts them. */
const ROUTE_TABLE = [
  ["list", "GET /api/v1/tables"],
  ["get", "GET /api/v1/tables/:id"],
  ["create", "POST /api/v1/tables"],
  ["update", "PATCH /api/v1/tables/:id"],
  ["updateStatus", "PATCH /api/v1/tables/:id/status"],
  ["delete", "DELETE /api/v1/tables/:id"],
] as const;

/**
 * Type-level contract, enforced by `pnpm --dir packages/types typecheck`
 * (vitest does not typecheck, so these live in a never-called function).
 */
function _typeLevelAssertions(): void {
  const e = tableEndpoints;
  expectTypeOf<EndpointSuccess<typeof e.get>>().toEqualTypeOf<{ data: Table }>();
  expectTypeOf<EndpointSuccess<typeof e.delete>>().toEqualTypeOf<undefined>();
  expectTypeOf<EndpointInput<typeof e.get>>().toEqualTypeOf<{ params: { id: string } }>();
  expectTypeOf<
    EndpointRouteGeneric<typeof e.get>["Reply"][keyof EndpointRouteGeneric<typeof e.get>["Reply"]]
  >().toEqualTypeOf<{ data: Table } | ProblemDetails>();
  // A body-less 204 maps to `undefined`, so `reply.code(204).send()` type-checks.
  expectTypeOf<EndpointRouteGeneric<typeof e.delete>["Reply"][204]>().toEqualTypeOf<undefined>();

  // Wrong params fail tsc: the path segment is `:id`, not `:tableId`.
  // @ts-expect-error — params key `tableId` does not match `:id`
  defineEndpoint({ ...e.update, params: z.object({ tableId: z.string() }) });
}

void _typeLevelAssertions;

describe("tableEndpoints", () => {
  const e = tableEndpoints;

  it("declares exactly the six table routes, one definition each", () => {
    const declared = Object.entries(e).map(([name, def]) => [name, `${def.method} ${def.path}`]);
    expect(declared.sort()).toEqual(ROUTE_TABLE.map(([n, r]) => [n, r]).sort());
    expect(TABLES_PREFIX).toBe("/api/v1/tables");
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
    expect(errorStatuses(e.list)).toEqual([500]);
    expect(errorStatuses(e.get)).toEqual([404, 500]);
    expect(errorStatuses(e.create)).toEqual([400, 401, 403, 500]);
    expect(errorStatuses(e.update)).toEqual([401, 403, 404, 500]);
    expect(errorStatuses(e.updateStatus)).toEqual([400, 401, 404, 500]);
    expect(errorStatuses(e.delete)).toEqual([401, 404, 409, 500]);
  });

  it("derives the request JSON Schemas the hand-written routes used, byte for byte", () => {
    expect(toRequestJsonSchema(e.list.query)).toEqual(listTablesQueryJsonSchema);
    expect(toRequestJsonSchema(e.create.body)).toEqual(createTableBodyJsonSchema);
    expect(toRequestJsonSchema(e.update.body)).toEqual(updateTableBodyJsonSchema);
    expect(toRequestJsonSchema(e.updateStatus.body)).toEqual(updateTableStatusBodyJsonSchema);
  });

  it("derives the params JSON Schema the routes spelled inline", () => {
    for (const def of [e.get, e.update, e.updateStatus, e.delete]) {
      expect(toRequestJsonSchema(def.params)).toEqual({
        type: "object",
        properties: { id: { type: "string", description: "Unique table identifier" } },
        required: ["id"],
      });
    }
  });

  it("answers the shared table schema rather than a copy", () => {
    expect(e.list.responses[200].body.shape.data.element).toBe(TableSchema);
    for (const def of [e.get, e.update, e.updateStatus]) {
      expect(def.responses[200].body.shape.data).toBe(TableSchema);
    }
    expect(e.create.responses[201].body.shape.data).toBe(TableSchema);
  });

  it("derives a response allowlist naming every field `toTable` emits, nested ones included", () => {
    const schema = toResponseJsonSchema(e.get.responses[200].body) as {
      properties: { data: { properties: Record<string, { properties?: object }> } };
    };
    const table = schema.properties.data.properties;
    // `toTable` (services/serializers.ts) emits exactly these keys; a key missing here is
    // dropped from the response by fast-json-stringify.
    expect(Object.keys(table).sort()).toEqual(
      [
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
      ].sort()
    );
    expect(JSON.stringify(table.shapeMetadata)).toContain("rotation");
    expect(JSON.stringify(table.shapeMetadata)).toContain("color");
  });
});
