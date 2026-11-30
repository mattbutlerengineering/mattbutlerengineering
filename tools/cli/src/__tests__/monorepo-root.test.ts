/**
 * Tests for findMonorepoRoot's directory-walk logic (#10188 lens: dev quality).
 * Previously only exercised indirectly via existsSync mocks that return true
 * unconditionally, which short-circuit the walk on its first iteration and
 * never cover the climb, the depth cutoff, or the not-found fallback.
 */
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { findMonorepoRoot } from "../monorepo-root.js";

describe("findMonorepoRoot", () => {
  let tmpDir: string;

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("returns startDir when it already holds pnpm-workspace.yaml", () => {
    tmpDir = mkdtempSync(join(tmpdir(), "monorepo-root-test-"));
    writeFileSync(join(tmpDir, "pnpm-workspace.yaml"), "");

    expect(findMonorepoRoot(tmpDir)).toBe(tmpDir);
  });

  it("walks up parent directories to find pnpm-workspace.yaml", () => {
    tmpDir = mkdtempSync(join(tmpdir(), "monorepo-root-test-"));
    writeFileSync(join(tmpDir, "pnpm-workspace.yaml"), "");
    const nested = join(tmpDir, "apps", "hospitality", "src");
    mkdirSync(nested, { recursive: true });

    expect(findMonorepoRoot(nested)).toBe(tmpDir);
  });

  it("falls back to startDir when no pnpm-workspace.yaml is found", () => {
    tmpDir = mkdtempSync(join(tmpdir(), "monorepo-root-test-"));
    const nested = join(tmpDir, "a", "b");
    mkdirSync(nested, { recursive: true });

    expect(findMonorepoRoot(nested)).toBe(nested);
  });
});
