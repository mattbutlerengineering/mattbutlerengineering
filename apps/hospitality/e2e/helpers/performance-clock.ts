import type { Page } from "@playwright/test";

/**
 * Returns a monotonic clock function offset forward by `deltaMs` from `baseNow`.
 * Validates finite non-negative offsets so a typo cannot move `performance.now()` backwards.
 */
export function createOffsetClock(baseNow: () => number, deltaMs: number): () => number {
  if (!Number.isFinite(deltaMs) || deltaMs < 0) {
    throw new RangeError(`Expected a finite non-negative deltaMs, got ${deltaMs}`);
  }
  return () => baseNow() + deltaMs;
}

/**
 * Advances `window.performance.now()` in the page by `offsetMs` without installing fake timers
 * or sleeping in real time. Leaves `requestAnimationFrame` and CSS/Framer Motion animations
 * running at normal speed while allowing TTL guards (such as `useFocusAfter`'s 10 s limit) to
 * cross their threshold deterministically (#12716).
 */
export async function advancePerformanceClock(page: Page, offsetMs: number): Promise<void> {
  if (!Number.isFinite(offsetMs) || offsetMs < 0) {
    throw new RangeError(`Expected a finite non-negative offsetMs, got ${offsetMs}`);
  }
  await page.evaluate((delta) => {
    const perf = window.performance;
    const baseNow = perf.now.bind(perf);
    Object.defineProperty(perf, "now", {
      configurable: true,
      writable: true,
      value: () => baseNow() + delta,
    });
  }, offsetMs);
}
