import { describe, it, expect, expectTypeOf } from "vitest";
import type { ProblemDetails } from "../api.js";
import { z } from "zod";
import { menuEndpoints, MENUS_PREFIX } from "./menus.js";
import {
  defineEndpoint,
  successResponse,
  type EndpointInput,
  type EndpointRouteGeneric,
  type EndpointSuccess,
} from "./define.js";
import {
  MenuItemSchema,
  MenuSchema,
  MenuSectionSchema,
  MenuWithSectionsSchema,
  createMenuBodyJsonSchema,
  createMenuItemBodyJsonSchema,
  createMenuSectionBodyJsonSchema,
  menuVenueQueryJsonSchema,
  reorderMenuBodyJsonSchema,
  toRequestJsonSchema,
  toResponseJsonSchema,
  updateMenuBodyJsonSchema,
  updateMenuItemBodyJsonSchema,
  updateMenuSectionBodyJsonSchema,
  type Menu,
  type MenuItem,
  type MenuSection,
  type MenuWithSections,
} from "../schemas/index.js";

/** "METHOD path" per definition, as `services/reservations/src/routes/menus.ts` mounts them. */
const ROUTE_TABLE = [
  ["list", "GET /api/v1/menus"],
  ["create", "POST /api/v1/menus"],
  ["get", "GET /api/v1/menus/:menuId"],
  ["update", "PATCH /api/v1/menus/:menuId"],
  ["delete", "DELETE /api/v1/menus/:menuId"],
  ["createSection", "POST /api/v1/menus/:menuId/sections"],
  ["reorderSections", "PUT /api/v1/menus/:menuId/sections/order"],
  ["updateSection", "PATCH /api/v1/menus/:menuId/sections/:sectionId"],
  ["deleteSection", "DELETE /api/v1/menus/:menuId/sections/:sectionId"],
  ["createItem", "POST /api/v1/menus/:menuId/sections/:sectionId/items"],
  ["reorderItems", "PUT /api/v1/menus/:menuId/sections/:sectionId/items/order"],
  ["updateItem", "PATCH /api/v1/menus/:menuId/sections/:sectionId/items/:itemId"],
  ["deleteItem", "DELETE /api/v1/menus/:menuId/sections/:sectionId/items/:itemId"],
] as const;

/**
 * Type-level contract, enforced by `pnpm --dir packages/types typecheck`
 * (vitest does not typecheck, so these live in a never-called function).
 */
function _typeLevelAssertions(): void {
  const e = menuEndpoints;
  expectTypeOf<EndpointSuccess<typeof e.list>>().toEqualTypeOf<{ data: Menu[] }>();
  expectTypeOf<EndpointSuccess<typeof e.create>>().toEqualTypeOf<{ data: Menu }>();
  expectTypeOf<EndpointSuccess<typeof e.get>>().toEqualTypeOf<{ data: MenuWithSections }>();
  expectTypeOf<EndpointSuccess<typeof e.reorderSections>>().toEqualTypeOf<{
    data: MenuSection[];
  }>();
  expectTypeOf<EndpointSuccess<typeof e.createItem>>().toEqualTypeOf<{ data: MenuItem }>();
  expectTypeOf<EndpointSuccess<typeof e.reorderItems>>().toEqualTypeOf<{ data: MenuItem[] }>();
  expectTypeOf<EndpointSuccess<typeof e.deleteItem>>().toEqualTypeOf<undefined>();

  expectTypeOf<EndpointInput<typeof e.list>>().toEqualTypeOf<{ query: { venueId: string } }>();
  expectTypeOf<EndpointInput<typeof e.deleteItem>>().toEqualTypeOf<{
    params: { menuId: string; sectionId: string; itemId: string };
    query: { venueId: string };
  }>();
  expectTypeOf<EndpointInput<typeof e.reorderSections>>().toEqualTypeOf<{
    params: { menuId: string };
    query: { venueId: string };
    body: { ids: string[] };
  }>();
  // A body-less 204 maps to `undefined`, so `reply.code(204).send()` type-checks.
  expectTypeOf<EndpointRouteGeneric<typeof e.delete>["Reply"][204]>().toEqualTypeOf<undefined>();
  expectTypeOf<
    EndpointRouteGeneric<typeof e.get>["Reply"][keyof EndpointRouteGeneric<typeof e.get>["Reply"]]
  >().toEqualTypeOf<{ data: MenuWithSections } | ProblemDetails>();

  // A handler reply that mismatches the declared schema fails tsc.
  type SectionReply = EndpointRouteGeneric<
    typeof e.reorderSections
  >["Reply"][keyof EndpointRouteGeneric<typeof e.reorderSections>["Reply"]];
  const items = {} as { data: MenuItem[] };
  // @ts-expect-error — items are not sections
  const _wrongSchema: SectionReply = items;
  void _wrongSchema;

  // Wrong params fail tsc: the path segment is `:menuId`, not `:id`.
  // @ts-expect-error — params key `id` does not match `:menuId`
  defineEndpoint({ ...e.update, params: z.object({ id: z.string() }) });
  // delete cannot lose its only 2xx.
  // @ts-expect-error — no 2xx response
  defineEndpoint({ ...e.delete, responses: {} });
}

void _typeLevelAssertions;

describe("menuEndpoints", () => {
  const e = menuEndpoints;

  it("declares exactly the thirteen operator menu routes, one definition each", () => {
    const declared = Object.entries(e).map(([name, def]) => [name, `${def.method} ${def.path}`]);
    expect(declared.sort()).toEqual(ROUTE_TABLE.map(([n, r]) => [n, r]).sort());
    expect(MENUS_PREFIX).toBe("/api/v1/menus");
  });

  it("keeps each route's success status: 201 creates, body-less 204 deletes, 200 otherwise", () => {
    for (const [name, def] of Object.entries(e)) {
      const expected = name.startsWith("create") ? 201 : name.startsWith("delete") ? 204 : 200;
      expect(successResponse(def).status).toBe(expected);
    }
    for (const def of [e.delete, e.deleteSection, e.deleteItem]) {
      expect(def.responses[204].body).toBeNull();
    }
  });

  it("declares every error status as a problem response, so an undeclared status fails tsc", () => {
    for (const def of Object.values(e)) {
      const responses = Object.values(def.responses);
      expect(responses.filter((r) => !("kind" in r))).toHaveLength(1);
    }
  });

  it("derives the request JSON Schemas the hand-written routes used, byte for byte", () => {
    for (const def of Object.values(e)) {
      expect(toRequestJsonSchema(def.query)).toEqual(menuVenueQueryJsonSchema);
    }
    expect(toRequestJsonSchema(e.create.body)).toEqual(createMenuBodyJsonSchema);
    expect(toRequestJsonSchema(e.update.body)).toEqual(updateMenuBodyJsonSchema);
    expect(toRequestJsonSchema(e.createSection.body)).toEqual(createMenuSectionBodyJsonSchema);
    expect(toRequestJsonSchema(e.updateSection.body)).toEqual(updateMenuSectionBodyJsonSchema);
    expect(toRequestJsonSchema(e.createItem.body)).toEqual(createMenuItemBodyJsonSchema);
    expect(toRequestJsonSchema(e.updateItem.body)).toEqual(updateMenuItemBodyJsonSchema);
    expect(toRequestJsonSchema(e.reorderSections.body)).toEqual(reorderMenuBodyJsonSchema);
    expect(toRequestJsonSchema(e.reorderItems.body)).toEqual(reorderMenuBodyJsonSchema);
  });

  it("derives the params JSON Schema the hand-written routes declared", () => {
    expect(toRequestJsonSchema(e.get.params)).toEqual({
      type: "object",
      properties: { menuId: { type: "string" } },
      required: ["menuId"],
    });
    expect(Object.keys(e.deleteItem.params.shape)).toEqual(["menuId", "sectionId", "itemId"]);
  });

  it("answers the shared menu schemas rather than copies", () => {
    expect(e.list.responses[200].body.shape.data.element).toBe(MenuSchema);
    expect(e.create.responses[201].body.shape.data).toBe(MenuSchema);
    expect(e.update.responses[200].body.shape.data).toBe(MenuSchema);
    expect(e.get.responses[200].body.shape.data).toBe(MenuWithSectionsSchema);
    expect(e.createSection.responses[201].body.shape.data).toBe(MenuSectionSchema);
    expect(e.updateSection.responses[200].body.shape.data).toBe(MenuSectionSchema);
    expect(e.reorderSections.responses[200].body.shape.data.element).toBe(MenuSectionSchema);
    expect(e.createItem.responses[201].body.shape.data).toBe(MenuItemSchema);
    expect(e.updateItem.responses[200].body.shape.data).toBe(MenuItemSchema);
    expect(e.reorderItems.responses[200].body.shape.data.element).toBe(MenuItemSchema);
  });

  it("derives a response allowlist naming every field the service mappers emit", () => {
    const keysOf = (schema: unknown, ...path: string[]): string[] => {
      const node = path.reduce<Record<string, unknown>>(
        (acc, key) => acc[key] as Record<string, unknown>,
        schema as Record<string, unknown>
      );
      return Object.keys(node);
    };
    expect(
      keysOf(toResponseJsonSchema(e.create.responses[201].body), "properties", "data", "properties")
    ).toEqual(Object.keys(MenuSchema.shape));
    expect(
      keysOf(
        toResponseJsonSchema(e.get.responses[200].body),
        "properties",
        "data",
        "properties",
        "sections",
        "items",
        "properties",
        "items",
        "items",
        "properties"
      )
    ).toEqual(Object.keys(MenuItemSchema.shape));
  });
});
