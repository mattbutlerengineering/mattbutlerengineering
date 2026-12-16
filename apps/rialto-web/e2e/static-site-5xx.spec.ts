import { test, expect } from "@playwright/test";
import { renderErrorPage } from "@mbe/edge-worker/error-page.js";

/**
 * The static-site 5xx class (#12469). The edge router answers with this HTML
 * when a site Worker fails; serving it from a route keeps production out of it.
 */
test("a failed static site says what happened, focuses the heading and offers next steps", async ({
  page,
}) => {
  await page.route("**/rialto/site-down", (route) =>
    route.fulfill({
      status: 503,
      contentType: "text/html; charset=UTF-8",
      body: renderErrorPage(503, "req-e2e", "fr-CA"),
    })
  );

  const response = await page.goto("site-down");

  expect(response?.status()).toBe(503);
  await expect(page.getByRole("main")).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 1, name: "La cuisine a échappé une assiette." })
  ).toBeFocused();
  await expect(page.getByRole("link", { name: "Réessayer" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Aller à la page d'accueil" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Vérifier l'état du système" })).toBeVisible();
});
