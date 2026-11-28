import { describe, expect, it } from "vitest";
import { TableShapeMetadataSchema } from "@mbe/types";
import { SEED_TABLE_SHAPES_A, SEED_TABLE_SHAPES_B } from "./seed-table-shapes.js";

describe("dev seed table shapes (#10275)", () => {
  const all = [...Object.entries(SEED_TABLE_SHAPES_A), ...Object.entries(SEED_TABLE_SHAPES_B)];

  it("covers the ten seeded tables", () => {
    expect(all).toHaveLength(10);
  });

  it.each(all)("%s parses with TableShapeMetadataSchema", (_name, shape) => {
    const parsed = TableShapeMetadataSchema.safeParse(shape);
    expect(parsed.success, JSON.stringify(shape)).toBe(true);
  });
});
