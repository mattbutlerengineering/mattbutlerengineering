import { describe, expect, it } from "vitest";
import { toResponseJsonSchema } from "../schemas/json-schema.js";
import { availabilityEndpoints, AVAILABILITY_PREFIX } from "./availability.js";

const statuses = (def: { responses: object }) => Object.keys(def.responses).map(Number);

const successBody = (def: { responses: Record<number, unknown> }) =>
  (def.responses[200] as { body: Parameters<typeof toResponseJsonSchema>[0] }).body;

describe("availabilityEndpoints", () => {
  it("declares every status the availability routes answer today", () => {
    expect(statuses(availabilityEndpoints.slots)).toEqual([200, 400, 403, 404]);
    expect(statuses(availabilityEndpoints.dates)).toEqual([200, 400, 403, 404]);
  });

  it("keeps the mounted paths", () => {
    expect(AVAILABILITY_PREFIX).toBe("/api/v1/availability");
    expect(availabilityEndpoints.slots.path).toBe("/api/v1/availability/:venueId");
    expect(availabilityEndpoints.dates.path).toBe("/api/v1/availability/:venueId/dates");
  });

  it("slots query: date and partySize required, duration optional, string-typed", () => {
    const { query } = availabilityEndpoints.slots;
    expect(query.safeParse({ date: "2026-12-01", partySize: "2" }).success).toBe(true);
    expect(query.safeParse({ date: "2026-12-01", partySize: "2", duration: "90" }).success).toBe(
      true
    );
    expect(query.safeParse({ date: "2026-12-01" }).success).toBe(false);
    expect(query.safeParse({ date: "12/01/2026", partySize: "2" }).success).toBe(false);
  });

  it("dates query: startDate, endDate and partySize required", () => {
    const { query } = availabilityEndpoints.dates;
    expect(
      query.safeParse({ startDate: "2026-12-01", endDate: "2026-12-07", partySize: "2" }).success
    ).toBe(true);
    expect(query.safeParse({ startDate: "2026-12-01", endDate: "2026-12-07" }).success).toBe(false);
  });

  it("slots 200 wire body: exact keys (partySizes is the optional additive one), no service member", () => {
    const schema = toResponseJsonSchema(successBody(availabilityEndpoints.slots)) as {
      properties: { data: { items: { properties: Record<string, unknown> } } };
    };
    const item = schema.properties.data.items;
    expect(Object.keys(item.properties).sort()).toEqual([
      "available",
      "combination",
      "partySizes",
      "tables",
      "time",
    ]);
  });

  it("dates 200 wire body: exact keys", () => {
    const schema = toResponseJsonSchema(successBody(availabilityEndpoints.dates)) as {
      properties: { data: { items: { properties: Record<string, unknown> } } };
    };
    expect(Object.keys(schema.properties.data.items.properties).sort()).toEqual([
      "closure",
      "date",
      "hasAvailability",
      "slotCount",
    ]);
  });
});
