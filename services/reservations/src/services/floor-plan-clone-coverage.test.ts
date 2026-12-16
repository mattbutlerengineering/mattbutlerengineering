import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Fitness guard for floor-plan clone field coverage (#12516, #12524).
 * `floorPlanService.clone()` hand-copies each `Table` column into its
 * `table.createMany` row, and twice in one day a newly added column
 * (`features`, then `sectionId`) was left out of that copy, silently
 * dropping data on every cloned plan. This re-derives the `Table` model's
 * own scalar columns from the Prisma schema and fails if clone()'s
 * createMany row is missing any of them. It does the same for
 * `FloorPlanSection`'s own `floorPlanSection.create` row (#12524 also
 * dropped sections themselves, before #12528 added that copy), so a future
 * column on either model gets the same guard this one already proved on.
 */

const serviceDir = dirname(fileURLToPath(import.meta.url));
const schemaPath = join(serviceDir, "..", "..", "prisma", "schema.prisma");
const floorPlanPath = join(serviceDir, "floor-plan.ts");

// Columns Prisma sets itself on create (`@id @default(...)`, `@default(now())`,
// `@updatedAt`) and that `clone()` therefore never names explicitly.
const MANAGED_COLUMNS = new Set(["id", "createdAt", "updatedAt"]);

function modelNames(schema: string): Set<string> {
  return new Set([...schema.matchAll(/^model\s+(\w+)\s*\{/gm)].map((m) => m[1]!));
}

/** Own scalar columns of `modelName`: excludes relation fields (owning or reverse). */
function scalarFieldsOf(schema: string, modelName: string, models: Set<string>): string[] {
  const start = schema.indexOf(`model ${modelName} {`);
  if (start === -1) throw new Error(`model ${modelName} not found in schema.prisma`);
  const bodyStart = schema.indexOf("{", start) + 1;
  const bodyEnd = schema.indexOf("\n}", bodyStart);
  const body = schema.slice(bodyStart, bodyEnd);
  const fields: string[] = [];
  for (const line of body.split("\n")) {
    const m = /^\s*(\w+)\s+(\??[\w[\]]+\??)(?:\s|$)/.exec(line);
    if (!m) continue;
    const [, name, rawType] = m;
    const baseType = rawType!.replace(/[?[\]]/g, "");
    if (models.has(baseType)) continue; // relation field (owning side or reverse side)
    fields.push(name!);
  }
  return fields;
}

/** Keys of the row literal `clone()` builds inside `tx.table.createMany({ data: ... })`. */
function cloneRowKeys(source: string): string[] {
  const match = /\(t,\s*i\)\s*=>\s*\(\{([\s\S]*?)\}\)\)/.exec(source);
  if (!match) {
    throw new Error("clone()'s table.createMany row literal not found — did its shape change?");
  }
  return [...match[1]!.matchAll(/^\s*(\w+)\s*:/gm)].map((m) => m[1]!);
}

/** Keys of the row literal `clone()` builds inside `tx.floorPlanSection.create({ data: ... })`. */
function cloneSectionRowKeys(source: string): string[] {
  const match = /floorPlanSection\.create\(\{\s*data:\s*\{([\s\S]*?)\},?\s*\}\s*\)/.exec(source);
  if (!match) {
    throw new Error(
      "clone()'s floorPlanSection.create row literal not found — did its shape change?"
    );
  }
  return [...match[1]!.matchAll(/^\s*(\w+)\s*:/gm)].map((m) => m[1]!);
}

describe("floor plan clone copies every Table column", () => {
  it("includes every non-managed scalar Table column in the createMany row", () => {
    const schema = readFileSync(schemaPath, "utf8");
    const models = modelNames(schema);
    const expected = scalarFieldsOf(schema, "Table", models).filter(
      (field) => !MANAGED_COLUMNS.has(field)
    );

    const source = readFileSync(floorPlanPath, "utf8");
    const actual = new Set(cloneRowKeys(source));

    const missing = expected.filter((field) => !actual.has(field));
    expect(missing).toEqual([]);
  });
});

describe("floor plan clone copies every FloorPlanSection column", () => {
  it("includes every non-managed scalar FloorPlanSection column in the create row", () => {
    const schema = readFileSync(schemaPath, "utf8");
    const models = modelNames(schema);
    const expected = scalarFieldsOf(schema, "FloorPlanSection", models).filter(
      (field) => !MANAGED_COLUMNS.has(field)
    );

    const source = readFileSync(floorPlanPath, "utf8");
    const actual = new Set(cloneSectionRowKeys(source));

    const missing = expected.filter((field) => !actual.has(field));
    expect(missing).toEqual([]);
  });
});
