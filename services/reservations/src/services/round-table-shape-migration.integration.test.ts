import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { TableShapeMetadataSchema } from "@mbe/types";

/**
 * Data-migration proof for #10275: stored `"round"` + `radius` table shapes become `"circle"` with
 * `width = height = 2 * radius`, x/y untouched, under FORCE row-level security on `tables`.
 *
 * Every migration before the conversion is applied to a throwaway database created beside
 * `DATABASE_URL`'s (never to its own), rows are seeded as the old seeder wrote them, then the
 * conversion (and everything after it) runs. Two venues prove the migration reaches rows in every
 * venue, not only one; a NULL-venue row documents what RLS makes unreachable. Re-running the SQL
 * proves idempotency.
 *
 * Skips when `DATABASE_URL` is unset; CI's `build` job (RLS integration step) runs it (owner role has CREATEDB).
 */
const DATABASE_URL = process.env.DATABASE_URL;
const MIGRATIONS = join(import.meta.dirname, "../../prisma/migrations");
const HOOK_TIMEOUT_MS = 120_000;
const CONVERT_MIGRATION = "20261128200000_convert_round_table_shapes_to_circle";

const folders = readdirSync(MIGRATIONS, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

const sqlOf = (folder: string): string =>
  readFileSync(join(MIGRATIONS, folder, "migration.sql"), "utf8");

describe.skipIf(!DATABASE_URL)("convert_round_table_shapes_to_circle (scratch database)", () => {
  const scratchName = `mig_scratch_${randomUUID().replaceAll("-", "")}`;
  let admin: pg.Client;
  let scratch: pg.Client;

  const venueA = "v-round-a";
  const venueB = "v-round-b";

  const insertTable = async (id: string, venueId: string | null, shape: unknown) => {
    // FORCE RLS applies to the owner: act as the venue the row is written for.
    await scratch.query(`SELECT set_config('app.venue_id', $1, false)`, [venueId ?? "none"]);
    await scratch.query(
      `INSERT INTO tables (id, name, capacity, venue_id, shape_metadata, updated_at)
         VALUES ($1, $1, 2, $2, $3::jsonb, now())`,
      [id, venueId, JSON.stringify(shape)]
    );
  };

  const shapeOf = async (venueId: string, id: string): Promise<unknown> => {
    await scratch.query(`SELECT set_config('app.venue_id', $1, false)`, [venueId]);
    const { rows } = await scratch.query(`SELECT shape_metadata FROM tables WHERE id = $1`, [id]);
    return rows[0]?.shape_metadata;
  };

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: DATABASE_URL! });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${scratchName}"`);

    const url = new URL(DATABASE_URL!);
    url.pathname = `/${scratchName}`;
    scratch = new pg.Client({ connectionString: url.toString() });
    await scratch.connect();

    expect(folders).toContain(CONVERT_MIGRATION);
    for (const folder of folders.filter((f) => f < CONVERT_MIGRATION)) {
      await scratch.query(sqlOf(folder));
    }

    for (const venueId of [venueA, venueB]) {
      await scratch.query(`SELECT set_config('app.venue_id', $1, false)`, [venueId]);
      await scratch.query(
        `INSERT INTO venues (id, name, slug, iana_timezone, updated_at)
           VALUES ($1, $1, $1, 'UTC', now())`,
        [venueId]
      );
    }
    // The old demo-venue seeder's shape, in two venues.
    await insertTable("t-a1", venueA, { shape: "round", radius: 30, x: 80, y: 80 });
    await insertTable("t-b1", venueB, {
      shape: "round",
      radius: 12.5,
      x: 10,
      y: 20,
      color: "#fff",
    });
    // Rows the conversion must leave alone.
    await insertTable("t-a-rect", venueA, {
      shape: "rectangle",
      width: 80,
      height: 50,
      x: 5,
      y: 6,
    });
    await insertTable("t-a-noradius", venueA, { shape: "round", x: 1, y: 2 });
    await insertTable("t-a-null", venueA, null);
    // A session venue that matches no row: the migration must set its own per-venue context,
    // or FORCE RLS lets the UPDATE match zero rows and the assertions below fail.
    await scratch.query(`SELECT set_config('app.venue_id', 'none', false)`);

    for (const folder of folders.filter((f) => f >= CONVERT_MIGRATION)) {
      await scratch.query(sqlOf(folder));
    }
  }, HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await scratch?.end();
    await admin?.query(`DROP DATABASE IF EXISTS "${scratchName}" WITH (FORCE)`);
    await admin?.end();
  }, HOOK_TIMEOUT_MS);

  it("confirms tables is FORCE row-level security, so a silent 0-row update would be possible", async () => {
    const { rows } = await scratch.query(
      `SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'public.tables'::regclass`
    );
    expect(rows).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);
  });

  it("converts round + radius to circle with width = height = 2 * radius, x/y unchanged", async () => {
    expect(await shapeOf(venueA, "t-a1")).toEqual({
      shape: "circle",
      width: 60,
      height: 60,
      x: 80,
      y: 80,
    });
  });

  it("reaches rows in every venue and keeps unrelated keys", async () => {
    expect(await shapeOf(venueB, "t-b1")).toEqual({
      shape: "circle",
      width: 25,
      height: 25,
      x: 10,
      y: 20,
      color: "#fff",
    });
  });

  it("produces shapes the read schema accepts", async () => {
    expect(TableShapeMetadataSchema.safeParse(await shapeOf(venueA, "t-a1")).success).toBe(true);
    expect(TableShapeMetadataSchema.safeParse(await shapeOf(venueB, "t-b1")).success).toBe(true);
  });

  it("leaves other shapes, radius-less round rows and null shapes untouched", async () => {
    expect(await shapeOf(venueA, "t-a-rect")).toEqual({
      shape: "rectangle",
      width: 80,
      height: 50,
      x: 5,
      y: 6,
    });
    expect(await shapeOf(venueA, "t-a-noradius")).toEqual({ shape: "round", x: 1, y: 2 });
    expect(await shapeOf(venueA, "t-a-null")).toBeNull();
  });

  it("is idempotent: running the migration again changes nothing", async () => {
    const before = [await shapeOf(venueA, "t-a1"), await shapeOf(venueB, "t-b1")];
    await scratch.query(sqlOf(CONVERT_MIGRATION));
    expect([await shapeOf(venueA, "t-a1"), await shapeOf(venueB, "t-b1")]).toEqual(before);
  });

  it("does not leave app.venue_id set for the rest of the session", async () => {
    await scratch.query("BEGIN");
    await scratch.query(sqlOf(CONVERT_MIGRATION));
    const { rows } = await scratch.query(`SELECT current_setting('app.venue_id', true) AS v`);
    await scratch.query("COMMIT");
    expect(rows[0].v === null || rows[0].v === "").toBe(true);
  });
});
