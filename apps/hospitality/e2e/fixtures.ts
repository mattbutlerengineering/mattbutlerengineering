import { test as base } from "@playwright/test";
import type { Page } from "@playwright/test";
import { mockApi } from "./api-mocks.js";

export const test = base.extend<{ authPage: Page; mockedPage: Page; directEntryPage: Page }>({
  authPage: async ({ page }, use) => {
    // storageState (from auth.setup.ts) already provides the OIDC session.
    // Navigate so the React OIDC provider picks up the stored session.
    await page.goto("");
    await use(page);
  },
  mockedPage: async ({ page }, use) => {
    // Route API calls to fixtures first so no real network calls happen.
    await mockApi(page);
    // storageState provides auth — navigate to trigger OIDC session pickup.
    await page.goto("");
    await use(page);
    // Route handlers still in flight as the test ends can throw
    // `"Test ended."` and fail the test (run 29116315283, when the SSE
    // handler called page.evaluate). Drain routes with Playwright's
    // documented remedy before teardown.
    await page.unrouteAll({ behavior: "ignoreErrors" });
  },
  // #12714: mocks the API but does not load the dashboard first. For specs whose every test
  // navigates to its own route; storageState still supplies the OIDC session on that load.
  directEntryPage: async ({ page }, use) => {
    await mockApi(page);
    await use(page);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  },
});

export { expect } from "@playwright/test";
