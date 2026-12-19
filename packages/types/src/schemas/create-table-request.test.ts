import { describe, expect, expectTypeOf, it } from "vitest";
import type { z } from "zod";
import { CreateTableBodySchema } from "./reservation-requests.js";
import type { CreateTableRequest } from "../reservation.js";

// #7321 (sibling of #7319/#7320, create path): tableService.create consumes
// every CreateTableRequest field, and useAddTable sends floorPlanId +
// shapeMetadata TODAY — they passed validation only because
// toRequestJsonSchema strips additionalProperties, so tightening request
// validation would have broken table creation from the floor-plan editor.

describe("CreateTableBodySchema (#7321)", () => {
  const FULL_PAYLOAD: Required<{ [K in keyof CreateTableRequest]: CreateTableRequest[K] }> = {
    name: "Patio 1",
    tableNumber: "12",
    capacity: 6,
    minCovers: 2,
    maxCovers: 6,
    location: "Patio",
    priority: 3,
    venueId: "venue-1",
    floorPlanId: "fp-1",
    shapeMetadata: { x: 10, y: 20, width: 80, height: 60, shape: "circle" },
    features: ["booth"],
    upgradeFeeCents: 2500,
    minimumSpendCents: 15000,
  };

  it("declares every field tableService.create consumes — nothing is silently stripped", () => {
    const parsed = CreateTableBodySchema.parse(FULL_PAYLOAD);
    expect(parsed).toEqual(FULL_PAYLOAD);
  });

  it("keeps the minimal payload working (service supplies the defaults)", () => {
    const parsed = CreateTableBodySchema.parse({ name: "T1", capacity: 2 });
    expect(parsed).toEqual({ name: "T1", capacity: 2 });
  });

  it("accepts nullable pricing clears (upgradeFeeCents, minimumSpendCents)", () => {
    const parsed = CreateTableBodySchema.parse({
      name: "T1",
      capacity: 2,
      upgradeFeeCents: null,
      minimumSpendCents: null,
    });
    expect(parsed.upgradeFeeCents).toBeNull();
    expect(parsed.minimumSpendCents).toBeNull();
  });

  it("still rejects invalid values on the newly declared fields", () => {
    const base = { name: "T1", capacity: 2 };
    expect(CreateTableBodySchema.safeParse({ ...base, minCovers: 0 }).success).toBe(false);
    expect(CreateTableBodySchema.safeParse({ ...base, maxCovers: 0 }).success).toBe(false);
    expect(CreateTableBodySchema.safeParse({ ...base, priority: -1 }).success).toBe(false);
    expect(CreateTableBodySchema.safeParse({ ...base, tableNumber: 12 }).success).toBe(false);
    expect(CreateTableBodySchema.safeParse({ ...base, upgradeFeeCents: -1 }).success).toBe(false);
    expect(CreateTableBodySchema.safeParse({ ...base, upgradeFeeCents: 12.5 }).success).toBe(false);
    expect(
      CreateTableBodySchema.safeParse({ ...base, upgradeFeeCents: 2_147_483_647 }).success
    ).toBe(true);
    expect(
      CreateTableBodySchema.safeParse({ ...base, upgradeFeeCents: 2_147_483_648 }).success
    ).toBe(false);
    expect(CreateTableBodySchema.safeParse({ ...base, minimumSpendCents: -100 }).success).toBe(
      false
    );
    expect(CreateTableBodySchema.safeParse({ ...base, minimumSpendCents: 99.9 }).success).toBe(
      false
    );
    expect(
      CreateTableBodySchema.safeParse({ ...base, minimumSpendCents: 2_147_483_648 }).success
    ).toBe(false);
    expect(
      CreateTableBodySchema.safeParse({ ...base, shapeMetadata: { shape: "hexagon" } }).success
    ).toBe(false);
  });

  it("stays assignable to CreateTableRequest, so schema/type drift is a compile error", () => {
    expectTypeOf<z.infer<typeof CreateTableBodySchema>>().toExtend<CreateTableRequest>();
    expectTypeOf<keyof CreateTableRequest>().toExtend<
      keyof z.infer<typeof CreateTableBodySchema>
    >();
  });
});
