import { describe, expect, it } from "vitest";
import { UpdateTablePositionsBodySchema } from "./reservation-requests.js";

// UpdateTablePositionsBodySchema validated positions[].shapeMetadata only as
// "a JSON object" (JsonObjectSchema), so /tables/positions could persist
// shapes the floor-plan canvas cannot render (sibling of AssignTableBodySchema).
describe("UpdateTablePositionsBodySchema", () => {
  const valid = { x: 10, y: 20, width: 80, height: 60, shape: "rectangle" };

  it("accepts full, valid shapeMetadata", () => {
    const body = { floorPlanId: "fp-1", positions: [{ tableId: "t-1", shapeMetadata: valid }] };
    expect(UpdateTablePositionsBodySchema.safeParse(body).success).toBe(true);
  });

  it("rejects shapeMetadata missing required fields", () => {
    const body = { floorPlanId: "fp-1", positions: [{ tableId: "t-1", shapeMetadata: { x: 10 } }] };
    expect(UpdateTablePositionsBodySchema.safeParse(body).success).toBe(false);
  });

  it("rejects an invalid shape enum value", () => {
    const body = {
      floorPlanId: "fp-1",
      positions: [{ tableId: "t-1", shapeMetadata: { ...valid, shape: "triangle" } }],
    };
    expect(UpdateTablePositionsBodySchema.safeParse(body).success).toBe(false);
  });
});
