import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * `json-schema.ts` derives a JSON Schema wrapper constant per Zod request/
 * response schema, for Fastify route registration. Several routes moved to
 * the `defineEndpoint` contract system (#10959), which validates against the
 * Zod schema directly and never imports the derived wrapper; nothing else
 * wires the old wrapper in either, so it is dead: generated, exported,
 * imported by no one (found and removed in the same PR as this test, 17
 * instances). `knip` misses this class: `schemas/index.ts` re-exports this
 * file with `export *`, and knip treats a workspace entry's wildcard
 * re-export as the package's public API rather than tracing each name to a
 * real importer.
 */

const SOURCE_FILE = "packages/types/src/schemas/json-schema.ts";
const THIS_FILE = "scripts/__tests__/json-schema-dead-exports.test.mjs";
const WRAPPER_EXPORT_RE = /^export const (\w+) = to(?:Request|Response)JsonSchema\(/gm;

function wrapperExportNames() {
  const source = readFileSync(resolve(SOURCE_FILE), "utf-8");
  return [...source.matchAll(WRAPPER_EXPORT_RE)].map((m) => m[1]);
}

/** Tracked files (any type) whose text contains `name` as a whole word. */
function filesReferencing(name) {
  try {
    const out = execFileSync("git", ["grep", "-l", "-w", "--", name], { encoding: "utf-8" });
    return out.trim().split("\n").filter(Boolean);
  } catch (err) {
    // `git grep` exits 1 when nothing matches — that IS the "unused" signal.
    if (err.status === 1) return [];
    throw err;
  }
}

describe("json-schema.ts has no dead *JsonSchema wrapper exports", () => {
  const names = wrapperExportNames();

  it("finds wrapper exports to check, so a parser change cannot empty this test", () => {
    expect(names.length).toBeGreaterThan(30);
  });

  it.each(names)("%s is imported somewhere outside its own definition", (name) => {
    const referencingFiles = filesReferencing(name).filter(
      (f) => f !== SOURCE_FILE && f !== THIS_FILE
    );
    expect(referencingFiles, `${name} has zero importers — dead export`).not.toEqual([]);
  });
});
