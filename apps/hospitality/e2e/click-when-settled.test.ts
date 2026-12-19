import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  clickWhenSettled,
  rectsMatch,
  waitForSettledFrames,
  type Rect,
  type SettledLocatorLike,
} from "./helpers/click-when-settled.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const HELPER_PATH = resolve(__dirname, "helpers/click-when-settled.ts");

describe("rectsMatch (#12751)", () => {
  const base: Rect = { x: 100, y: 240, width: 120, height: 40 };

  it("matches identical rects and sub-pixel jitter within 0.5 px", () => {
    expect(rectsMatch(base, { ...base })).toBe(true);
    expect(rectsMatch(base, { x: 100.4, y: 239.6, width: 120.2, height: 39.8 })).toBe(true);
  });

  it("rejects moving rects beyond 0.5 px", () => {
    expect(rectsMatch(base, { ...base, y: 241 })).toBe(false);
    expect(rectsMatch(base, { ...base, x: 99 })).toBe(false);
    expect(rectsMatch(base, { ...base, width: 121 })).toBe(false);
    expect(rectsMatch(base, { ...base, height: 41 })).toBe(false);
  });

  it("rejects null or zero-sized rects", () => {
    expect(rectsMatch(null, base)).toBe(false);
    expect(rectsMatch(base, null)).toBe(false);
    expect(
      rectsMatch({ x: 0, y: 0, width: 0, height: 40 }, { x: 0, y: 0, width: 0, height: 40 })
    ).toBe(false);
  });
});

describe("waitForSettledFrames (#12751)", () => {
  it("waits while coordinates animate and resolves once consecutive frames match", async () => {
    const samples: Rect[] = [
      { x: 10, y: 300, width: 120, height: 40 },
      { x: 10, y: 260, width: 120, height: 40 },
      { x: 10, y: 240, width: 120, height: 40 },
      { x: 10, y: 240, width: 120, height: 40 },
      { x: 10, y: 240, width: 120, height: 40 },
    ];
    let index = 0;
    let clock = 0;

    const result = await waitForSettledFrames({
      readRect: () => samples[Math.min(index++, samples.length - 1)]!,
      scheduleFrame: (cb) => {
        clock += 16;
        queueMicrotask(cb);
      },
      now: () => clock,
      stableFrames: 2,
      timeoutMs: 1_000,
    });

    expect(result).toEqual({ settled: true, frames: 5 });
  });

  it("resets stability count if the element moves again before reaching stableFrames", async () => {
    const samples: Rect[] = [
      { x: 10, y: 200, width: 100, height: 40 },
      { x: 10, y: 200, width: 100, height: 40 }, // 1 consecutive match
      { x: 10, y: 180, width: 100, height: 40 }, // moved again -> reset
      { x: 10, y: 180, width: 100, height: 40 }, // 1 consecutive match
      { x: 10, y: 180, width: 100, height: 40 }, // 2 consecutive matches -> settled
    ];
    let index = 0;
    let clock = 0;

    const result = await waitForSettledFrames({
      readRect: () => samples[Math.min(index++, samples.length - 1)]!,
      scheduleFrame: (cb) => {
        clock += 16;
        queueMicrotask(cb);
      },
      now: () => clock,
      stableFrames: 2,
      timeoutMs: 1_000,
    });

    expect(result).toEqual({ settled: true, frames: 5 });
  });

  it("resolves with settled: false when timeout expires without hanging", async () => {
    let y = 0;
    let clock = 0;

    const result = await waitForSettledFrames({
      readRect: () => {
        y += 10;
        return { x: 10, y, width: 100, height: 40 };
      },
      scheduleFrame: (cb) => {
        clock += 100;
        queueMicrotask(cb);
      },
      now: () => clock,
      stableFrames: 2,
      timeoutMs: 300,
    });

    expect(result.settled).toBe(false);
    expect(result.frames).toBeGreaterThanOrEqual(3);
  });
});

describe("clickWhenSettled (#12751)", () => {
  it("waits for visibility and settled frames, then runs native locator.click", async () => {
    const calls: string[] = [];
    const locator: SettledLocatorLike = {
      waitFor: vi.fn(async (opts) => {
        calls.push(`waitFor:${opts?.state}`);
      }),
      evaluate: vi.fn(async () => {
        calls.push("evaluate");
      }),
      click: vi.fn(async (opts) => {
        calls.push(`click:${JSON.stringify(opts ?? {})}`);
      }),
    };

    await clickWhenSettled(locator, { timeout: 5_000 });

    expect(calls).toEqual(["waitFor:visible", "evaluate", 'click:{"timeout":5000}']);
    expect(locator.click).toHaveBeenCalledWith({ timeout: 5_000 });
  });

  it("never bypasses Playwright actionability via force: true or synthetic DOM click", () => {
    const source = readFileSync(HELPER_PATH, "utf8");
    expect(source).not.toMatch(/force:\s*true/);
    expect(source).not.toMatch(/element\.click\s*\(/);
  });
});
