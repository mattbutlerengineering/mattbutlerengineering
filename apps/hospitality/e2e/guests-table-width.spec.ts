import { test, expect } from "./fixtures.js";

/**
 * The table can be wider than its card (from 768px, where it replaces the guest cards, to past
 * 1024px). Its wrapper must then scroll, never hide the last columns (#10973). The wheel is the
 * check because `overflow: hidden` ignores it while still allowing a scripted scrollLeft.
 */
const TABLE_WIDTHS = [768, 832, 864, 1024, 1280];

test.describe("Guests table width", () => {
  for (const width of TABLE_WIDTHS) {
    test(`last column is reachable at ${width}px`, async ({ mockedPage }) => {
      await mockedPage.setViewportSize({ width, height: 900 });
      await mockedPage.goto("guests");

      const table = mockedPage.getByRole("table");
      await expect(table).toBeVisible();
      const lastHeader = table.getByRole("columnheader").last();

      await table.getByRole("columnheader").first().hover();
      await mockedPage.mouse.wheel(2000, 0);

      // Polled: a wheel scroll lands after the call returns.
      await expect
        .poll(() =>
          lastHeader.evaluate((th) => {
            const wrapper = th.closest("table")?.parentElement as HTMLElement;
            return th.getBoundingClientRect().right - wrapper.getBoundingClientRect().right;
          })
        )
        .toBeLessThanOrEqual(1);
    });
  }
});
