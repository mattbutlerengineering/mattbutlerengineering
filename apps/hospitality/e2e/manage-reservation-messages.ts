import type { Locator, Page } from "@playwright/test";

/**
 * The guest-cancelled message on the manage-reservation page: the persistent
 * `<Text variant="caption">` caption (rendered as a `<p>`, so accessible role
 * "paragraph"). ManageReservationPage.tsx also echoes the same text once in
 * the page's role="status" live region for screen readers (#12710), so a
 * bare `getByText` for this string strict-mode-collides once both are
 * mounted. Scoping to role "paragraph" excludes that live region.
 */
export function cancelledMessage(page: Page): Locator {
  return page.getByRole("paragraph", { name: "This reservation has been cancelled." });
}
