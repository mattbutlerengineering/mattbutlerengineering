import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createOffsetClock } from "./helpers/performance-clock.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SPEC_PATH = resolve(__dirname, "timeline-stale-focus.spec.ts");

describe("createOffsetClock (#12716)", () => {
  it("advances a clock by the requested positive delta", () => {
    let tick = 1_250;
    const shifted = createOffsetClock(() => tick, 11_000);

    expect(shifted()).toBe(12_250);
    tick = 1_300;
    expect(shifted()).toBe(12_300);
  });

  it("accumulates when chained across multiple advances", () => {
    const base = () => 500;
    const first = createOffsetClock(base, 5_000);
    const second = createOffsetClock(first, 6_000);

    expect(second()).toBe(11_500);
  });

  it("rejects negative or non-finite offsets", () => {
    expect(() => createOffsetClock(() => 0, -1)).toThrow(RangeError);
    expect(() => createOffsetClock(() => 0, Number.NaN)).toThrow(RangeError);
    expect(() => createOffsetClock(() => 0, Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});

describe("timeline-stale-focus.spec.ts deterministic sync (#12716)", () => {
  const source = readFileSync(SPEC_PATH, "utf8");

  it("contains no real-time setTimeout or waitForTimeout sleeps", () => {
    expect(source).not.toMatch(/\bsetTimeout\s*\(/);
    expect(source).not.toMatch(/\bwaitForTimeout\s*\(/);
  });

  it("uses advancePerformanceClock for the 11 s refetch landing check", () => {
    expect(source).toContain("advancePerformanceClock");
  });

  it("waits for explicit command palette search readiness before clicking its icon", () => {
    const helperMatch = source.match(/async function openPaletteAndClickItsIcon[\s\S]*?\n\}/);
    expect(helperMatch).not.toBeNull();
    const helperBody = helperMatch![0];
    expect(helperBody).toContain("await expect(search).toBeVisible()");
    expect(helperBody).toContain("await expect(search).toBeFocused()");
  });
});
