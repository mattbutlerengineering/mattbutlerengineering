/**
 * Regression test for the gap `occupied-tables.ts` and `closure-outcome-link.ts`
 * sat in before this check existed: a shared reservations services/*.ts
 * helper with no sibling .test.ts looks identical to a covered one until a
 * wrong result reaches a venue. See
 * scripts/check-reservations-service-helper-test-coverage.mjs.
 */

import { describe, it, expect } from "vitest";

import {
  BASELINE,
  buildCandidates,
  countImporters,
  findUntestedSharedHelpers,
  formatFinding,
  hasRuntimeExport,
} from "../check-reservations-service-helper-test-coverage.mjs";
import { root } from "../dep-graph-discovery.mjs";

describe("hasRuntimeExport", () => {
  it("is true for an exported function", () => {
    expect(hasRuntimeExport("export function foo() {}\n")).toBe(true);
  });

  it("is true for an exported async function", () => {
    expect(hasRuntimeExport("export async function foo() {}\n")).toBe(true);
  });

  it("is true for an exported arrow function", () => {
    expect(hasRuntimeExport("export const foo = (x) => x;\n")).toBe(true);
  });

  it("is false for a type-only file", () => {
    expect(hasRuntimeExport("export type Foo = { id: string };\nexport interface Bar {}\n")).toBe(
      false
    );
  });
});

describe("countImporters", () => {
  it("counts files that import the module by relative path", () => {
    expect(
      countImporters("occupied-tables", [
        'import { occupiedTableIdsOf } from "./occupied-tables.js";',
        'import { other } from "./other.js";',
        'import { occupiedTableIdsOf } from "../occupied-tables.js";',
      ])
    ).toBe(2);
  });

  it("returns 0 when nothing imports it", () => {
    expect(countImporters("occupied-tables", ['import { other } from "./other.js";'])).toBe(0);
  });
});

describe("findUntestedSharedHelpers", () => {
  it("flags a shared, untested, runtime-exporting file", () => {
    expect(
      findUntestedSharedHelpers(
        [{ file: "foo.ts", hasTest: false, hasRuntimeExport: true, importerCount: 2 }],
        []
      )
    ).toEqual(["foo.ts"]);
  });

  it("ignores a file that already has a test", () => {
    expect(
      findUntestedSharedHelpers(
        [{ file: "foo.ts", hasTest: true, hasRuntimeExport: true, importerCount: 5 }],
        []
      )
    ).toEqual([]);
  });

  it("ignores a type-only file with no runtime export", () => {
    expect(
      findUntestedSharedHelpers(
        [{ file: "foo.ts", hasTest: false, hasRuntimeExport: false, importerCount: 5 }],
        []
      )
    ).toEqual([]);
  });

  it("ignores a file imported by fewer than 2 other files", () => {
    expect(
      findUntestedSharedHelpers(
        [{ file: "foo.ts", hasTest: false, hasRuntimeExport: true, importerCount: 1 }],
        []
      )
    ).toEqual([]);
  });

  it("does not flag a baselined file", () => {
    expect(
      findUntestedSharedHelpers(
        [{ file: "foo.ts", hasTest: false, hasRuntimeExport: true, importerCount: 2 }],
        ["foo.ts"]
      )
    ).toEqual([]);
  });
});

describe("formatFinding", () => {
  it("names the file and its missing sibling test", () => {
    const message = formatFinding("occupied-tables.ts");
    expect(message).toContain("occupied-tables.ts");
    expect(message).toContain("occupied-tables.test.ts");
  });
});

describe("this repository", () => {
  it("has no shared reservations service helper beyond the baseline that lacks a test", () => {
    expect(findUntestedSharedHelpers(buildCandidates(root), BASELINE)).toEqual([]);
  });
});
