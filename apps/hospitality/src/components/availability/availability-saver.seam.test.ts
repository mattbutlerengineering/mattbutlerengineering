import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..", "..");
// The hook is defined in `useAvailability.ts` and wrapped by the saver; no one else may call it.
const ALLOWED = new Set([
  "components/availability/availability-saver.ts",
  "hooks/useAvailability.ts",
]);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

describe("availability saver seam", () => {
  it("lets only availability-saver.ts use useSaveAvailabilityConfig", () => {
    const offenders = sourceFiles(SRC)
      .filter((file) => /\buseSaveAvailabilityConfig\b/.test(readFileSync(file, "utf8")))
      .map((file) => relative(SRC, file).split("\\").join("/"))
      .filter((file) => !ALLOWED.has(file));
    expect(offenders).toEqual([]);
  });
});
