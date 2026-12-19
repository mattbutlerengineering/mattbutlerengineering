import type { Page } from "@playwright/test";

/**
 * Enables `prefers-reduced-motion: reduce` on `page` before navigation so dialog and drawer
 * transitions settle immediately instead of incurring Playwright's ~930 ms click-stability
 * backoff on suites that do not test animation, resize, or overlay motion races (#12749, #12750).
 */
export async function enableReducedMotion(page: Pick<Page, "emulateMedia">): Promise<void> {
  await page.emulateMedia({ reducedMotion: "reduce" });
}
