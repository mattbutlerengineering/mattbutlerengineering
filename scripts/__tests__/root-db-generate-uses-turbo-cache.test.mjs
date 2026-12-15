import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const rootPackageJsonPath = join(import.meta.dirname, "..", "..", "package.json");

describe("root package.json db:generate", () => {
  it("runs through turbo so an unchanged schema.prisma hits the cache", () => {
    // Measured: `pnpm --filter './services/*' exec prisma generate` (the
    // direct form) takes ~3s every time `pnpm dev:local` starts, even when
    // prisma/schema.prisma hasn't changed, because it bypasses turbo.json's
    // db:generate task (inputs: prisma/schema.prisma, outputs: src/generated/**)
    // entirely. `turbo run db:generate` replays from cache instead: measured
    // 0.285s (FULL TURBO) on a second run with no schema change, ~10x faster.
    const pkg = JSON.parse(readFileSync(rootPackageJsonPath, "utf8"));
    const script = pkg.scripts["db:generate"];

    expect(script).toMatch(/\bturbo run db:generate\b/);
    expect(script).not.toMatch(/exec prisma generate/);
  });
});
