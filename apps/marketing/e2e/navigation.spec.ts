import { test, expect, type Page } from "@playwright/test";

test.describe("Homepage", () => {
  test("hero section renders with CTAs", async ({ page }) => {
    await page.goto("/");

    await expect(page.getByText("This site ships itself.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Read the code" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Live metrics" })).toBeVisible();
  });

  test("retired /weekly page redirects to the homepage", async ({ page }) => {
    await page.goto("/weekly");

    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("link", { name: "Read the code" })).toBeVisible();
  });

  test("Recently shipped link opens a story and back to the index", async ({ page }) => {
    await page.goto("/");

    const shipped = page.getByRole("heading", { name: "Recently shipped" }).locator("..");
    await shipped.getByRole("link").first().click();

    await expect(page).toHaveURL(/\/shipped\/[^/]+$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    await page
      .getByRole("link", { name: /shipped/i })
      .first()
      .click();
    await expect(page).toHaveURL("/shipped");
  });

  test("skip-to-main link is present", async ({ page }) => {
    await page.goto("/");

    await expect(page.getByRole("link", { name: "Skip to main content" })).toBeAttached();
  });

  test("first Tab on a fresh load focuses the skip link, and footer links come after the header", async ({
    page,
  }) => {
    await page.goto("/");
    // The loaded page, not the skeleton: focusing <main> after the fallback
    // clears would make this first Tab a link inside main.
    await expect(page.locator("#main-content:not(:has([data-route-fallback]))")).toBeVisible();

    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Skip to main content" })).toBeFocused();

    const seen: string[] = [];
    for (let stop = 0; stop < 40; stop += 1) {
      await page.keyboard.press("Tab");
      const region = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body || el === document.documentElement) return "body";
        // The footer has its own <nav>, so the footer check has to win.
        if (el.closest("footer")) return "footer";
        if (el.closest("nav")) return "nav";
        if (el.closest("main")) return "main";
        return "other";
      });
      seen.push(region);
      if (region === "footer") break;
    }

    const headerAt = seen.indexOf("nav");
    const footerAt = seen.indexOf("footer");
    expect(headerAt).toBeGreaterThanOrEqual(0);
    expect(footerAt).toBeGreaterThan(headerAt);
  });

  test("skip link moves focus to main content", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#main-content:not(:has([data-route-fallback]))")).toBeVisible();

    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(page.locator("#main-content")).toBeFocused();
  });

  test("client-side navigation moves focus to main content", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("link", { name: "Live metrics" })).toBeVisible();

    await page.getByRole("link", { name: "Live metrics" }).click();
    await expect(page).toHaveURL("/metrics");
    await expect(page.locator("#main-content")).toBeFocused();
  });
});

/** `global.css` sets `scroll-behavior: smooth`, which would animate a bare scrollTo. */
async function scrollTo(page: Page, top: number): Promise<number> {
  return page.evaluate((y) => {
    window.scrollTo({ top: y, left: 0, behavior: "instant" });
    return window.scrollY;
  }, top);
}

/**
 * Resolves once the document height has held for ~30 consecutive frames. Lazy
 * sections settle a few hundred ms after the heading paints; scrolling before
 * then lets the next header click (Playwright re-scrolls an unstable target)
 * drag the page back to the top (#15221).
 */
async function layoutSettled(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        let last = -1;
        let stable = 0;
        const tick = () => {
          const h = document.documentElement.scrollHeight;
          const busy = document.querySelector("[data-route-fallback]") !== null;
          stable = h === last && !busy ? stable + 1 : 0;
          last = h;
          if (stable >= 30) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      })
  );
}

async function nextFrames(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      })
  );
}

/** "Latest release" repeats one card's href, so links that are not unique are skipped. */
async function uniqueStoryHrefInView(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const link = [...document.querySelectorAll("main a[href^='/shipped/']")].find((anchor) => {
      const box = anchor.getBoundingClientRect();
      const matches = document.querySelectorAll(`main a[href="${anchor.getAttribute("href")}"]`);
      return matches.length === 1 && box.top >= 80 && box.bottom <= window.innerHeight;
    });
    return link?.getAttribute("href") ?? null;
  });
}

test.describe("scroll position on navigation", () => {
  test("skip link still anchors to #main-content after the page is scrolled", async ({ page }) => {
    await page.goto("/shipped");
    await expect(page.locator("#main-content:not(:has([data-route-fallback]))")).toBeVisible();
    const offset = await scrollTo(page, 900);
    expect(offset).toBeGreaterThan(700);

    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");

    await expect(page).toHaveURL(/\/shipped#main-content$/);
    await expect(page.locator("#main-content")).toBeFocused();
    // Native hash alignment puts <main> at the viewport top. A route-change
    // scrollTo(0) would leave it below the sticky nav instead.
    await expect
      .poll(() => page.locator("#main-content").evaluate((el) => el.getBoundingClientRect().top))
      .toBeLessThan(24);
  });

  for (const reducedMotion of ["no-preference", "reduce"] as const) {
    test(`a hash entry does not stick Back on the offset from before the skip link (${reducedMotion})`, async ({
      page,
    }) => {
      // Native #main-content pushes a history entry whose state has no router
      // key, so React calls it "default" — the same key as the first entry.
      // Sequence: scroll deep, skip link, Back, scroll somewhere else, open a
      // story, Back. The second Back must be the later offset.
      await page.setViewportSize({ width: 1920, height: 1080 });
      await page.emulateMedia({ reducedMotion });
      await page.goto("/shipped");
      await expect(page.getByRole("heading", { name: "Shipped by the factory" })).toBeVisible();

      const firstOffset = await scrollTo(page, 6000);
      expect(firstOffset).toBeGreaterThan(5000);

      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/\/shipped#main-content$/);
      await expect(page.locator("#main-content")).toBeFocused();

      await page.goBack();
      await expect(page).toHaveURL(/\/shipped$/);
      // The hook re-applies its restore on the next frame, which would undo a
      // scroll made before then.
      await nextFrames(page);

      // Focusing the skip link can move the window before the fragment entry is
      // pushed. The offset that matters is the one chosen after returning.
      const laterOffset = await scrollTo(page, 3400);
      expect(laterOffset).toBeGreaterThan(2500);
      expect(laterOffset).not.toBe(firstOffset);

      const href = await uniqueStoryHrefInView(page);
      expect(href).toMatch(/^\/shipped\/[^/]+$/);

      await page.locator(`main a[href="${href}"]`).click();
      await expect(page).toHaveURL(new RegExp(`${href}$`));
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

      await page.goBack();
      await expect(page).toHaveURL(/\/shipped$/);
      expect(await page.evaluate(() => window.scrollY)).toBe(laterOffset);
    });
  }

  for (const reducedMotion of ["no-preference", "reduce"] as const) {
    test(`a shipped story opens at the top (${reducedMotion}) and Back/Forward restore scroll`, async ({
      page,
    }) => {
      // The reported failure was desktop Chrome at 1920, deep in the list:
      // Back painted the factory floor, and the card that had been in view
      // sat thousands of pixels down. A poll that waits for the offset hides
      // that, because Chrome then glides there under scroll-behavior: smooth.
      await page.setViewportSize({ width: 1920, height: 1080 });
      await page.emulateMedia({ reducedMotion });
      await page.goto("/shipped");
      await expect(page.getByRole("heading", { name: "Shipped by the factory" })).toBeVisible();

      const listOffset = await scrollTo(page, 3400);
      expect(listOffset).toBeGreaterThan(2500);

      // Chrome's scroll anchoring moves scrollY when content above the viewport
      // changes height late (under load it shifted this page by 969px after
      // the jump above). The offset Back must restore is the one at the click,
      // not the one the jump returned (#11518).
      await page.evaluate(() => {
        window.addEventListener(
          "click",
          () => {
            (window as unknown as { __offsetAtClick?: number }).__offsetAtClick = window.scrollY;
          },
          { capture: true, once: true }
        );
      });
      const href = await uniqueStoryHrefInView(page);
      expect(href).toMatch(/^\/shipped\/[^/]+$/);

      await page.locator(`main a[href="${href}"]`).click();
      await expect(page).toHaveURL(new RegExp(`${href}$`));
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
      const clickOffset = await page.evaluate(
        () => (window as unknown as { __offsetAtClick?: number }).__offsetAtClick ?? -1
      );
      expect(clickOffset).toBeGreaterThan(1500);
      const title = await page.getByRole("heading", { level: 1 }).boundingBox();
      expect(title).not.toBeNull();
      expect(title!.y).toBeGreaterThanOrEqual(0);
      expect(title!.y).toBeLessThan(320);

      await page.evaluate(() => {
        const trace: { y: number; index: boolean }[] = [];
        const record = () => {
          const heading = document.querySelector("h1");
          trace.push({
            y: window.scrollY,
            index: heading?.textContent === "Shipped by the factory",
          });
        };
        const host = window as unknown as {
          __shippedScrollTrace?: { y: number; index: boolean }[];
        };
        host.__shippedScrollTrace = trace;
        window.addEventListener(
          "popstate",
          () => {
            record();
            window.addEventListener("scroll", record, { passive: true });
            const started = performance.now();
            const tick = () => {
              record();
              if (performance.now() - started < 500) requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          },
          { once: true }
        );
      });

      await page.goBack();
      await expect(page).toHaveURL(/\/shipped$/);
      await page.waitForTimeout(600);
      const trace = await page.evaluate(() => {
        const host = window as unknown as {
          __shippedScrollTrace?: { y: number; index: boolean }[];
        };
        return host.__shippedScrollTrace ?? [];
      });
      const onIndex = trace.filter((sample) => sample.index);
      expect(onIndex.length).toBeGreaterThan(0);
      for (const sample of onIndex) {
        expect(Math.abs(sample.y - clickOffset)).toBeLessThan(2);
      }

      await page.goForward();
      await expect(page).toHaveURL(new RegExp(`${href}$`));
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    });
  }

  test("homepage client-side links open the next page at the top", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("link", { name: "Live metrics" })).toBeVisible();

    const metricsOffset = await page.evaluate(() => {
      const link = [...document.querySelectorAll("a")].find(
        (anchor) => anchor.textContent?.trim() === "Live metrics"
      );
      if (!link) return -1;
      const top = link.getBoundingClientRect().top + window.scrollY;
      window.scrollTo({ top: Math.max(0, top - 80), left: 0, behavior: "instant" });
      return window.scrollY;
    });
    expect(metricsOffset).toBeGreaterThan(100);
    await page.getByRole("link", { name: "Live metrics" }).click();
    await expect(page).toHaveURL("/metrics");
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    await expect(page.getByRole("heading", { level: 1 })).toBeInViewport();

    await page.goto("/");
    const story = page.locator("main a[href^='/shipped/']").first();
    await expect(story).toBeAttached();
    const storyOffset = await story.evaluate((el) => {
      const top = el.getBoundingClientRect().top + window.scrollY - 120;
      window.scrollTo({ top, left: 0, behavior: "instant" });
      return window.scrollY;
    });
    expect(storyOffset).toBeGreaterThan(400);
    await story.click();
    await expect(page).toHaveURL(/\/shipped\/[^/]+$/);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    await expect(page.getByRole("heading", { level: 1 })).toBeInViewport();
  });

  test("browser Back to /metrics restores the offset left before a header navigation", async ({
    page,
  }) => {
    // Header links are full document loads. Back therefore reloads /metrics.
    // The lazy fallback and the metrics fetch leave the document shorter than
    // the saved offset, so the browser clamps restoration (live: 700 → 0 or
    // 554). Delay the JSON so that short window is still open when restore
    // would otherwise run.
    await page.setViewportSize({ width: 1280, height: 800 });
    const metricsFetchDelayMs = 700;
    await page.route("**/metrics.json", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, metricsFetchDelayMs));
      await route.continue();
    });

    await page.goto("/metrics");
    await expect(page.getByRole("heading", { name: "Quality Metrics", level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Current Level" })).toBeVisible();
    await expect(page.locator("#main-content:not(:has([data-route-fallback]))")).toBeVisible();

    const offset = await scrollTo(page, 700);
    expect(offset).toBeGreaterThan(650);
    const headingBefore = await page
      .getByRole("heading", { name: "Quality Metrics", level: 1 })
      .evaluate((el) => el.getBoundingClientRect().top);

    await page
      .getByRole("navigation", { name: "Global navigation" })
      .getByRole("link", { name: "Home", exact: true })
      .click();
    await expect(page.getByText("This site ships itself.")).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/\/metrics$/);
    await expect(page.getByRole("heading", { name: "Quality Metrics", level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Current Level" })).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => window.scrollY), { timeout: 5000 })
      .toBeGreaterThan(650);
    const restored = await page.evaluate(() => window.scrollY);
    expect(Math.abs(restored - offset)).toBeLessThan(2);
    const headingAfter = await page
      .getByRole("heading", { name: "Quality Metrics", level: 1 })
      .evaluate((el) => el.getBoundingClientRect().top);
    expect(Math.abs(headingAfter - headingBefore)).toBeLessThan(2);
  });

  test("browser Back to / and /shipped still restores scroll after a header navigation", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    await page.goto("/");
    await expect(page.getByText("This site ships itself.")).toBeVisible();
    await layoutSettled(page);
    const homeOffset = await scrollTo(page, 700);
    expect(homeOffset).toBeGreaterThan(650);
    await page
      .getByRole("navigation", { name: "Global navigation" })
      .getByRole("button", { name: "Engineering" })
      .click();
    await page
      .getByRole("navigation", { name: "Global navigation" })
      .getByRole("link", { name: "Shipped", exact: true })
      .click();
    await expect(page.getByRole("heading", { name: "Shipped by the factory" })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByText("This site ships itself.")).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => window.scrollY), { timeout: 5000 })
      .toBeGreaterThan(650);
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - homeOffset)).toBeLessThan(2);

    await page.goto("/shipped");
    await expect(page.getByRole("heading", { name: "Shipped by the factory" })).toBeVisible();
    await layoutSettled(page);
    const shippedOffset = await scrollTo(page, 700);
    expect(shippedOffset).toBeGreaterThan(650);
    await page
      .getByRole("navigation", { name: "Global navigation" })
      .getByRole("link", { name: "Home", exact: true })
      .click();
    await expect(page.getByText("This site ships itself.")).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/shipped$/);
    await expect(page.getByRole("heading", { name: "Shipped by the factory" })).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => window.scrollY), { timeout: 5000 })
      .toBeGreaterThan(650);
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - shippedOffset)).toBeLessThan(2);
  });

  test("Back to /shipped restores scroll after a story reload and a second Back", async ({
    page,
  }) => {
    // Story links are client-side. A header link then leaves the document.
    // The first Back reloads the story; the second Back is a POP inside that
    // reloaded document, where the in-memory scroll map is empty.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/shipped");
    await expect(page.getByRole("heading", { name: "Shipped by the factory" })).toBeVisible();
    await layoutSettled(page);
    const offset = await scrollTo(page, 700);
    expect(offset).toBeGreaterThan(650);
    const href = await uniqueStoryHrefInView(page);
    expect(href).toMatch(/^\/shipped\/[^/]+$/);

    await page.locator(`main a[href="${href}"]`).click();
    await expect(page).toHaveURL(new RegExp(`${href}$`));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

    await page
      .getByRole("navigation", { name: "Global navigation" })
      .getByRole("link", { name: "Home", exact: true })
      .click();
    await expect(page.getByText("This site ships itself.")).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${href}$`));
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/\/shipped$/);
    await expect(page.getByRole("heading", { name: "Shipped by the factory" })).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => window.scrollY), { timeout: 5000 })
      .toBeGreaterThan(650);
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - offset)).toBeLessThan(2);

    await page.goForward();
    await expect(page).toHaveURL(new RegExp(`${href}$`));
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  });

  test("Back to the first of two /shipped visits restores that visit's offset", async ({
    page,
  }) => {
    // Each full header load restarts history state at `{ idx: 0 }`, so two
    // /shipped entries share a path. The later visit starts at the top and
    // must not replace the offset saved for the earlier one.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/shipped");
    await expect(page.getByRole("heading", { name: "Shipped by the factory" })).toBeVisible();
    await layoutSettled(page);
    const offset = await scrollTo(page, 700);
    expect(offset).toBeGreaterThan(650);

    const nav = page.getByRole("navigation", { name: "Global navigation" });
    await nav.getByRole("link", { name: "Home", exact: true }).click();
    await expect(page.getByText("This site ships itself.")).toBeVisible();
    await nav.getByRole("button", { name: "Engineering" }).click();
    await nav.getByRole("link", { name: "Shipped", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Shipped by the factory" })).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

    await page.goBack();
    await expect(page.getByText("This site ships itself.")).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/shipped$/);
    await expect(page.getByRole("heading", { name: "Shipped by the factory" })).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => window.scrollY), { timeout: 5000 })
      .toBeGreaterThan(650);
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - offset)).toBeLessThan(2);
  });

  test("a wheel during a metrics reload keeps the visitor's own offset", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/metrics");
    await expect(page.getByRole("heading", { name: "Current Level" })).toBeVisible();
    const offset = await scrollTo(page, 700);
    expect(offset).toBeGreaterThan(650);

    const metricsFetchDelayMs = 3500;
    await page.route("**/metrics.json", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, metricsFetchDelayMs));
      await route.continue();
    });
    await page.reload();
    await expect(page.getByRole("heading", { name: "Quality Metrics", level: 1 })).toBeVisible();
    await page.mouse.wheel(0, 120);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(80);
    const wheeled = await page.evaluate(() => window.scrollY);

    await expect(page.getByRole("heading", { name: "Current Level" })).toBeVisible();
    const afterLoad = await page.evaluate(() => window.scrollY);
    // Content replacing the spinner can shift the offset a few pixels. The
    // failure this locks is a jump back to the pre-reload 700.
    expect(afterLoad).toBeGreaterThan(80);
    expect(afterLoad).toBeLessThan(400);
    expect(Math.abs(afterLoad - wheeled)).toBeLessThan(40);
  });

  test("engineering menu document loads open at the top", async ({ page }) => {
    // GlobalNav and the footer use full <a href> loads, not React Router
    // <Link>. A new document already starts at the top; this locks that.
    for (const name of ["Metrics", "Status", "AI health", "ACMM"]) {
      await page.goto("/shipped");
      await expect(page.getByRole("heading", { name: "Shipped by the factory" })).toBeVisible();
      const offset = await scrollTo(page, 900);
      expect(offset).toBeGreaterThan(700);

      const nav = page.getByRole("navigation", { name: "Global navigation" });
      await nav.getByRole("button", { name: "Engineering" }).click();
      await nav.getByRole("link", { name, exact: true }).click();

      await expect(page).not.toHaveURL(/\/shipped/);
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
      await expect(page.getByRole("heading", { level: 1 })).toBeInViewport();
    }
  });
});
