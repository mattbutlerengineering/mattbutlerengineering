import { test, expect } from "./fixtures.js";

/**
 * ADR-107: list pages create a record from the header into a dialog.
 * Covered at desktop and 375px, the widths the issue names.
 */
for (const viewport of [
  { name: "desktop", width: 1280, height: 720 },
  { name: "phone", width: 375, height: 812 },
  { name: "narrow phone", width: 320, height: 720 },
] as const) {
  test.describe(`Create-entry dialogs at ${viewport.name} (${viewport.width}px)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("Waitlist keeps the add form off the page until Add to waitlist opens the dialog", async ({
      mockedPage,
    }) => {
      await mockedPage.goto("waitlist");
      await expect(
        mockedPage.getByRole("heading", { name: "Waitlist", exact: true })
      ).toBeVisible();
      await expect(mockedPage.getByLabel(/guest name/i)).toHaveCount(0);

      await mockedPage
        .getByRole("button", { name: "Add to waitlist", exact: true })
        .first()
        .click();
      const dialog = mockedPage.getByRole("dialog", { name: "Add to waitlist" });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByLabel(/guest name/i)).toBeVisible();
      await expect(dialog.getByLabel(/guest phone/i)).toBeVisible();

      const main = mockedPage.getByRole("main");
      const { scrollWidth, clientWidth } = await main.evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      }));
      expect(scrollWidth).toBeLessThanOrEqual(clientWidth);

      await mockedPage.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    });

    test("Reservations opens New reservation from the header into the dialog", async ({
      mockedPage,
    }) => {
      await mockedPage.goto("reservations");
      await mockedPage.getByRole("button", { name: "New reservation", exact: true }).click();
      const dialog = mockedPage.getByRole("dialog", { name: "New Reservation", exact: true });
      await expect(dialog).toBeVisible();
      await mockedPage.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    });
  });
}
