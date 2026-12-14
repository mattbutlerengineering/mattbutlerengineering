import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { BLOCKED_EXIT_CODES, scanMigrationSql } from "../check-migration-safety.mjs";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "check-migration-safety.mjs");

const CLEAN = `CREATE TABLE "t" ("id" TEXT NOT NULL);
CREATE INDEX "t_id_idx" ON "t"("id");
ALTER TABLE "other" ADD COLUMN "a" TEXT NOT NULL DEFAULT 'x';
ALTER TABLE "other" ADD COLUMN "b" TEXT;
CREATE INDEX CONCURRENTLY "o_idx" ON "other"("b");
ALTER TABLE "other" ADD CONSTRAINT "fk" FOREIGN KEY ("b") REFERENCES "t"("id") NOT VALID;
`;

const HAZARDS = {
  "create-index": 'CREATE INDEX "o_idx" ON "other"("b");',
  "add-column-not-null": 'ALTER TABLE "other" ADD COLUMN "c" TEXT NOT NULL;',
  "alter-column-type": 'ALTER TABLE "other" ALTER COLUMN "c" TYPE INTEGER;',
  "add-constraint": 'ALTER TABLE "other" ADD CONSTRAINT "ck" CHECK ("c" > 0);',
  rename: 'ALTER TABLE "other" RENAME COLUMN "c" TO "d";',
};

describe("scanMigrationSql", () => {
  it("passes a clean migration, including indexes on a table created in the same file", () => {
    expect(scanMigrationSql(CLEAN)).toEqual([]);
  });

  for (const [hazard, sql] of Object.entries(HAZARDS)) {
    it(`flags ${hazard} with its line`, () => {
      expect(scanMigrationSql(`-- header\n\n${sql}\n`)).toEqual([{ line: 3, hazard }]);
    });
  }

  it("accepts -- UNSAFE-OK: <reason> on the line above or the same line", () => {
    expect(scanMigrationSql(`-- UNSAFE-OK: table is empty\n${HAZARDS["create-index"]}\n`)).toEqual(
      []
    );
    expect(scanMigrationSql(`${HAZARDS.rename} -- UNSAFE-OK: no readers yet\n`)).toEqual([]);
  });

  it("fails an UNSAFE-OK marker with no reason", () => {
    expect(scanMigrationSql(`-- UNSAFE-OK:\n${HAZARDS.rename}\n`)).toEqual([
      { line: 1, hazard: "unsafe-ok-without-reason" },
      { line: 2, hazard: "rename" },
    ]);
  });

  it("ignores hazards that only appear in comments", () => {
    expect(scanMigrationSql(`-- CREATE INDEX "x" ON "o"("b");\n`)).toEqual([]);
  });
});

describe("check-migration-safety CLI", () => {
  const run = (args) => spawnSync("node", [SCRIPT, ...args], { encoding: "utf-8" });

  it("reports file, line and hazard for a fixture dir and exits 1", () => {
    const dir = mkdtempSync(join(tmpdir(), "migsafety-"));
    writeFileSync(join(dir, "clean.sql"), CLEAN);
    writeFileSync(join(dir, "bad.sql"), `\n${HAZARDS.rename}\n`);
    const result = run(["--dir", dir]);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(`${join(dir, "bad.sql")}:2 rename`);
    expect(result.stdout).not.toContain("clean.sql:");
  });

  it("exits 0 for a clean fixture dir", () => {
    const dir = mkdtempSync(join(tmpdir(), "migsafety-"));
    writeFileSync(join(dir, "clean.sql"), CLEAN);
    expect(run(["--dir", dir]).status).toBe(0);
  });

  it("is BLOCKED, not a pass, when the base does not resolve", () => {
    const result = run(["refs/does-not-exist"]);
    expect(result.status).toBe(BLOCKED_EXIT_CODES["base-unresolvable"]);
    expect(result.stdout).toContain("BLOCKED");
  });

  it("reports zero new migrations as a pass", () => {
    const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf-8" }).trim();
    const result = run([head]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("No new migration files");
  });
});
