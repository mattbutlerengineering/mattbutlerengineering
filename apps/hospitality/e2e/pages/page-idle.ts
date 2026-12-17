import type { Page } from "@playwright/test";

/** About half a second at 60 fps; frames stretch with the machine, a wall-clock sleep does not. */
const QUIET_FRAMES = 30;

/**
 * Resolves once the page has rendered `quietFrames` frames in a row with no DOM change and no
 * finite animation running.
 *
 * For negative assertions ("nothing took focus", "no second write"): absence has no element to
 * wait on, so wait for the page to finish reacting instead. Await the response or visible outcome
 * that starts the reaction first; an idle page that has not yet heard the answer is also quiet.
 * A timer longer than the quiet window is not covered: drive those with `page.clock`.
 */
export async function waitForPageIdle(page: Page, quietFrames = QUIET_FRAMES): Promise<void> {
  await page.evaluate(
    (needed) =>
      new Promise<void>((resolve) => {
        let quiet = 0;
        const observer = new MutationObserver(() => {
          quiet = 0;
        });
        observer.observe(document, {
          subtree: true,
          childList: true,
          attributes: true,
          characterData: true,
        });
        const frame = () => {
          const animating = document
            .getAnimations()
            .some(
              (animation) =>
                animation.playState === "running" &&
                animation.effect?.getComputedTiming().iterations !== Infinity
            );
          quiet = animating ? 0 : quiet + 1;
          if (quiet < needed) {
            requestAnimationFrame(frame);
            return;
          }
          observer.disconnect();
          resolve();
        };
        requestAnimationFrame(frame);
      }),
    quietFrames
  );
}
