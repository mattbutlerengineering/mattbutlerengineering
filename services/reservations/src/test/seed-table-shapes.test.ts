import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TableShapeMetadataSchema } from "@mbe/types";
import { SEED_TABLE_SHAPES_A, SEED_TABLE_SHAPES_B } from "./seed-table-shapes.js";

const PRISMA_DIR = join(import.meta.dirname, "../../prisma");

describe("prisma/seed.ts table shapes (#10275)", () => {
  it("has no inline `shapeMetadata: {`; shapes come from the schema-checked constants", () => {
    const seed = readFileSync(join(PRISMA_DIR, "seed.ts"), "utf8");
    expect(seed).not.toMatch(/shapeMetadata:\s*\{/);
  });
});

describe("convert_round_table_shapes_to_circle migration SQL (#10275)", () => {
  const sql = readFileSync(
    join(
      PRISMA_DIR,
      "migrations/20261128200000_convert_round_table_shapes_to_circle/migration.sql"
    ),
    "utf8"
  );

  it("reaches FORCE-RLS rows through the cross-venue venue list and a per-venue app.venue_id", () => {
    expect(sql).toContain("app_cross_venue_venues(NULL)");
    expect(sql).toMatch(/set_config\('app\.venue_id',\s*v_venue_id,\s*true\)/);
    expect(sql).toMatch(/"venue_id"\s*=\s*v_venue_id/);
  });

  it("only matches round rows with a numeric radius, which keeps it idempotent", () => {
    expect(sql).toContain(`"shape_metadata"->>'shape' = 'round'`);
    expect(sql).toContain(`jsonb_typeof("shape_metadata"->'radius') = 'number'`);
  });

  it("passes the destructive-migration scan with no approval marker needed", () => {
    expect(sql).not.toMatch(/\bDROP\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
  });
});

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
