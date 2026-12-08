import type { Page } from "@playwright/test";

/**
 * Pins the browser clock to `now` and re-dates the stored sign-in around it, from the next page
 * load. In CI the session is a real Auth0 token minted by `auth.setup.ts` on the real date, so a
 * clock set past its expiry signs the Manager out: weeks ahead always, and "today at 23:30" too
 * once a run crosses midnight (#11109). Same approach as `visual.spec.ts`.
 *
 * Limit: the stored sign-in is re-dated only by the init script, on the next page load. A caller that
 * moves the clock 24h or more past expiry on an already-loaded page can lose the session before
 * that script runs, so pin the clock before the first navigation (#11342).
 */
export async function pinClock(page: Page, now: Date): Promise<void> {
  await page.clock.setFixedTime(now);
  await page.addInitScript(
    (iat) => {
      const exp = iat + 3600;
      for (const key of Object.keys(localStorage)) {
        if (!key.startsWith("oidc.user:")) continue;
        const user = JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, unknown>;
        const profile = { ...(user.profile as object), iat, exp };
        localStorage.setItem(key, JSON.stringify({ ...user, expires_at: exp, profile }));
      }
    },
    Math.floor(now.getTime() / 1000)
  );
}
