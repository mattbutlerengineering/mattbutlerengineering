import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

// The real-Postgres proof of RLS needs a database (see rls-owner-enforcement.integration.test.ts).
// This keeps the shape of the new `deposit_isolation` policy from regressing without one (#10479):
// each id a deposit carries must be constrained on its own, and a deposit must carry one.
const MIGRATION = readFileSync(
  join(__dirname, "../../prisma/migrations/20261219000000_add_deposit_hold_id/migration.sql"),
  "utf8"
)
  .split("\n")
  .filter((line) => !line.trim().startsWith("--"))
  .join("\n");

const policySql = MIGRATION.slice(MIGRATION.indexOf("CREATE POLICY deposit_isolation"));
const using = policySql.slice(policySql.indexOf("USING"), policySql.indexOf("WITH CHECK"));
const withCheck = policySql.slice(policySql.indexOf("WITH CHECK"), policySql.indexOf(");") + 2);

const squash = (sql: string) => sql.replace(/\s+/g, " ");

describe("deposit_isolation policy (hold deposits)", () => {
  it.each([
    ["USING", using],
    ["WITH CHECK", withCheck],
  ])(
    "%s constrains the reservation and the hold independently, and needs one of them",
    (_, sql) => {
      const flat = squash(sql);
      // A reservation, when named, must be in the caller's venue.
      expect(flat).toMatch(
        /deposits\.reservation_id IS NULL OR EXISTS \( SELECT 1 FROM "reservations" r/
      );
      // A hold, when named, must be in the caller's venue.
      expect(flat).toMatch(
        /deposits\.hold_id IS NULL OR EXISTS \( SELECT 1 FROM "reservation_holds" h/
      );
      // And a deposit with neither id belongs to no venue: never visible.
      expect(flat).toContain("deposits.reservation_id IS NOT NULL OR deposits.hold_id IS NOT NULL");
    }
  );

  it("does not let one venue's id vouch for another venue's other id (no bare OR of the two)", () => {
    for (const sql of [using, withCheck]) {
      expect(squash(sql)).not.toMatch(/\) OR EXISTS \( SELECT 1 FROM "reservation_holds"/);
    }
  });
});
