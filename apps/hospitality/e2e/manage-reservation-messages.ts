import type { Locator, Page } from "@playwright/test";

/**
 * The guest-cancelled message on the manage-reservation page: the persistent
 * `<Text variant="caption">` caption, rendered as a `<p>`. Do not pass a name to
 * `getByRole("paragraph", { name })`: that role takes no name from its
 * content, so the locator never matches; filter by `hasText` instead (#12757, #12758). ManageReservationPage.tsx also
 * echoes the same text once in the page's role="status" live region for screen readers (#12710), so a
 * bare `getByText` for this string strict-mode-collides once both are
 * mounted. Matching only paragraphs excludes that live region, a `<div>`.
 */
export function cancelledMessage(page: Page): Locator {
  return page.getByRole("paragraph").filter({ hasText: "This reservation has been cancelled." });
}
