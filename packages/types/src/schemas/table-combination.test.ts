import { describe, expect, it } from "vitest";
import {
  CreateTableCombinationSchema,
  TableCombinationMemberSchema,
  TableCombinationSchema,
  UpdateTableCombinationSchema,
  defaultCombinationMaxCovers,
} from "./table-combination.js";

// #12847 (part 1 of 4 for #10483): contracts for joinable table groups.

describe("CreateTableCombinationSchema", () => {
  const valid = { name: "Window pair", tableIds: ["t1", "t2"], minCovers: 3, maxCovers: 6 };

  it("accepts a combination of two distinct tables", () => {
    expect(CreateTableCombinationSchema.safeParse(valid).success).toBe(true);
  });

  it("allows maxCovers to be omitted (server defaults it to the sum of member capacities)", () => {
    const parsed = CreateTableCombinationSchema.safeParse({ ...valid, maxCovers: undefined });
    expect(parsed.success).toBe(true);
  });

  it("rejects fewer than two member tables", () => {
    expect(CreateTableCombinationSchema.safeParse({ ...valid, tableIds: ["t1"] }).success).toBe(
      false
    );
  });

  it("rejects duplicate member tables", () => {
    expect(
      CreateTableCombinationSchema.safeParse({ ...valid, tableIds: ["t1", "t1"] }).success
    ).toBe(false);
  });

  it("rejects minCovers below 1", () => {
    expect(CreateTableCombinationSchema.safeParse({ ...valid, minCovers: 0 }).success).toBe(false);
  });

  it("rejects maxCovers below minCovers", () => {
    expect(
      CreateTableCombinationSchema.safeParse({ ...valid, minCovers: 5, maxCovers: 4 }).success
    ).toBe(false);
  });

  it("rejects a blank name", () => {
    expect(CreateTableCombinationSchema.safeParse({ ...valid, name: "  " }).success).toBe(false);
  });
});

describe("UpdateTableCombinationSchema", () => {
  it("accepts a partial update", () => {
    expect(UpdateTableCombinationSchema.safeParse({ active: false }).success).toBe(true);
  });

  it("applies the same member rules when tableIds is present", () => {
    expect(UpdateTableCombinationSchema.safeParse({ tableIds: ["t1"] }).success).toBe(false);
    expect(UpdateTableCombinationSchema.safeParse({ tableIds: ["t1", "t1"] }).success).toBe(false);
  });

  it("rejects maxCovers below minCovers when both are given", () => {
    expect(UpdateTableCombinationSchema.safeParse({ minCovers: 6, maxCovers: 2 }).success).toBe(
      false
    );
  });
});

describe("TableCombinationSchema / TableCombinationMemberSchema", () => {
  it("parses a stored combination", () => {
    const parsed = TableCombinationSchema.safeParse({
      id: "c1",
      venueId: "v1",
      name: "Window pair",
      minCovers: 3,
      maxCovers: 6,
      active: true,
      createdAt: "2026-12-20T00:00:00.000Z",
      updatedAt: "2026-12-20T00:00:00.000Z",
    });
    expect(parsed.success).toBe(true);
  });

  it("parses a member row", () => {
    expect(
      TableCombinationMemberSchema.safeParse({ combinationId: "c1", tableId: "t1", venueId: "v1" })
        .success
    ).toBe(true);
  });
});

describe("defaultCombinationMaxCovers", () => {
  it("sums member capacities", () => {
    expect(defaultCombinationMaxCovers([2, 4, 4])).toBe(10);
  });
});
