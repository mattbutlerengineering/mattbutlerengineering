import type { Locator } from "@playwright/test";

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export const DEFAULT_STABLE_FRAMES = 2;
export const DEFAULT_SETTLE_TIMEOUT_MS = 2_000;
const POSITION_EPSILON = 0.5;

export function rectsMatch(a: Rect | null, b: Rect | null): boolean {
  if (!a || !b) return false;
  if (a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) return false;
  return (
    Math.abs(a.x - b.x) <= POSITION_EPSILON &&
    Math.abs(a.y - b.y) <= POSITION_EPSILON &&
    Math.abs(a.width - b.width) <= POSITION_EPSILON &&
    Math.abs(a.height - b.height) <= POSITION_EPSILON
  );
}

export interface SettleDriver {
  readonly readRect: () => Rect | null;
  readonly scheduleFrame: (cb: () => void) => void;
  readonly now: () => number;
  readonly stableFrames?: number;
  readonly timeoutMs?: number;
}

export function waitForSettledFrames({
  readRect,
  scheduleFrame,
  now,
  stableFrames = DEFAULT_STABLE_FRAMES,
  timeoutMs = DEFAULT_SETTLE_TIMEOUT_MS,
}: SettleDriver): Promise<{ settled: boolean; frames: number }> {
  const deadline = now() + timeoutMs;
  return new Promise((resolve) => {
    let previous: Rect | null = null;
    let consecutive = 0;
    let frames = 0;
    const step = () => {
      frames += 1;
      const current = readRect();
      if (rectsMatch(previous, current)) {
        consecutive += 1;
        if (consecutive >= stableFrames) {
          resolve({ settled: true, frames });
          return;
        }
      } else {
        consecutive = 0;
      }
      previous = current;
      if (now() >= deadline) {
        resolve({ settled: false, frames });
        return;
      }
      scheduleFrame(step);
    };
    scheduleFrame(step);
  });
}

export interface SettleEvaluateArg {
  readonly needed: number;
  readonly budgetMs: number;
  readonly epsilon: number;
}

export interface SettledLocatorLike {
  waitFor(options?: {
    state?: "attached" | "detached" | "visible" | "hidden";
    timeout?: number;
  }): Promise<void>;
  evaluate(
    pageFunction: (element: HTMLElement | SVGElement, arg: SettleEvaluateArg) => Promise<void>,
    arg: SettleEvaluateArg
  ): Promise<void>;
  click(options?: Parameters<Locator["click"]>[0]): Promise<void>;
}

/**
 * Waits for consecutive animation frames with an unchanged bounding box before invoking
 * Playwright's native `.click()`, avoiding Playwright's exponential stability-retry backoff
 * (~930 ms per click) on full-motion overlays while keeping full motion and every native
 * Playwright actionability check intact (#12751).
 */
export async function clickWhenSettled(
  locator: SettledLocatorLike,
  clickOptions?: Parameters<Locator["click"]>[0],
  settleOptions?: { readonly stableFrames?: number; readonly timeoutMs?: number }
): Promise<void> {
  const stableFrames = settleOptions?.stableFrames ?? DEFAULT_STABLE_FRAMES;
  const timeoutMs = settleOptions?.timeoutMs ?? DEFAULT_SETTLE_TIMEOUT_MS;

  await locator.waitFor({ state: "visible" });
  await locator.evaluate(
    (element, { needed, budgetMs, epsilon }) =>
      new Promise<void>((resolve) => {
        const deadline = performance.now() + budgetMs;
        let previous: { x: number; y: number; width: number; height: number } | null = null;
        let consecutive = 0;
        const step = () => {
          if (!element.isConnected) {
            resolve();
            return;
          }
          const rect = element.getBoundingClientRect();
          const current = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
          const valid = current.width > 0 && current.height > 0;
          const same =
            valid &&
            previous !== null &&
            Math.abs(previous.x - current.x) <= epsilon &&
            Math.abs(previous.y - current.y) <= epsilon &&
            Math.abs(previous.width - current.width) <= epsilon &&
            Math.abs(previous.height - current.height) <= epsilon;
          if (same) {
            consecutive += 1;
            if (consecutive >= needed) {
              resolve();
              return;
            }
          } else {
            consecutive = 0;
          }
          previous = valid ? current : null;
          if (performance.now() >= deadline) {
            resolve();
            return;
          }
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    { needed: stableFrames, budgetMs: timeoutMs, epsilon: POSITION_EPSILON }
  );
  await locator.click(clickOptions);
}
