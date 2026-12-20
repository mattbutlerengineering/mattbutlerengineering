import { describe, it, expect } from "vitest";
import {
  CreateTableCombinationRequestSchema,
  UpdateTableCombinationRequestSchema,
  TableCombinationSchema,
} from "./table-combination.js";

describe("TableCombination schemas (#10483)", () => {
  it("accepts a valid create payload with >= 2 distinct tables and valid seat bounds", () => {
    const parsed = CreateTableCombinationRequestSchema.safeParse({
      name: "Patio 8-top",
      tableIds: ["t1", "t2"],
      minSeats: 5,
      maxSeats: 8,
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects fewer than 2 distinct tables", () => {
    const single = CreateTableCombinationRequestSchema.safeParse({
      name: "Solo",
      tableIds: ["t1"],
      minSeats: 2,
      maxSeats: 4,
    });
    expect(single.success).toBe(false);

    const dup = CreateTableCombinationRequestSchema.safeParse({
      name: "Dup",
      tableIds: ["t1", "t1"],
      minSeats: 2,
      maxSeats: 6,
    });
    expect(dup.success).toBe(false);
  });

  it("rejects minSeats > maxSeats on create and update", () => {
    expect(
      CreateTableCombinationRequestSchema.safeParse({
        name: "Bad range",
        tableIds: ["t1", "t2"],
        minSeats: 8,
        maxSeats: 6,
      }).success
    ).toBe(false);

    expect(
      UpdateTableCombinationRequestSchema.safeParse({
        minSeats: 10,
        maxSeats: 8,
      }).success
    ).toBe(false);
  });

  it("validates a serialized TableCombination response", () => {
    const parsed = TableCombinationSchema.safeParse({
      id: "comb-1",
      venueId: "v1",
      name: "Main 10-top",
      tableIds: ["t1", "t2"],
      minSeats: 6,
      maxSeats: 10,
      isActive: true,
      createdAt: "2026-12-19T00:00:00.000Z",
      updatedAt: "2026-12-19T00:00:00.000Z",
    });
    expect(parsed.success).toBe(true);
  });
});
