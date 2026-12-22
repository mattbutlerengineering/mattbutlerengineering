import { expect, test } from "@playwright/test";
import { prepareVisualScroll } from "./helpers/visual-scroll.js";

test("different document, content and sidebar offsets produce the same capture", async ({
  page,
}) => {
  await page.setContent(`
    <style>
      body { height: 200vh; margin: 0 }
      nav, main, section { height: 100px; overflow: auto }
      div { height: 200px }
      a { display: block; height: 20px }
    </style>
    <nav data-sidebar-scroll="rail"><div></div><a aria-current="page">Calendar</a><div></div></nav>
    <main id="main-content"><section><div></div></section><div></div></main>
  `);
  const capture = async (offset: number) => {
    await page.evaluate((top) => {
      window.scrollTo(0, top);
      document.querySelector("nav")!.scrollTop = top;
      document.querySelector("main")!.scrollTop = top;
      document.querySelector("section")!.scrollTop = 42;
    }, offset);
    await prepareVisualScroll(page);
    expect(
      await page.evaluate(() => [
        window.scrollY,
        document.querySelector("nav")!.scrollTop,
        document.querySelector("main")!.scrollTop,
        document.querySelector("section")!.scrollTop,
      ])
    ).toEqual([0, 120, 0, 42]);
    return page.screenshot();
  };
  const first = await capture(0);
  const second = await capture(160);
  expect(second.equals(first)).toBe(true);

  // The main menu opens at the top, even on a lower route.
  await page.getByRole("navigation").evaluate((nav) => {
    nav.setAttribute("data-sidebar-scroll", "menu");
    nav.scrollTop = 160;
  });
  await prepareVisualScroll(page);
  expect(await page.getByRole("navigation").evaluate((nav) => nav.scrollTop)).toBe(0);
});
