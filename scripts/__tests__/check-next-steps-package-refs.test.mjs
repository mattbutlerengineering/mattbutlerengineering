import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { findDeletedPackageRefs } from "../check-next-steps-package-refs.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

describe("findDeletedPackageRefs (mbe-auditor docs-freshness)", () => {
  it("flags a packages/<name> reference whose package no longer exists", () => {
    const missing = findDeletedPackageRefs(
      "- [x] packages/ui (Button, Card components)\n- [x] packages/shared-layout (Header)\n"
    );
    expect(missing).toEqual(["ui", "shared-layout"]);
  });

  it("does not flag a packages/<name> reference that still exists", () => {
    const missing = findDeletedPackageRefs("- [x] packages/rialto (design system)\n");
    expect(missing).toEqual([]);
  });

  it("de-duplicates repeated references to the same missing package", () => {
    const missing = findDeletedPackageRefs(
      "packages/ui here, and packages/ui again\n- [x] packages/rialto\n"
    );
    expect(missing).toEqual(["ui"]);
  });

  it("docs/NEXT_STEPS.md currently references only live packages", () => {
    const content = readFileSync(join(ROOT, "docs/NEXT_STEPS.md"), "utf8");
    expect(findDeletedPackageRefs(content)).toEqual([]);
  });
});
