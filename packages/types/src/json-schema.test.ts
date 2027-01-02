import { describe, it, expect, expectTypeOf } from "vitest";
import { z } from "zod";
import { ReservationSchema, ReservationHoldSchema } from "./schemas/reservation.js";
import type { ReservationHold } from "./availability.js";
import {
  userPreferencesJsonSchema,
  userJsonSchema,
  tableShapeMetadataJsonSchema,
  tableJsonSchema,
  reservationJsonSchema,
  venueGroupJsonSchema,
  venueJsonSchema,
  guestJsonSchema,
  guestSegmentJsonSchema,
  floorPlanLayoutJsonSchema,
  floorPlanJsonSchema,
  sessionJsonSchema,
  sessionEventJsonSchema,
  createSessionBodyJsonSchema,
  paginationJsonSchema,
  problemDetailsJsonSchema,
  toRequestJsonSchema,
  walkInBodyJsonSchema,
  createReservationBodyJsonSchema,
  publicReservationBodyJsonSchema,
  toResponseJsonSchema,
  SHARED_RESPONSE_REFS,
} from "./schemas/json-schema.js";
import { WalkInBodySchema } from "./schemas/reservation-requests.js";
import { GuestSchema, GuestSegmentSchema } from "./schemas/guest.js";
import { paginatedResponseSchema } from "./schemas/common.js";

describe("JSON Schema generation (toFastifyJsonSchema)", () => {
  describe("structural requirements", () => {
    const allSchemas = [
      { name: "userPreferencesJsonSchema", schema: userPreferencesJsonSchema },
      { name: "userJsonSchema", schema: userJsonSchema },
      { name: "tableShapeMetadataJsonSchema", schema: tableShapeMetadataJsonSchema },
      { name: "tableJsonSchema", schema: tableJsonSchema },
      { name: "reservationJsonSchema", schema: reservationJsonSchema },
      { name: "venueGroupJsonSchema", schema: venueGroupJsonSchema },
      { name: "venueJsonSchema", schema: venueJsonSchema },
      { name: "guestJsonSchema", schema: guestJsonSchema },
      { name: "guestSegmentJsonSchema", schema: guestSegmentJsonSchema },
      { name: "floorPlanLayoutJsonSchema", schema: floorPlanLayoutJsonSchema },
      { name: "floorPlanJsonSchema", schema: floorPlanJsonSchema },
      { name: "sessionJsonSchema", schema: sessionJsonSchema },
      { name: "sessionEventJsonSchema", schema: sessionEventJsonSchema },
      { name: "createSessionBodyJsonSchema", schema: createSessionBodyJsonSchema },
      { name: "paginationJsonSchema", schema: paginationJsonSchema },
      { name: "problemDetailsJsonSchema", schema: problemDetailsJsonSchema },
    ];

    it.each(allSchemas)("$name has a $id", ({ schema }) => {
      expect(schema).toHaveProperty("$id");
      expect(typeof schema.$id).toBe("string");
      expect(schema.$id.length).toBeGreaterThan(0);
    });

    it.each(allSchemas)("$name does not have $schema (stripped for Fastify)", ({ schema }) => {
      expect(schema).not.toHaveProperty("$schema");
    });

    it.each(allSchemas)("$name has type 'object'", ({ schema }) => {
      expect(schema).toHaveProperty("type", "object");
    });
  });

  describe("additionalProperties stripping", () => {
    it("does not contain additionalProperties at any level", () => {
      const checkNoAdditionalProperties = (obj: unknown, path = ""): void => {
        if (obj === null || typeof obj !== "object") return;
        if (Array.isArray(obj)) {
          obj.forEach((item, i) => checkNoAdditionalProperties(item, `${path}[${i}]`));
          return;
        }
        const record = obj as Record<string, unknown>;
        // A record's value schema (an object) must survive, or the serializer drops its keys (#10617).
        expect(
          record.additionalProperties,
          `Found closed additionalProperties at ${path}`
        ).not.toBe(false);
        expect(record, `Found propertyNames at ${path}`).not.toHaveProperty("propertyNames");
        for (const [key, value] of Object.entries(record)) {
          checkNoAdditionalProperties(value, `${path}.${key}`);
        }
      };

      checkNoAdditionalProperties(userJsonSchema);
      checkNoAdditionalProperties(reservationJsonSchema);
      checkNoAdditionalProperties(sessionJsonSchema);
      checkNoAdditionalProperties(venueJsonSchema);
    });

    it("keeps Venue.settings open so the serializer echoes every stored rule (#10617)", () => {
      const { properties } = venueJsonSchema as unknown as {
        properties: Record<string, { anyOf?: unknown[] }>;
      };
      expect(properties.settings?.anyOf).toContainEqual(
        expect.objectContaining({ type: "object", additionalProperties: expect.any(Object) })
      );
    });

    it("keeps VenueGroup.settings open too (#10623)", () => {
      const { properties } = venueGroupJsonSchema as unknown as {
        properties: Record<string, { anyOf?: unknown[] }>;
      };
      expect(properties.settings?.anyOf).toContainEqual(
        expect.objectContaining({ type: "object", additionalProperties: expect.any(Object) })
      );
    });
  });

  describe("specific schema $id values", () => {
    it("maps schema names to expected $id values", () => {
      expect(userJsonSchema.$id).toBe("User");
      expect(userPreferencesJsonSchema.$id).toBe("UserPreferences");
      expect(tableJsonSchema.$id).toBe("Table");
      expect(reservationJsonSchema.$id).toBe("Reservation");
      expect(venueGroupJsonSchema.$id).toBe("VenueGroup");
      expect(venueJsonSchema.$id).toBe("Venue");
      expect(guestJsonSchema.$id).toBe("Guest");
      expect(guestSegmentJsonSchema.$id).toBe("GuestSegment");
      expect(floorPlanLayoutJsonSchema.$id).toBe("FloorPlanLayout");
      expect(floorPlanJsonSchema.$id).toBe("FloorPlan");
      expect(sessionJsonSchema.$id).toBe("Session");
      expect(sessionEventJsonSchema.$id).toBe("SessionEvent");
      expect(createSessionBodyJsonSchema.$id).toBe("CreateSessionBody");
      expect(paginationJsonSchema.$id).toBe("Pagination");
      expect(problemDetailsJsonSchema.$id).toBe("ProblemDetails");
      expect(tableShapeMetadataJsonSchema.$id).toBe("TableShapeMetadata");
    });
  });

  describe("schema properties", () => {
    it("User schema has expected properties", () => {
      const schema = userJsonSchema as Record<string, unknown>;
      const props = schema.properties as Record<string, unknown>;
      expect(props).toHaveProperty("id");
      expect(props).toHaveProperty("email");
      expect(props).toHaveProperty("name");
      expect(props).toHaveProperty("emailVerified");
      expect(props).toHaveProperty("preferences");
    });

    it("Reservation schema has expected properties", () => {
      const schema = reservationJsonSchema as Record<string, unknown>;
      const props = schema.properties as Record<string, unknown>;
      expect(props).toHaveProperty("id");
      expect(props).toHaveProperty("date");
      expect(props).toHaveProperty("startTime");
      expect(props).toHaveProperty("partySize");
      expect(props).toHaveProperty("status");
      expect(props).toHaveProperty("tableId");
    });

    it("Session schema has expected properties", () => {
      const schema = sessionJsonSchema as Record<string, unknown>;
      const props = schema.properties as Record<string, unknown>;
      expect(props).toHaveProperty("id");
      expect(props).toHaveProperty("status");
      expect(props).toHaveProperty("taskDescription");
      expect(props).toHaveProperty("model");
      expect(props).toHaveProperty("maxTurns");
      expect(props).toHaveProperty("errors");
    });

    it("CreateSessionBody schema has expected properties", () => {
      const schema = createSessionBodyJsonSchema as Record<string, unknown>;
      const props = schema.properties as Record<string, unknown>;
      expect(props).toHaveProperty("taskDescription");
      expect(props).toHaveProperty("model");
      expect(props).toHaveProperty("maxTurns");
      expect(props).toHaveProperty("maxBudgetUsd");
    });

    it("Pagination schema has all required fields", () => {
      const schema = paginationJsonSchema as Record<string, unknown>;
      const props = schema.properties as Record<string, unknown>;
      expect(props).toHaveProperty("page");
      expect(props).toHaveProperty("limit");
      expect(props).toHaveProperty("total");
      expect(props).toHaveProperty("totalPages");
      expect(props).toHaveProperty("hasNext");
      expect(props).toHaveProperty("hasPrev");
    });
  });
});

describe("Request JSON Schema derivation (toRequestJsonSchema)", () => {
  const querySchema = z.object({
    page: z.string().default("1"),
    limit: z.string().default("10"),
    venueId: z.string().optional(),
  });

  it("does not attach a $id (request schemas are used inline, not shared refs)", () => {
    expect(toRequestJsonSchema(querySchema)).not.toHaveProperty("$id");
  });

  it("strips the $schema dialect marker", () => {
    expect(toRequestJsonSchema(querySchema)).not.toHaveProperty("$schema");
  });

  it("strips additionalProperties so request payloads stay permissive", () => {
    expect(toRequestJsonSchema(querySchema)).not.toHaveProperty("additionalProperties");
  });

  it("preserves querystring string types and defaults for Fastify coercion", () => {
    const schema = toRequestJsonSchema(querySchema) as {
      type: string;
      properties: Record<string, { type: string; default?: string }>;
    };
    expect(schema.type).toBe("object");
    expect(schema.properties.page).toMatchObject({ type: "string", default: "1" });
    expect(schema.properties.limit).toMatchObject({ type: "string", default: "10" });
    expect(schema.properties.venueId).toMatchObject({ type: "string" });
  });

  it("derives coerced numeric query params as numbers (AJV coerces string input)", () => {
    const coerced = toRequestJsonSchema(z.object({ count: z.coerce.number() })) as {
      properties: Record<string, { type: string }>;
    };
    expect(coerced.properties.count).toMatchObject({ type: "number" });
  });

  it("keeps format but drops the extra pattern on z.email() (format-only, wire-compatible)", () => {
    const schema = toRequestJsonSchema(z.object({ email: z.email() })) as {
      properties: { email: Record<string, unknown> };
    };
    expect(schema.properties.email.format).toBe("email");
    expect(schema.properties.email).not.toHaveProperty("pattern");
  });

  it("keeps format but drops the extra pattern on z.iso.datetime()", () => {
    const schema = toRequestJsonSchema(
      z.object({ startTime: z.iso.datetime({ offset: true }) })
    ) as { properties: { startTime: Record<string, unknown> } };
    expect(schema.properties.startTime.format).toBe("date-time");
    expect(schema.properties.startTime).not.toHaveProperty("pattern");
  });

  it("leaves unbounded z.number().int() without the injected safe-integer maximum", () => {
    const schema = toRequestJsonSchema(z.object({ partySize: z.number().int().min(1) })) as {
      properties: { partySize: Record<string, unknown> };
    };
    expect(schema.properties.partySize.type).toBe("integer");
    expect(schema.properties.partySize.minimum).toBe(1);
    expect(schema.properties.partySize).not.toHaveProperty("maximum");
  });

  it("preserves explicit numeric bounds (not treated as injected sentinels)", () => {
    const schema = toRequestJsonSchema(
      z.object({ partySize: z.number().int().min(1).max(20) })
    ) as { properties: { partySize: Record<string, unknown> } };
    expect(schema.properties.partySize.maximum).toBe(20);
    expect(schema.properties.partySize.minimum).toBe(1);
  });
});

describe("guestId on the staff booking request bodies (booking-guest-reuse M1.1)", () => {
  const propertiesOf = (schema: Record<string, unknown>) =>
    schema.properties as Record<string, Record<string, unknown>>;
  const requiredOf = (schema: Record<string, unknown>) =>
    (schema.required as string[] | undefined) ?? [];

  it.each([
    { name: "walkInBodyJsonSchema", schema: walkInBodyJsonSchema },
    { name: "createReservationBodyJsonSchema", schema: createReservationBodyJsonSchema },
  ])("$name declares guestId as an optional plain string", ({ schema }) => {
    // Every sibling field carries a `.describe()`, so the derived property is
    // `{ type: "string", description }` plus `minLength: 1` (an empty id is
    // rejected) — no format or enum constraint.
    expect(propertiesOf(schema).guestId).toEqual({
      type: "string",
      minLength: 1,
      description: expect.any(String),
    });
    expect(requiredOf(schema)).not.toContain("guestId");
  });

  it("publicReservationBodyJsonSchema declares no guestId (SC12)", () => {
    expect(propertiesOf(publicReservationBodyJsonSchema)).not.toHaveProperty("guestId");
  });

  it("WalkInBodySchema accepts a string guestId and rejects a non-string one", () => {
    const valid = { partySize: 2, tableId: "table-1", venueId: "venue-1" };
    expect(WalkInBodySchema.safeParse({ ...valid, guestId: "gst_1" }).success).toBe(true);
    expect(WalkInBodySchema.safeParse({ ...valid, guestId: 7 }).success).toBe(false);
  });
});

describe("Reservation response schema carries the guest relation (booking-guest-reuse M1.1)", () => {
  it("reservationJsonSchema declares guest so route serializers keep it on the wire", () => {
    // fast-json-stringify drops every property the response schema does not
    // declare; without this entry `data.guest.visitCount` never reaches a client.
    const props = (reservationJsonSchema as Record<string, unknown>).properties as Record<
      string,
      unknown
    >;
    expect(props).toHaveProperty("guest");
    expect(JSON.stringify(props.guest)).toContain("visitCount");
    expect(
      ((reservationJsonSchema as Record<string, unknown>).required as string[]) ?? []
    ).not.toContain("guest");
  });
});

describe("toResponseJsonSchema (endpoint definitions → Fastify response schema)", () => {
  it("keeps a shared entity as a $ref inside an envelope", () => {
    expect(toResponseJsonSchema(z.object({ data: GuestSchema }))).toEqual({
      type: "object",
      properties: { data: { $ref: "Guest#" } },
    });
    expect(toResponseJsonSchema(z.object({ data: z.array(GuestSegmentSchema) }))).toEqual({
      type: "object",
      properties: { data: { type: "array", items: { $ref: "GuestSegment#" } } },
    });
  });

  it("derives the exact shape createListResponseSchema('Guest#') hand-writes today", () => {
    // packages/database/src/list-utils.ts createListResponseSchema — no `required`.
    expect(toResponseJsonSchema(paginatedResponseSchema(GuestSchema))).toEqual({
      type: "object",
      properties: {
        data: { type: "array", items: { $ref: "Guest#" } },
        pagination: {
          type: "object",
          properties: {
            page: { type: "number" },
            limit: { type: "number" },
            total: { type: "number" },
            totalPages: { type: "number" },
            hasNext: { type: "boolean" },
            hasPrev: { type: "boolean" },
          },
        },
      },
    });
  });

  it("spells a nullable field the OpenAPI 3.0 way and declares no required/additionalProperties", () => {
    const schema = toResponseJsonSchema(
      z.object({ email: z.string().nullable(), sent: z.boolean() })
    );
    expect(schema).toEqual({
      type: "object",
      properties: {
        email: { type: "string", nullable: true },
        sent: { type: "boolean" },
      },
    });
  });

  it("inlines a schema that is only a copy of a shared entity (documented failure mode)", () => {
    const schema = toResponseJsonSchema(
      z.object({ data: GuestSchema.extend({ extra: z.string() }) })
    );
    const data = (schema.properties as Record<string, Record<string, unknown>>).data!;
    expect(data).not.toHaveProperty("$ref");
    expect(data).toHaveProperty("type", "object");
  });

  it("keeps `required` on union branches so they stay distinguishable (#7722)", () => {
    const schema = toResponseJsonSchema(
      z.object({
        data: z.union([
          z.strictObject({ a: z.string(), n: z.object({ x: z.number() }) }),
          z.strictObject({ b: z.string() }),
        ]),
      })
    );
    const data = (schema.properties as Record<string, { anyOf: Record<string, unknown>[] }>).data!;
    expect(data.anyOf.map((branch) => branch.required)).toEqual([["a", "n"], ["b"]]);
    const nested = (data.anyOf[0]!.properties as Record<string, Record<string, unknown>>).n!;
    expect(nested).not.toHaveProperty("required");
  });

  it("maps exactly the entities whose $id the shared Fastify schemas assign", () => {
    expect([...SHARED_RESPONSE_REFS.values()].sort()).toEqual([
      "Guest#",
      "GuestSegment#",
      "Reservation#",
      "ReservationHold#",
    ]);
    expect(guestJsonSchema.$id).toBe("Guest");
    expect(guestSegmentJsonSchema.$id).toBe("GuestSegment");
    expect(reservationJsonSchema.$id).toBe("Reservation");
    // ReservationHold is registered by the holds plugin's hand-written schema
    // (services/reservations/src/routes/holds.ts); the reservations service
    // pins that its `$id` matches this ref.
    expect(SHARED_RESPONSE_REFS.get(ReservationHoldSchema)).toBe("ReservationHold#");
  });

  it("emits Reservation# and ReservationHold# refs the way hand-written routes spell them", () => {
    expect(
      toResponseJsonSchema(
        z.object({ data: ReservationSchema, manageToken: z.string().optional() })
      )
    ).toEqual({
      type: "object",
      properties: { data: { $ref: "Reservation#" }, manageToken: { type: "string" } },
    });
    expect(toResponseJsonSchema(z.object({ data: ReservationHoldSchema }))).toEqual({
      type: "object",
      properties: { data: { $ref: "ReservationHold#" } },
    });
    expect(toResponseJsonSchema(z.object({ data: z.array(ReservationSchema) }))).toEqual({
      type: "object",
      properties: { data: { type: "array", items: { $ref: "Reservation#" } } },
    });
  });

  it("writes an exclusive bound as the numeric form fast-json-stringify compiles", () => {
    // openapi-3.0 spells `.positive()` as `minimum: 0, exclusiveMinimum: true`, which
    // the serializer's draft-07 validator rejects ("exclusiveMinimum must be number"),
    // answering 500 at the first response.
    expect(toResponseJsonSchema(z.object({ width: z.number().positive() }))).toEqual({
      type: "object",
      properties: { width: { type: "number", exclusiveMinimum: 0 } },
    });
    expect(toResponseJsonSchema(z.object({ n: z.number().min(1).max(5) }))).toEqual({
      type: "object",
      properties: { n: { type: "number", minimum: 1, maximum: 5 } },
    });
    expect(toResponseJsonSchema(z.object({ n: z.number().lt(9) }))).toEqual({
      type: "object",
      properties: { n: { type: "number", exclusiveMaximum: 9 } },
    });
  });

  it("keeps a record's value schema so the serializer echoes its keys (#10512)", () => {
    const schema = toResponseJsonSchema(
      z.object({ settings: z.record(z.string(), z.unknown()).nullable() })
    );
    expect(JSON.stringify(schema)).toContain('"additionalProperties":{}');
    expect(
      toResponseJsonSchema(z.object({ closed: z.object({ a: z.string() }).strict() }))
    ).not.toHaveProperty("properties.closed.additionalProperties");
  });

  it("ReservationHoldSchema parses a hold as the holds routes return it", () => {
    const hold = {
      id: "h1",
      venueId: "v1",
      tableId: "t1",
      date: "2026-12-01",
      startTime: "2026-12-01T19:00:00.000Z",
      endTime: "2026-12-01T21:00:00.000Z",
      partySize: 4,
      sessionId: "s1",
      expiresAt: "2026-12-01T18:10:00.000Z",
      createdAt: "2026-12-01T18:00:00.000Z",
    };
    expect(ReservationHoldSchema.parse(hold)).toEqual(hold);
    expectTypeOf<z.infer<typeof ReservationHoldSchema>>().toEqualTypeOf<ReservationHold>();
  });
});

describe("toRequestJsonSchema nullable fields (#15769)", () => {
  // Under Fastify's `coerceTypes`, `anyOf: [T, {type: "null"}]` lets the first
  // branch turn `null` into `0` or `[""]` before the null branch is tried.
  it("spells a nullable number or array as one type list, keeping its constraints", () => {
    const schema = toRequestJsonSchema(
      z.object({
        cents: z.number().int().nullable(),
        percent: z.number().int().min(0).max(100).nullable(),
        tags: z.array(z.string()).nullable(),
      })
    );

    expect(schema.properties).toEqual({
      cents: { type: ["integer", "null"] },
      percent: { type: ["integer", "null"], minimum: 0, maximum: 100 },
      tags: { type: ["array", "null"], items: { type: "string" } },
    });
  });
});
