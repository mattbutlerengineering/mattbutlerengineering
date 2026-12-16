import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Drift guard for `floorPlanService.clone()` (CLAUDE.md-adjacent: there is no
 * schema/clone field-parity check elsewhere in this service). The clone's
 * table and section copies hand-list which fields to carry over, and that
 * list has gone stale twice already — `sectionId` (#12524) and `features`
 * (#12516) were both added to the `Table` model and silently left out of the
 * copy. Both were only caught by a human noticing lost data after the fact.
 * This test reads the Prisma schema and `clone()`'s own source and fails the
 * moment a new scalar field is added to `Table` or `FloorPlanSection` without
 * a matching key (any value expression counts) in the copy.
 */

const srcDir = dirname(fileURLToPath(import.meta.url));
const schemaPath = join(srcDir, "..", "..", "prisma", "schema.prisma");
const floorPlanPath = join(srcDir, "floor-plan.ts");

/** Fields a clone deliberately never carries over: identity and timestamps. */
const ALWAYS_EXCLUDED = new Set(["id", "createdAt", "updatedAt"]);

function closingBrace(source: string, open: number): number {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}" && --depth === 0) return i;
  }
  return source.length;
}

function matchingParen(source: string, open: number): number {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "(") depth++;
    else if (source[i] === ")" && --depth === 0) return i;
  }
  return source.length;
}

/** Model names declared anywhere in the schema, so a field typed as one is a relation. */
function modelNames(schema: string): Set<string> {
  return new Set([...schema.matchAll(/\bmodel\s+(\w+)\s*\{/g)].map((m) => m[1]!));
}

function modelBlock(schema: string, name: string): string {
  const marker = `model ${name} {`;
  const idx = schema.indexOf(marker);
  if (idx === -1) throw new Error(`model ${name} not found in schema.prisma`);
  const open = idx + marker.length - 1;
  return schema.slice(open + 1, closingBrace(schema, open));
}

/** Scalar (non-relation) field names a Prisma model declares, minus `exclude`. */
export function scalarFields(schema: string, model: string, exclude: Set<string>): string[] {
  const names = modelNames(schema);
  const fields: string[] = [];
  for (const raw of modelBlock(schema, model).split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("@@") || line.startsWith("//") || line.startsWith("///")) {
      continue;
    }
    const m = /^(\w+)\s+([A-Za-z0-9_]+)(?:\?|\[\])?/.exec(line);
    if (!m) continue;
    const [, fieldName, baseType] = m;
    if (names.has(baseType!) || exclude.has(fieldName!)) continue;
    fields.push(fieldName!);
  }
  return fields;
}

/** Keys written at the top level of an object literal (depth 1), skipping strings. */
export function topLevelKeys(obj: string): Set<string> {
  const keys = new Set<string>();
  let depth = 0;
  let prev = "";
  for (let i = 0; i < obj.length; i++) {
    const ch = obj[i] as string;
    if (ch === '"' || ch === "'" || ch === "`") {
      i++;
      while (i < obj.length && obj[i] !== ch) i += obj[i] === "\\" ? 2 : 1;
      prev = ch;
      continue;
    }
    if (depth === 1 && (prev === "{" || prev === ",")) {
      const keyMatch = /^\s*([a-zA-Z_]\w*)\s*:/.exec(obj.slice(i));
      if (keyMatch) keys.add(keyMatch[1]!);
    }
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
    if (!/\s/.test(ch)) prev = ch;
  }
  return keys;
}

/** Top-level keys of the object literal that follows `data:` inside a call's argument text. */
export function dataObjectKeys(callArgs: string): Set<string> {
  const m = /\bdata\s*:/.exec(callArgs);
  if (!m) return new Set();
  let i = m.index + m[0].length;
  while (i < callArgs.length && callArgs[i] !== "{") i++;
  if (i >= callArgs.length) return new Set();
  return topLevelKeys(callArgs.slice(i, closingBrace(callArgs, i) + 1));
}

/** Argument text (including the outer parens) of the first call matching `calleeRe` in `source`. */
export function callArgs(source: string, calleeRe: RegExp): string {
  const m = calleeRe.exec(source);
  if (!m) throw new Error(`call not found: ${calleeRe}`);
  const open = m.index + m[0].length - 1;
  return source.slice(open, matchingParen(source, open) + 1);
}

/** Body (including braces) of an `async <name>(` method in `source`. */
function methodBody(source: string, name: string): string {
  const marker = `async ${name}(`;
  const idx = source.indexOf(marker);
  if (idx === -1) throw new Error(`method ${name} not found`);
  let i = idx;
  let parenDepth = 0;
  while (i < source.length) {
    if (source[i] === "(") parenDepth++;
    else if (source[i] === ")" && --parenDepth === 0) {
      i++;
      break;
    }
    i++;
  }
  while (i < source.length && source[i] !== "{") i++;
  return source.slice(i, closingBrace(source, i) + 1);
}

describe("floorPlanService.clone field parity", () => {
  const schema = readFileSync(schemaPath, "utf8");
  const floorPlanSrc = readFileSync(floorPlanPath, "utf8");
  const cloneBody = methodBody(floorPlanSrc, "clone");

  it("copies every scalar Table field the schema defines", () => {
    const tableFields = scalarFields(schema, "Table", ALWAYS_EXCLUDED);
    const copied = dataObjectKeys(callArgs(cloneBody, /tx\.table\.createMany\(/));
    expect(tableFields.filter((f) => !copied.has(f))).toEqual([]);
  });

  it("copies every scalar FloorPlanSection field the schema defines", () => {
    const sectionFields = scalarFields(schema, "FloorPlanSection", ALWAYS_EXCLUDED);
    const copied = dataObjectKeys(callArgs(cloneBody, /tx\.floorPlanSection\.create\(/));
    expect(sectionFields.filter((f) => !copied.has(f))).toEqual([]);
  });
});

describe("dataObjectKeys", () => {
  it("reads keys from a data object reached through an arrow function's parenthesized return", () => {
    const args = `({
      data: source.tables.map((t, i) => ({
        name: copyNames[i]!,
        sectionId: t.sectionId ? (sectionIdMap.get(t.sectionId) ?? null) : null,
      })),
    })`;
    expect(dataObjectKeys(args)).toEqual(new Set(["name", "sectionId"]));
  });

  it("does not credit a key only mentioned inside a nested value expression", () => {
    const args = `({ data: { name: lookup.get(t.id)?.name ?? "x", other: 1 } })`;
    expect(dataObjectKeys(args)).toEqual(new Set(["name", "other"]));
  });

  it("is not thrown off by a colon inside a string value", () => {
    const args = `({ data: { label: "ratio: 2", kind: "x" } })`;
    expect(dataObjectKeys(args)).toEqual(new Set(["label", "kind"]));
  });
});

describe("scalarFields", () => {
  const fixtureSchema = `
    model Widget {
      id        String  @id @default(cuid())
      name      String
      ownerId   String  @map("owner_id")
      owner     Owner   @relation(fields: [ownerId], references: [id])
      tags      Owner[]
      createdAt DateTime @default(now())
    }
    model Owner {
      id String @id
    }
  `;

  it("excludes relation fields and the always-excluded identity/timestamp fields", () => {
    expect(scalarFields(fixtureSchema, "Widget", ALWAYS_EXCLUDED)).toEqual(["name", "ownerId"]);
  });
});
