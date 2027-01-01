/**
 * dependency-cruiser's cache is keyed on the cruised source files only, so a
 * result computed while workspace `dist/` folders were missing (every
 * `@mattbutlerengineering/rialto` import "unresolvable") was replayed after
 * the build: 640 false `not-to-unresolvable` errors until the cache folder was
 * deleted by hand. The cache folder name now carries a fingerprint of what
 * resolution depends on outside the cruised set.
 */

import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

import { resolutionFingerprint } from "../lib/depcruise-cache-key.cjs";

// Loaded by computed path: a static import would leave the @mbe/scripts package (turbo boundaries).
// @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
const depCruiserConfig = createRequire(import.meta.url)(
  join(import.meta.dirname, "..", "..", ".dependency-cruiser.cjs")
);

function fakeRepo() {
  const root = mkdtempSync(join(tmpdir(), "depcruise-key-"));
  writeFileSync(join(root, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
  mkdirSync(join(root, "packages", "rialto"), { recursive: true });
  mkdirSync(join(root, "packages", "types"), { recursive: true });
  return root;
}

describe("resolutionFingerprint", () => {
  it("is stable when nothing changed", () => {
    const root = fakeRepo();
    expect(resolutionFingerprint(root)).toBe(resolutionFingerprint(root));
  });

  it("changes when a workspace package gains its dist/", () => {
    const root = fakeRepo();
    const before = resolutionFingerprint(root);
    mkdirSync(join(root, "packages", "rialto", "dist"));
    expect(resolutionFingerprint(root)).not.toBe(before);
  });

  it("changes when the lockfile changes", () => {
    const root = fakeRepo();
    const before = resolutionFingerprint(root);
    writeFileSync(join(root, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n# bumped\n");
    expect(resolutionFingerprint(root)).not.toBe(before);
  });

  it("tolerates a repo with no lockfile", () => {
    const root = mkdtempSync(join(tmpdir(), "depcruise-key-"));
    expect(resolutionFingerprint(root)).toMatch(/^[0-9a-f]{12}$/);
  });
});

describe(".dependency-cruiser.cjs cache folder", () => {
  it("is namespaced by the resolution fingerprint", () => {
    expect(depCruiserConfig.options.cache.folder).toBe(
      `node_modules/.cache/dependency-cruiser/${resolutionFingerprint(join(import.meta.dirname, "..", ".."))}`
    );
  });
});
