import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures.js";

// #15321: a file the entry script statically imports can 404 during a deploy. The bundle
// then never runs, so only a script in index.html can recover the page.

const BOOKING_PATH = "book/e2e-test-bistro";
// The same React runtime under `vite preview` and under `vite dev`.
const ENTRY_IMPORT = /\/assets\/react-vendor-[^/]*\.js|\/\.vite\/deps\/react\.js/;

/** Keeps the entry import missing for the first `documents` page loads. */
async function failEntryImport(page: Page, documents: number): Promise<{ documentLoads: number }> {
  const seen = { documentLoads: 0 };
  page.on("request", (request) => {
    if (request.resourceType() === "document") seen.documentLoads += 1;
  });
  // Both the modulepreload link and the import ask for the file, so count loads, not requests.
  await page.route(ENTRY_IMPORT, (route) => {
    if (seen.documentLoads > documents) return route.fallback();
    return route.fulfill({ status: 404, contentType: "text/plain", body: "Not found" });
  });
  return seen;
}

test.describe("Recovering from a missing entry import (#15321)", () => {
  test("reloads once and renders the page", async ({ directEntryPage }) => {
    const seen = await failEntryImport(directEntryPage, 1);

    await directEntryPage.goto(BOOKING_PATH);

    await expect(directEntryPage.getByRole("heading", { name: "E2E Test Bistro" })).toBeVisible();
    expect(seen.documentLoads).toBe(2);
  });

  test("does not loop when the file stays missing", async ({ directEntryPage }) => {
    const seen = await failEntryImport(directEntryPage, Number.POSITIVE_INFINITY);

    await directEntryPage.goto(BOOKING_PATH);
    await expect.poll(() => seen.documentLoads).toBe(2);
    // A third load would start here if the guard failed.
    const thirdLoad = directEntryPage.waitForRequest(
      (request) => request.resourceType() === "document",
      { timeout: 5_000 }
    );
    await expect(thirdLoad).rejects.toThrow(/Timeout/);
  });
});
