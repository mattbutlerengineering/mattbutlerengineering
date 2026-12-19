import type { Locator, Page, Request } from "@playwright/test";
import { test, expect } from "./fixtures.js";
import { clickWhenSettled } from "./helpers/click-when-settled.js";
import { enableReducedMotion } from "./helpers/timeline-motion.js";
import { localDay } from "./local-day.js";
import { waitForPageIdle } from "./pages/page-idle.js";
import { TimelinePage } from "./pages/timeline-page.js";

/** Focus is on a strict descendant of `scope`, polled like a web-first assertion. */
const expectFocusInside = (scope: Locator) =>
  expect
    .poll(() =>
      scope.evaluate((el) => el !== document.activeElement && el.contains(document.activeElement))
    )
    .toBe(true);

/** The text of the focused element when it sits inside a modal dialog, else null. */
const modalFocusText = (page: Page) =>
  page.evaluate(() => {
    const active = document.activeElement;
    const modal = active?.closest('[role="dialog"][aria-modal="true"]');
    return modal && modal !== active ? (active?.textContent ?? "") : null;
  });

const expectModalFocus = (page: Page) => expect.poll(() => modalFocusText(page)).not.toBeNull();

const expectNoModal = (page: Page) =>
  expect
    .poll(() =>
      page.evaluate(() => document.querySelectorAll('[role="dialog"][aria-modal="true"]').length)
    )
    .toBe(0);

const tableStatusTriggers = (page: Page) => page.getByTestId(/^table-status-/);

// #8004 / #8010 / #8017: on a phone the reservation details are a Rialto Drawer (overlay above the
// page); at tablet width they are a bottom-sheet Drawer. Cancel, Mark No-Show and Walk-in open
// dialogs while the drawer is still open, so the dialogs must stack above it, and dismissing one
// must leave focus inside the drawer rather than on the grid block behind it.
test.use({ viewport: { width: 375, height: 812 } });

// This file was the tail of the unsharded screenshots run: 8.3m of its 32.9m,
// which Playwright itself flagged (`Slow test file ... Consider running tests
// from slow files in parallel`, run 49060569561). With `fullyParallel: false`
// in playwright.config.ts, parallelism is at FILE level, so one worker sat
// here while the other had drained the queue. Every test below takes a
// test-scoped `directEntryPage` (e2e/fixtures.ts) that re-mocks the API and
// re-navigates, and this file holds no module-level mutable state and writes
// no screenshot, so its tests do not depend on each other or on their order.
// Under e2e.yml the CONCURRENCY is inert: its shards run one worker each
// against a real backend, and one worker cannot run two tests at once. The
// SHARD SPLIT is not inert, though — with no `beforeAll` in the file, parallel
// mode makes each test its own shard group, so `--shard=N/3` can now bisect
// this file where it used to place the whole of it in one shard. That is what
// scripts/__tests__/e2e-hospitality-shards.test.mjs guards: it shells out to
// `playwright test --list --shard` with the real PWTEST_SHARD_WEIGHTS and
// asserts every test lands in exactly one shard and the longest shard stays
// within 1.5x of the shortest. It passes on this branch.
// Pinned by scripts/__tests__/e2e-screenshots-workers.test.mjs.
test.describe.configure({ mode: "parallel" });

// Bob Smith (res_e2e_002) is PENDING, which offers Cancel; Carol Davis (res_e2e_003) is CONFIRMED,
// the only status that offers Mark No-Show.
async function openDetailsDrawer(page: Page, reservationId: string, drawerName: string) {
  await page.clock.setFixedTime(new Date(`${localDay()}T19:30:00`));
  await page.goto("timeline");
  await page.getByTestId(`reservation-block-${reservationId}`).click();
  await expect(page.getByRole("dialog", { name: drawerName })).toBeVisible();
}

const openPhoneDrawer = (page: Page, reservationId: string) =>
  openDetailsDrawer(page, reservationId, "Reservation Details");

const isReservationPatch = (request: Request, id: string, status: string) =>
  request.method() === "PATCH" &&
  request.url().endsWith(`/reservations/${id}`) &&
  (request.postData() ?? "").includes(status);

test.describe("Timeline phone drawer dialogs (#8004)", () => {
  test("Cancel Reservation dialog is clickable above the details drawer", async ({
    directEntryPage,
  }) => {
    await openPhoneDrawer(directEntryPage, "res_e2e_002");
    await directEntryPage.getByRole("button", { name: "Cancel Reservation", exact: true }).click();

    const dialog = directEntryPage.getByRole("dialog", { name: "Cancel Reservation" });
    await expect(dialog).toBeVisible();
    // The Reason menu is portaled; it must still open above the dialog.
    await dialog.getByRole("combobox").click();
    await directEntryPage
      .getByRole("option", { name: "Restaurant Cancelled" })
      .click({ timeout: 3000 });
    // A real pointer click: Playwright fails if another element (the drawer overlay) intercepts it.
    await dialog.getByRole("button", { name: "Keep Reservation" }).click({ timeout: 3000 });
    await expect(dialog).toHaveCount(0);
  });

  test("confirming Cancel Reservation sends the PATCH and closes the drawer", async ({
    directEntryPage,
  }) => {
    await openPhoneDrawer(directEntryPage, "res_e2e_002");
    await directEntryPage.getByRole("button", { name: "Cancel Reservation", exact: true }).click();
    const dialog = directEntryPage.getByRole("dialog", { name: "Cancel Reservation" });

    const sent = directEntryPage.waitForRequest((r) =>
      isReservationPatch(r, "res_e2e_002", "CANCELLED")
    );
    await dialog
      .getByRole("button", { name: "Cancel Reservation", exact: true })
      .click({ timeout: 3000 });
    await sent;

    await expect(dialog).toHaveCount(0);
    await expect(directEntryPage.getByRole("dialog", { name: "Reservation Details" })).toHaveCount(
      0
    );
  });

  test("Mark No-Show dialog is clickable above the details drawer", async ({ directEntryPage }) => {
    await openPhoneDrawer(directEntryPage, "res_e2e_003");
    await directEntryPage.getByRole("button", { name: "Mark No-Show", exact: true }).click();

    const dialog = directEntryPage.getByRole("dialog", { name: "Mark No-Show" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Keep Reservation" }).click({ timeout: 3000 });
    await expect(dialog).toHaveCount(0);
  });

  test("confirming Mark No-Show sends the PATCH and closes the drawer", async ({
    directEntryPage,
  }) => {
    await openPhoneDrawer(directEntryPage, "res_e2e_003");
    await directEntryPage.getByRole("button", { name: "Mark No-Show", exact: true }).click();
    const dialog = directEntryPage.getByRole("dialog", { name: "Mark No-Show" });

    const sent = directEntryPage.waitForRequest((r) =>
      isReservationPatch(r, "res_e2e_003", "NO_SHOW")
    );
    await dialog
      .getByRole("button", { name: "Mark No-Show", exact: true })
      .click({ timeout: 3000 });
    await sent;

    await expect(dialog).toHaveCount(0);
    await expect(directEntryPage.getByRole("dialog", { name: "Reservation Details" })).toHaveCount(
      0
    );
  });
});

// #8010: the command palette (z-index 10001, above the walk-in dialog's 10000 and the drawer's
// 9998/9999) opens the walk-in dialog over the open drawer.
test.describe("Walk-in dialog over the details drawer (#8010)", () => {
  async function openWalkInOverDrawer(page: Page) {
    await openPhoneDrawer(page, "res_e2e_002");
    // Lowercase key: the palette compares `e.key === "k"`, which "Meta+K" would not send. The
    // choice is made from the keyboard; the palette's own layering is #7996's, not this spec's.
    await page.keyboard.press("ControlOrMeta+k");
    const palette = page.getByRole("dialog", { name: "Command palette", exact: true });
    await palette.getByRole("combobox", { name: "Search commands" }).fill("walk");
    await expect(palette.getByRole("option", { name: "Walk-in guest", exact: true })).toBeVisible();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Seat walk-in" });
    await expect(dialog).toBeVisible();
    return dialog;
  }

  test("party size and Cancel take clicks", async ({ directEntryPage }) => {
    const dialog = await openWalkInOverDrawer(directEntryPage);
    const four = dialog.getByRole("button", { name: "4", exact: true });
    await four.click({ timeout: 3000 });
    await expect(four).toHaveAttribute("aria-pressed", "true");
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click({ timeout: 3000 });
    await expect(dialog).toHaveCount(0);
  });

  test("Seat now posts the walk-in", async ({ directEntryPage }) => {
    const dialog = await openWalkInOverDrawer(directEntryPage);
    const sent = directEntryPage.waitForRequest(
      (r) => r.method() === "POST" && r.url().endsWith("/reservations/walk-in")
    );
    await dialog.getByRole("button", { name: "Seat now" }).click({ timeout: 3000 });
    await sent;
    await expect(dialog).toHaveCount(0);
  });
});

// #8017: Keep and Escape leave the drawer open, so focus goes back to the button that opened the
// dialog, not to the grid block behind the drawer's modal overlay.
test.describe("Focus after dismissing a drawer dialog (#8017)", () => {
  const dialogs = [
    { id: "res_e2e_002", opener: "Cancel Reservation", dialog: "Cancel Reservation" },
    { id: "res_e2e_003", opener: "Mark No-Show", dialog: "Mark No-Show" },
  ];

  for (const { id, opener, dialog: dialogName } of dialogs) {
    for (const how of ["Keep", "Escape"] as const) {
      test(`${dialogName}: ${how} returns focus to ${opener} in the drawer`, async ({
        directEntryPage,
      }) => {
        await openPhoneDrawer(directEntryPage, id);
        const openerButton = directEntryPage
          .getByRole("dialog", { name: "Reservation Details" })
          .getByRole("button", { name: opener, exact: true });
        await openerButton.click();
        const dialog = directEntryPage.getByRole("dialog", { name: dialogName });
        await expect(dialog).toBeVisible();

        if (how === "Keep") {
          await dialog.getByRole("button", { name: "Keep Reservation" }).click();
        } else {
          await directEntryPage.keyboard.press("Escape");
        }

        await expect(dialog).toHaveCount(0);
        await expect(
          directEntryPage.getByRole("dialog", { name: "Reservation Details" })
        ).toBeVisible();
        await expect(openerButton).toBeFocused();
      });
    }
  }

  test.describe("at tablet width", () => {
    test.use({ viewport: { width: 900, height: 1100 } });

    test("Keep, then ArrowRight and Enter, does not switch the sheet", async ({
      directEntryPage,
    }) => {
      await openDetailsDrawer(directEntryPage, "res_e2e_002", "Bob Smith");
      const sheet = directEntryPage.getByRole("dialog", { name: "Bob Smith" });
      const openerButton = sheet.getByRole("button", { name: "Cancel reservation", exact: true });
      await openerButton.click();
      await directEntryPage
        .getByRole("dialog", { name: "Cancel Reservation" })
        .getByRole("button", { name: "Keep Reservation" })
        .click();

      await expect(openerButton).toBeFocused();
      await directEntryPage.keyboard.press("ArrowRight");
      await directEntryPage.keyboard.press("Enter");

      // Still Bob's sheet (Enter on the focused Cancel button only reopens its dialog).
      await expect(directEntryPage.getByRole("dialog", { name: "Bob Smith" })).toBeVisible();
      await expect(directEntryPage.getByRole("dialog", { name: "Carol Davis" })).toHaveCount(0);
    });
  });
});

// #8018 / #8021: while the details surface is open (a modal Drawer at 375x812 and 900x1100),
// focus must be inside it: on open, after the walk-in dialog closes, and after a walk-in is seated.
// Closing the surface hands focus back to the block that opened it.
const SURFACES = [
  { label: "phone", viewport: { width: 375, height: 812 }, dialog: "Reservation Details" },
  { label: "tablet", viewport: { width: 900, height: 1100 }, dialog: "Bob Smith" },
];

for (const { label, viewport, dialog: surfaceName } of SURFACES) {
  test.describe(`Focus and the details surface at ${label} width (#8018, #8021)`, () => {
    test.use({ viewport });

    const surface = (page: Page) => page.getByRole("dialog", { name: surfaceName });

    test("opening the surface moves focus inside it", async ({ directEntryPage }) => {
      await openDetailsDrawer(directEntryPage, "res_e2e_002", surfaceName);
      await expectFocusInside(surface(directEntryPage));
    });

    test("closing the surface returns focus to the block", async ({ directEntryPage }) => {
      await openDetailsDrawer(directEntryPage, "res_e2e_002", surfaceName);
      await directEntryPage.keyboard.press("Escape");
      await expect(surface(directEntryPage)).toHaveCount(0);
      await expect(directEntryPage.getByTestId("reservation-block-res_e2e_002")).toBeFocused();
    });

    test("Cancel in the walk-in dialog leaves focus inside the surface", async ({
      directEntryPage,
    }) => {
      await openDetailsDrawer(directEntryPage, "res_e2e_002", surfaceName);
      const dialog = await openWalkInFromPaletteAt(directEntryPage);
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expectFocusInside(surface(directEntryPage));
    });

    test("Escape in the walk-in dialog leaves focus inside the surface", async ({
      directEntryPage,
    }) => {
      await openDetailsDrawer(directEntryPage, "res_e2e_002", surfaceName);
      const dialog = await openWalkInFromPaletteAt(directEntryPage);
      await directEntryPage.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expectFocusInside(surface(directEntryPage));
    });

    test("Seat now leaves focus inside the surface, not on the block behind it", async ({
      directEntryPage,
    }) => {
      await openDetailsDrawer(directEntryPage, "res_e2e_002", surfaceName);
      const dialog = await openWalkInFromPaletteAt(directEntryPage);
      await dialog.getByRole("button", { name: "Seat now" }).click();
      await expect(dialog).toHaveCount(0);
      await expectModalFocus(directEntryPage);
    });

    // The Drawer opens in the commit that unmounts the walk-in dialog, so it captures no live
    // opener: closing it has to find the new block itself.
    test("closing the surface Seat now opened focuses the new block", async ({
      directEntryPage,
    }) => {
      await directEntryPage.clock.setFixedTime(new Date(`${localDay()}T19:30:00`));
      await directEntryPage.goto("timeline");
      await directEntryPage.getByRole("button", { name: "Walk-in", exact: true }).click();
      const dialog = directEntryPage.getByRole("dialog", { name: "Seat walk-in" });
      await dialog.getByRole("button", { name: "Seat now" }).click();
      await expect(dialog).toHaveCount(0);
      await expectModalFocus(directEntryPage);

      await directEntryPage.keyboard.press("Escape");

      await expectNoModal(directEntryPage);
      await expect(walkInBlock(directEntryPage)).toBeFocused();
    });

    test("closing a surface opened from ?selected= focuses that block", async ({
      directEntryPage,
    }) => {
      await directEntryPage.clock.setFixedTime(new Date(`${localDay()}T19:30:00`));
      await directEntryPage.goto("timeline?selected=res_e2e_002");
      await expect(surface(directEntryPage)).toBeVisible();

      await directEntryPage.keyboard.press("Escape");

      await expect(surface(directEntryPage)).toHaveCount(0);
      await expect(directEntryPage.getByTestId("reservation-block-res_e2e_002")).toBeFocused();
    });

    test("Seat Guest leaves focus inside the surface, so keys cannot reach the blocks", async ({
      directEntryPage,
    }) => {
      await openDetailsDrawer(directEntryPage, "res_e2e_002", surfaceName);
      await surface(directEntryPage).getByRole("button", { name: "Seat Guest" }).click();
      await expect(directEntryPage.getByRole("status").first()).toContainText("Seated");
      // The refetch removes Seat Guest, so focus must not have settled on it.
      await expect(
        surface(directEntryPage).getByRole("button", { name: "Seat Guest" })
      ).toHaveCount(0);
      await expectFocusInside(surface(directEntryPage));

      await directEntryPage.keyboard.press("ArrowRight");
      await directEntryPage.keyboard.press("Enter");

      await expect(surface(directEntryPage)).toBeVisible();
      await expect(directEntryPage.getByRole("dialog", { name: "Carol Davis" })).toHaveCount(0);
    });

    // A browser whose click does not focus its button: focus rests on the block at the click.
    test("saving an edit opened by a non-focusing click returns focus to Edit", async ({
      directEntryPage,
    }) => {
      await openDetailsDrawer(directEntryPage, "res_e2e_002", surfaceName);
      const edit = surface(directEntryPage).getByRole("button", { name: /^Edit/ });
      await directEntryPage
        .getByTestId("reservation-block-res_e2e_002")
        .evaluate((block) => (block as HTMLElement).focus());
      await edit.evaluate((button) => (button as HTMLElement).click());
      const drawer = directEntryPage.getByRole("dialog", { name: "Edit Reservation" });
      await drawer.getByRole("button", { name: /^Save/ }).click();

      await expect(drawer).toHaveCount(0);
      await expect(edit).toBeFocused();
    });

    test("a reservation without a deposit shows no error alert", async ({ directEntryPage }) => {
      await openDetailsDrawer(directEntryPage, "res_e2e_002", surfaceName);
      if (label === "tablet") {
        await surface(directEntryPage).getByRole("button", { name: /More/ }).click();
      }
      await expect(surface(directEntryPage).getByRole("alert")).toHaveCount(0);
    });
  });
}

const DESKTOP = { width: 1280, height: 900 };
const TABLET = { width: 900, height: 1100 };
const PHONE = { width: 375, height: 812 };
const BOB = /\/api\/v1\/reservations\/res_e2e_002$/;

const block = (page: Page, id: string) => new TimelinePage(page).block(id);

async function loadTimeline(page: Page) {
  await page.clock.setFixedTime(new Date(`${localDay()}T19:30:00`));
  await page.goto("timeline");
}

/** Holds matching requests until `release`, which lets them through or answers with a 500. */
async function holdRequests(page: Page, url: RegExp, method: string) {
  let release: (outcome: "ok" | "fail") => void = () => undefined;
  const gate = new Promise<"ok" | "fail">((resolve) => {
    release = resolve;
  });
  const held: string[] = [];
  await page.route(url, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    held.push(route.request().url());
    if ((await gate) === "ok") return route.fallback();
    return route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: { code: "X", message: "boom" } }),
    });
  });
  return { release: (outcome: "ok" | "fail") => release(outcome), held };
}

/**
 * Late-response tests keep full motion for what they check (the Drawer's exit, focus handoffs while
 * the response lands). Their SETUP clicks, though, chase a drawer still sliding in, and Playwright
 * retries each for ~930 ms. Turn motion off for those clicks and call `restoreMotion` as soon as the
 * request is held, before any step the test is actually about.
 */
const skipSetupMotion = (page: Page) => page.emulateMedia({ reducedMotion: "reduce" });
const restoreMotion = (page: Page) => page.emulateMedia({ reducedMotion: "no-preference" });

/** Every write to a reservation from here on: what a stray key press would send. */
function recordWrites(page: Page) {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" && request.url().includes("/reservations")) {
      writes.push(`${request.method()} ${request.postData()}`);
    }
  });
  return writes;
}

async function openWalkInFromPaletteAt(page: Page) {
  const dialog = await new TimelinePage(page).openWalkInFromPalette();
  await expect(dialog).toBeVisible();
  return dialog;
}

// #8029 item 3: a dialog open across a resize stays on top of the surface it was opened from. The
// surface beneath it does not change form until the dialog closes, because the sheet or drawer that
// would replace it takes focus and the Escape layer when it mounts.
test.describe("Resizing with a dialog open (#8029)", () => {
  const dialogs = [
    {
      name: "Cancel Reservation",
      id: "res_e2e_002",
      open: (page: Page) =>
        page
          .getByTestId("reservation-detail-sidebar")
          .getByRole("button", { name: "Cancel Reservation", exact: true })
          .click(),
    },
    {
      name: "Mark No-Show",
      id: "res_e2e_003",
      open: (page: Page) =>
        page
          .getByTestId("reservation-detail-sidebar")
          .getByRole("button", { name: "Mark No-Show", exact: true })
          .click(),
    },
    {
      name: "Seat walk-in",
      id: "res_e2e_002",
      open: (page: Page) => page.getByRole("button", { name: "Walk-in", exact: true }).click(),
    },
  ];

  test.describe("from desktop to tablet", () => {
    test.use({ viewport: DESKTOP });

    for (const { name, id, open } of dialogs) {
      test(`Enter under ${name} sends nothing behind it`, async ({ directEntryPage }) => {
        await loadTimeline(directEntryPage);
        await block(directEntryPage, id).click();
        await open(directEntryPage);
        const dialog = directEntryPage.getByRole("dialog", { name });
        await expect(dialog).toBeVisible();
        const writes = recordWrites(directEntryPage);

        await directEntryPage.setViewportSize(TABLET);
        await waitForPageIdle(directEntryPage);

        await expectFocusInside(dialog);
        await directEntryPage.keyboard.press("Enter");
        await waitForPageIdle(directEntryPage);
        // Enter acts in the dialog (on Mark No-Show its first control is Keep, which closes it).
        expect(writes).toEqual([]);
      });
    }

    test("Escape closes the dialog, then focus lands in the sheet that replaces the sidebar", async ({
      directEntryPage,
    }) => {
      await loadTimeline(directEntryPage);
      await block(directEntryPage, "res_e2e_002").click();
      await dialogs[0]!.open(directEntryPage);
      const dialog = directEntryPage.getByRole("dialog", { name: "Cancel Reservation" });
      await expect(dialog).toBeVisible();

      await directEntryPage.setViewportSize(TABLET);
      await waitForPageIdle(directEntryPage);
      await expect(directEntryPage.getByRole("dialog", { name: "Bob Smith" })).toHaveCount(0);
      await directEntryPage.keyboard.press("Escape");

      await expect(dialog).toHaveCount(0);
      const sheet = directEntryPage.getByRole("dialog", { name: "Bob Smith" });
      await expect(sheet).toBeVisible();
      await expectFocusInside(sheet);
    });

    test("the command palette closes rather than sit over a sheet that took its focus", async ({
      directEntryPage,
    }) => {
      await loadTimeline(directEntryPage);
      await block(directEntryPage, "res_e2e_002").click();
      await directEntryPage.keyboard.press("ControlOrMeta+k");
      const palette = directEntryPage.getByRole("dialog", { name: "Command palette", exact: true });
      await expect(palette).toBeVisible();

      await directEntryPage.setViewportSize(TABLET);
      await expect(palette).toHaveCount(0);
      await waitForPageIdle(directEntryPage);

      const sheet = directEntryPage.getByRole("dialog", { name: "Bob Smith" });
      await expectFocusInside(sheet);
    });
  });

  test.describe("from tablet to desktop", () => {
    test.use({ viewport: TABLET });

    test("focus stays in the Cancel dialog, not on the block the sheet restores to", async ({
      directEntryPage,
    }) => {
      await loadTimeline(directEntryPage);
      await block(directEntryPage, "res_e2e_002").click();
      const sheet = directEntryPage.getByRole("dialog", { name: "Bob Smith" });
      await sheet.getByRole("button", { name: "Cancel reservation", exact: true }).click();
      const dialog = directEntryPage.getByRole("dialog", { name: "Cancel Reservation" });
      await expect(dialog).toBeVisible();

      await directEntryPage.setViewportSize(DESKTOP);
      await waitForPageIdle(directEntryPage);

      await expectFocusInside(dialog);
    });
  });
});

// #8029 item 7: the Edit button the drawer opened from is gone once the surface changes form.
test.describe("Edit across a tablet-to-desktop resize (#8029)", () => {
  test.use({ viewport: TABLET });

  for (const how of ["Save", "Escape"] as const) {
    test(`${how} lands on the block, not the body`, async ({ directEntryPage }) => {
      await loadTimeline(directEntryPage);
      await block(directEntryPage, "res_e2e_002").click();
      await directEntryPage.getByTestId("reservation-edit").click();
      const drawer = directEntryPage.getByRole("dialog", { name: "Edit Reservation" });
      await expect(drawer).toBeVisible();

      await directEntryPage.setViewportSize(DESKTOP);
      await waitForPageIdle(directEntryPage);
      if (how === "Save") await drawer.getByRole("button", { name: /^Save/ }).click();
      else await directEntryPage.keyboard.press("Escape");

      await expect(drawer).toHaveCount(0);
      await expect(block(directEntryPage, "res_e2e_002")).toBeFocused();
    });
  }
});

// #8029 item 1: Seat now removes the selected reservation until the refetch finds the new one.
test.describe("Seat now over an open sheet (#8029)", () => {
  test.use({ viewport: TABLET });

  test("the old sheet's restore cannot land behind the new sheet", async ({ directEntryPage }) => {
    await loadTimeline(directEntryPage);
    await block(directEntryPage, "res_e2e_002").click();
    await expect(directEntryPage.getByRole("dialog", { name: "Bob Smith" })).toBeVisible();
    const dialog = await openWalkInFromPaletteAt(directEntryPage);
    // Pins the race the reservation-list response wins about half the time: every animation frame
    // runs late, so the new sheet is always up before the old one's focus restore fires. Installed
    // here, not in an init script: `page.clock` replaces requestAnimationFrame when it installs.
    await directEntryPage.evaluate(() => {
      const pending = new Set<number>();
      Object.assign(window, { pendingFrames: pending });
      window.requestAnimationFrame = (callback) => {
        const frame = window.setTimeout(() => {
          pending.delete(frame);
          callback(performance.now());
        }, 500);
        pending.add(frame);
        return frame;
      };
      window.cancelAnimationFrame = (frame) => {
        pending.delete(frame);
        window.clearTimeout(frame);
      };
    });

    await dialog.getByRole("button", { name: "Seat now" }).click();
    await expect(dialog).toHaveCount(0);

    // Bob's sheet closes first: only then is its restore frame queued for the poll to see.
    await expect(directEntryPage.getByRole("dialog", { name: "Bob Smith" })).toHaveCount(0);
    await expectModalFocus(directEntryPage);
    // The old sheet's restore is one of the delayed frames: none may be left to fire.
    await expect
      .poll(() =>
        directEntryPage.evaluate(
          () => (window as unknown as { pendingFrames: Set<number> }).pendingFrames.size
        )
      )
      .toBe(0);
    await expectModalFocus(directEntryPage);
    await expect(directEntryPage.getByRole("dialog", { name: "Bob Smith" })).toHaveCount(0);
    await directEntryPage.keyboard.press("Enter");
    await expect(directEntryPage.getByRole("dialog", { name: "Bob Smith" })).toHaveCount(0);
  });

  for (const [label, viewport, surface] of [
    ["tablet", TABLET, "Bob Smith"],
    ["phone", PHONE, "Reservation Details"],
  ] as const) {
    test.describe(`until the new reservation loads, at ${label} width`, () => {
      test.use({ viewport });

      test("the old party's controls take no keys", async ({ directEntryPage }) => {
        await loadTimeline(directEntryPage);
        await block(directEntryPage, "res_e2e_002").click();
        await expect(directEntryPage.getByRole("dialog", { name: surface })).toBeVisible();
        const dialog = await openWalkInFromPaletteAt(directEntryPage);
        const list = await holdRequests(directEntryPage, /\/api\/v1\/reservations\?/, "GET");
        const writes = recordWrites(directEntryPage);

        await dialog.getByRole("button", { name: "Seat now" }).click();
        await expect(dialog).toHaveCount(0);
        await directEntryPage.keyboard.press("Enter");
        await waitForPageIdle(directEntryPage);
        const walkInOnly = writes.filter((write) => !write.includes("partySize"));
        list.release("ok");

        expect(walkInOnly).toEqual([]);
        await expectModalFocus(directEntryPage);
      });
    });
  }
});

// #8029 item 2: where focus goes after Seat Guest is decided when the response arrives.
test.describe("A Seat Guest response that arrives late (#8029)", () => {
  test.describe("at tablet width", () => {
    test.use({ viewport: TABLET });

    test("after a resize and another selection, focus stays with that party", async ({
      directEntryPage,
    }) => {
      const seat = await holdRequests(directEntryPage, BOB, "PATCH");
      await skipSetupMotion(directEntryPage);
      await loadTimeline(directEntryPage);
      await block(directEntryPage, "res_e2e_002").click();
      await directEntryPage.getByRole("button", { name: "Seat Guest" }).click();
      await expect.poll(() => seat.held.length).toBe(1);
      await restoreMotion(directEntryPage);

      await directEntryPage.setViewportSize(DESKTOP);
      await expect(directEntryPage.getByTestId("reservation-detail-sidebar")).toBeVisible();
      await block(directEntryPage, "res_e2e_003").click();
      await expect(block(directEntryPage, "res_e2e_003")).toBeFocused();
      seat.release("ok");
      await expect(directEntryPage.getByRole("status").first()).toContainText("Seated");
      await waitForPageIdle(directEntryPage);

      await expect(block(directEntryPage, "res_e2e_003")).toBeFocused();
    });
  });

  for (const [label, viewport, surface] of [
    ["phone", PHONE, "Reservation Details"],
    ["tablet", TABLET, "Bob Smith"],
  ] as const) {
    test.describe(`at ${label} width`, () => {
      test.use({ viewport });

      test("under the walk-in dialog, focus stays in the dialog", async ({ directEntryPage }) => {
        const seat = await holdRequests(directEntryPage, BOB, "PATCH");
        await skipSetupMotion(directEntryPage);
        await loadTimeline(directEntryPage);
        await block(directEntryPage, "res_e2e_002").click();
        await directEntryPage.getByRole("button", { name: "Seat Guest" }).click();
        await expect.poll(() => seat.held.length).toBe(1);
        await restoreMotion(directEntryPage);
        const dialog = await openWalkInFromPaletteAt(directEntryPage);
        seat.release("ok");
        await expect(directEntryPage.getByRole("status").first()).toContainText("Seated");
        await waitForPageIdle(directEntryPage);

        await expectFocusInside(dialog);
      });

      test("a rejected seat under the walk-in dialog leaves focus in the dialog", async ({
        directEntryPage,
      }) => {
        const seat = await holdRequests(directEntryPage, BOB, "PATCH");
        await skipSetupMotion(directEntryPage);
        await loadTimeline(directEntryPage);
        await block(directEntryPage, "res_e2e_002").click();
        await directEntryPage.getByRole("button", { name: "Seat Guest" }).click();
        await expect.poll(() => seat.held.length).toBe(1);
        await restoreMotion(directEntryPage);
        const dialog = await openWalkInFromPaletteAt(directEntryPage);
        seat.release("fail");
        await expect(
          directEntryPage.getByRole("dialog", { name: surface }).getByRole("alert")
        ).toHaveCount(1);
        await waitForPageIdle(directEntryPage);

        await expectFocusInside(dialog);
      });

      test("Escape cannot close the surface over a seat in flight, so a failure still shows", async ({
        directEntryPage,
      }) => {
        const seat = await holdRequests(directEntryPage, BOB, "PATCH");
        await skipSetupMotion(directEntryPage);
        await loadTimeline(directEntryPage);
        await block(directEntryPage, "res_e2e_002").click();
        const details = directEntryPage.getByRole("dialog", { name: surface });
        await details.getByRole("button", { name: "Seat Guest" }).click();
        await expect.poll(() => seat.held.length).toBe(1);
        await restoreMotion(directEntryPage);

        await directEntryPage.keyboard.press("Escape");
        // Longer than the Drawer's exit, which would keep it visible for a while.
        await waitForPageIdle(directEntryPage);
        await expect(details).toBeVisible();
        seat.release("fail");

        await expect(details.getByRole("alert")).toHaveCount(1);
      });

      test("a seat that lands after that Escape leaves focus in the surface", async ({
        directEntryPage,
      }) => {
        const seat = await holdRequests(directEntryPage, BOB, "PATCH");
        await skipSetupMotion(directEntryPage);
        await loadTimeline(directEntryPage);
        await block(directEntryPage, "res_e2e_002").click();
        const details = directEntryPage.getByRole("dialog", { name: surface });
        await details.getByRole("button", { name: "Seat Guest" }).click();
        await expect.poll(() => seat.held.length).toBe(1);
        await restoreMotion(directEntryPage);
        await directEntryPage.keyboard.press("Escape");
        seat.release("ok");
        await expect(details.getByRole("button", { name: "Seat Guest" })).toHaveCount(0);
        // Longer than the Drawer's exit: focus must not have been on a panel on its way out.
        await waitForPageIdle(directEntryPage);

        await expect(details).toBeVisible();
        await expect(directEntryPage.getByTestId("reservation-edit")).toBeFocused();
      });
    });
  }
});

// #8029 item 5: Escape during a save would close the dialog and hide how the save ended.
test.describe("Escape while a save is in flight (#8029)", () => {
  for (const [label, viewport] of [
    ["phone", PHONE],
    ["tablet", TABLET],
  ] as const) {
    test.describe(`at ${label} width`, () => {
      // Nothing here races an animation: the held PATCH orders every step. Reduced motion stops
      // Playwright retrying clicks on a sliding drawer (~930 ms each), and a dialog that Escape
      // wrongly closed would be gone at once, so `toBeVisible` is no weaker.
      test.use({ viewport, reducedMotion: "reduce" });

      test("a failed cancel still shows its failure", async ({ directEntryPage }) => {
        const save = await holdRequests(directEntryPage, BOB, "PATCH");
        await loadTimeline(directEntryPage);
        await block(directEntryPage, "res_e2e_002").click();
        await directEntryPage.getByRole("button", { name: /^cancel reservation$/i }).click();
        const dialog = directEntryPage.getByRole("dialog", { name: "Cancel Reservation" });
        await dialog.getByRole("button", { name: "Cancel Reservation", exact: true }).click();
        await expect.poll(() => save.held.length).toBe(1);

        await directEntryPage.keyboard.press("Escape");
        await expect(dialog).toBeVisible();
        save.release("fail");

        await expect(dialog.getByRole("alert")).toHaveCount(1);
      });

      test("a failed no-show still shows its failure", async ({ directEntryPage }) => {
        const save = await holdRequests(
          directEntryPage,
          /\/api\/v1\/reservations\/res_e2e_003$/,
          "PATCH"
        );
        await loadTimeline(directEntryPage);
        await block(directEntryPage, "res_e2e_003").click();
        await directEntryPage.getByRole("button", { name: /^mark no-show$/i }).click();
        const dialog = directEntryPage.getByRole("dialog", { name: "Mark No-Show" });
        await dialog.getByRole("button", { name: "Mark No-Show", exact: true }).click();
        await expect.poll(() => save.held.length).toBe(1);

        await directEntryPage.keyboard.press("Escape");
        await expect(dialog).toBeVisible();
        save.release("fail");

        await expect(dialog.getByRole("alert")).toHaveCount(1);
      });

      test("a failed edit still shows its failure", async ({ directEntryPage }) => {
        const save = await holdRequests(directEntryPage, BOB, "PATCH");
        await loadTimeline(directEntryPage);
        await block(directEntryPage, "res_e2e_002").click();
        await directEntryPage.getByTestId("reservation-edit").click();
        const drawer = directEntryPage.getByRole("dialog", { name: "Edit Reservation" });
        await drawer.getByRole("button", { name: /^Save/ }).click();
        await expect.poll(() => save.held.length).toBe(1);

        await directEntryPage.keyboard.press("Escape");
        await expect(drawer).toBeVisible();
        save.release("fail");

        await expect(drawer.getByRole("alert")).toHaveCount(1);
      });

      test("a failed walk-in still shows its failure", async ({ directEntryPage }) => {
        const save = await holdRequests(directEntryPage, /\/reservations\/walk-in$/, "POST");
        await loadTimeline(directEntryPage);
        await directEntryPage.getByRole("button", { name: "Walk-in", exact: true }).click();
        const dialog = directEntryPage.getByRole("dialog", { name: "Seat walk-in" });
        await dialog.getByRole("button", { name: "Seat now" }).click();
        await expect.poll(() => save.held.length).toBe(1);

        await directEntryPage.keyboard.press("Escape");
        await expect(dialog).toBeVisible();
        save.release("fail");

        await expect(dialog.getByRole("alert")).toHaveCount(1);
      });
    });
  }
});

// #8029 item 6: a table-status result that lands while something covers the table's trigger.
test.describe("A table status result under an overlay (#8029)", () => {
  test.use({ viewport: TABLET });

  test("focus stays in the Cancel dialog", async ({ directEntryPage }) => {
    await loadTimeline(directEntryPage);
    await tableStatusTriggers(directEntryPage).first().click();
    const status = await holdRequests(
      directEntryPage,
      /\/api\/v1\/tables\/[^/?]+\/status$/,
      "PATCH"
    );
    await directEntryPage.getByRole("menuitem").first().click();
    await expect.poll(() => status.held.length).toBe(1);

    await block(directEntryPage, "res_e2e_002").click();
    const sheet = directEntryPage.getByRole("dialog", { name: "Bob Smith" });
    await sheet.getByRole("button", { name: "Cancel reservation", exact: true }).click();
    const dialog = directEntryPage.getByRole("dialog", { name: "Cancel Reservation" });
    await expect(dialog).toBeVisible();
    const answered = directEntryPage.waitForResponse((r) => r.url().endsWith("/status"));
    status.release("ok");
    await answered;
    await waitForPageIdle(directEntryPage);

    await expectFocusInside(dialog);
  });

  test("focus stays in the sheet when no dialog is on top of it", async ({ directEntryPage }) => {
    await loadTimeline(directEntryPage);
    await tableStatusTriggers(directEntryPage).first().click();
    const status = await holdRequests(
      directEntryPage,
      /\/api\/v1\/tables\/[^/?]+\/status$/,
      "PATCH"
    );
    await directEntryPage.getByRole("menuitem").first().click();
    await expect.poll(() => status.held.length).toBe(1);

    await block(directEntryPage, "res_e2e_002").click();
    const sheet = directEntryPage.getByRole("dialog", { name: "Bob Smith" });
    await expectFocusInside(sheet);
    const answered = directEntryPage.waitForResponse((r) => r.url().endsWith("/status"));
    status.release("ok");
    await answered;
    await waitForPageIdle(directEntryPage);

    await expectFocusInside(sheet);
  });
});

// #8031 review: a dialog, a seat and its failure all belong to one party.
const SHEET_AND_SIDEBAR = [
  ["tablet", TABLET],
  ["desktop", DESKTOP],
] as const;

const walkInBlock = (page: Page) => new TimelinePage(page).walkInBlock;

const seatNowOverIt = async (page: Page) => {
  const walkIn = await openWalkInFromPaletteAt(page);
  await walkIn.getByRole("button", { name: "Seat now" }).click();
  await expect(walkIn).toHaveCount(0);
  await expect(walkInBlock(page)).toHaveCount(1);
};

test.describe("A confirmation stays with its party (#8031)", () => {
  for (const [label, viewport] of SHEET_AND_SIDEBAR) {
    test.describe(`at ${label} width`, () => {
      // The held PATCH, not an animation, orders the events here: reduced motion only removes the
      // ~930 ms action retries on controls still sliding in, for both the success and failure checks.
      test.use({ viewport, reducedMotion: "reduce" });

      for (const { name, id, url } of [
        { name: "Cancel Reservation", id: "res_e2e_002", url: BOB },
        { name: "Mark No-Show", id: "res_e2e_003", url: /\/api\/v1\/reservations\/res_e2e_003$/ },
      ]) {
        test(`${name} held, then Seat now: nothing confirms against the new party`, async ({
          directEntryPage,
        }) => {
          const save = await holdRequests(directEntryPage, url, "PATCH");
          await loadTimeline(directEntryPage);
          await block(directEntryPage, id).click();
          await directEntryPage.getByRole("button", { name, exact: false }).first().click();
          const dialog = directEntryPage.getByRole("dialog", { name });
          await dialog.getByRole("button", { name, exact: true }).click();
          await expect.poll(() => save.held.length).toBe(1);

          await seatNowOverIt(directEntryPage);
          const answered = directEntryPage.waitForResponse((r) => url.test(r.url()));
          save.release("ok");
          await answered;
          await waitForPageIdle(directEntryPage);

          await expect(dialog).toHaveCount(0);
        });

        test(`${name} held, then Seat now, and it fails: the failure names the party`, async ({
          directEntryPage,
        }) => {
          const save = await holdRequests(directEntryPage, url, "PATCH");
          await loadTimeline(directEntryPage);
          await block(directEntryPage, id).click();
          await directEntryPage.getByRole("button", { name, exact: false }).first().click();
          const dialog = directEntryPage.getByRole("dialog", { name });
          await dialog.getByRole("button", { name, exact: true }).click();
          await expect.poll(() => save.held.length).toBe(1);

          await seatNowOverIt(directEntryPage);
          save.release("fail");

          const guest = id === "res_e2e_002" ? "Bob Smith" : "Carol Davis";
          const notifications = directEntryPage.getByRole("region", { name: "Notifications" });
          await expect(
            notifications.getByText(`The change to ${guest} did not go through.`)
          ).toBeVisible();
        });
      }
    });
  }
});

test.describe("A seat stays with its party (#8031)", () => {
  test.describe("at tablet width", () => {
    test.use({ viewport: TABLET });

    test("a failed seat does not carry to the next party's sheet", async ({ directEntryPage }) => {
      const seat = await holdRequests(directEntryPage, BOB, "PATCH");
      seat.release("fail");
      await loadTimeline(directEntryPage);
      await block(directEntryPage, "res_e2e_002").click();
      await directEntryPage.getByRole("button", { name: "Seat Guest" }).click();
      await expect(directEntryPage.getByRole("alert")).toHaveCount(1);

      await seatNowOverIt(directEntryPage);
      await waitForPageIdle(directEntryPage);

      await expect(directEntryPage.getByRole("alert")).toHaveCount(0);
      await expectModalFocus(directEntryPage);
      await expect.poll(() => modalFocusText(directEntryPage)).not.toMatch(/Show details/);
    });

    test("a held seat does not lock the next party's sheet or carry to it", async ({
      directEntryPage,
    }) => {
      const seat = await holdRequests(directEntryPage, BOB, "PATCH");
      await loadTimeline(directEntryPage);
      await block(directEntryPage, "res_e2e_002").click();
      await directEntryPage.getByRole("button", { name: "Seat Guest" }).click();
      await expect.poll(() => seat.held.length).toBe(1);

      await seatNowOverIt(directEntryPage);
      await waitForPageIdle(directEntryPage);
      await expect(directEntryPage.getByTestId("reservation-edit")).toBeEnabled();
      await directEntryPage.keyboard.press("Escape");
      await expectNoModal(directEntryPage);

      seat.release("fail");
      const notifications = directEntryPage.getByRole("region", { name: "Notifications" });
      await expect(
        notifications.getByText(
          "Seating Bob Smith did not finish. Check the reservation and the table."
        )
      ).toBeVisible();
    });
  });

  test.describe("at desktop width", () => {
    test.use({ viewport: DESKTOP });

    test("with Carol selected, Bob's seat neither locks her panel nor fails on it", async ({
      directEntryPage,
    }) => {
      const seat = await holdRequests(directEntryPage, BOB, "PATCH");
      await loadTimeline(directEntryPage);
      await block(directEntryPage, "res_e2e_002").click();
      await directEntryPage.getByRole("button", { name: "Seat Guest" }).click();
      await expect.poll(() => seat.held.length).toBe(1);
      await block(directEntryPage, "res_e2e_003").click();
      const sidebar = directEntryPage.getByTestId("reservation-detail-sidebar");
      await expect(sidebar).toContainText("Carol Davis");

      seat.release("fail");

      const notifications = directEntryPage.getByRole("region", { name: "Notifications" });
      await expect(
        notifications.getByText(
          "Seating Bob Smith did not finish. Check the reservation and the table."
        )
      ).toBeVisible();
      await expect(sidebar.getByText("Guest not seated.")).toHaveCount(0);
      await expect(block(directEntryPage, "res_e2e_003")).toBeFocused();
      await directEntryPage.getByRole("button", { name: "Close reservation details" }).click();
      await expect(sidebar).toHaveCount(0);
    });

    test("with Carol selected and Bob's seat held, Close closes her panel", async ({
      directEntryPage,
    }) => {
      const seat = await holdRequests(directEntryPage, BOB, "PATCH");
      await loadTimeline(directEntryPage);
      await block(directEntryPage, "res_e2e_002").click();
      await directEntryPage.getByRole("button", { name: "Seat Guest" }).click();
      await expect.poll(() => seat.held.length).toBe(1);
      await block(directEntryPage, "res_e2e_003").click();
      await directEntryPage.getByRole("button", { name: "Close reservation details" }).click();

      await expect(directEntryPage.getByTestId("reservation-detail-sidebar")).toHaveCount(0);
    });
  });
});

// #8031 review: the in-flight seat outlives the surface instance that sent it.
test.describe("A resize during a seat (#8031)", () => {
  for (const [label, from, to, surface] of [
    ["tablet to desktop", TABLET, DESKTOP, null],
    ["desktop to tablet", DESKTOP, TABLET, "Bob Smith"],
    ["phone to tablet", PHONE, TABLET, "Bob Smith"],
  ] as const) {
    test.describe(label, () => {
      test.use({ viewport: from });

      test("Seat Guest stays disabled and only one PATCH goes out", async ({ directEntryPage }) => {
        const seat = await holdRequests(directEntryPage, BOB, "PATCH");
        await loadTimeline(directEntryPage);
        await block(directEntryPage, "res_e2e_002").click();
        await directEntryPage.getByRole("button", { name: "Seat Guest" }).click();
        await expect.poll(() => seat.held.length).toBe(1);

        await directEntryPage.setViewportSize(to);
        // The exiting surface and its replacement both render the button while the
        // old Drawer animates out: wait until exactly one is left, then assert.
        const seatButton = directEntryPage.getByRole("button", { name: /Seat Guest|Seating/ });
        await expect(seatButton).toHaveCount(1);
        await expect(seatButton).toBeDisabled();
        seat.release("ok");

        await expect(directEntryPage.getByRole("status").first()).toContainText("Seated");
        expect(seat.held.length).toBe(1);
        await expect(directEntryPage.getByRole("alert")).toHaveCount(0);
      });

      test("the failure shows in the surface that replaced the one that sent it", async ({
        directEntryPage,
      }) => {
        const seat = await holdRequests(directEntryPage, BOB, "PATCH");
        await loadTimeline(directEntryPage);
        await block(directEntryPage, "res_e2e_002").click();
        await directEntryPage.getByRole("button", { name: "Seat Guest" }).click();
        await expect.poll(() => seat.held.length).toBe(1);

        await directEntryPage.setViewportSize(to);
        await waitForPageIdle(directEntryPage);
        if (surface) {
          await directEntryPage.keyboard.press("Escape");
          await waitForPageIdle(directEntryPage);
          await expect(directEntryPage.getByRole("dialog", { name: surface })).toBeVisible();
        }
        seat.release("fail");

        // The resize never changed which party is open, so the failure renders inline in
        // whichever surface now holds Bob -- the dialog named by `surface`, or the sidebar.
        const openSurface = surface
          ? directEntryPage.getByRole("dialog", { name: surface })
          : directEntryPage.getByTestId("reservation-detail-sidebar");
        await expect(openSurface.getByText("Guest not seated.")).toBeVisible();
      });
    });
  }
});

// #8031 review: Cmd+K reaches the page during a held save, so anything can be on top by the response.
// #12751: stays at full motion so animation during late responses is still exercised; `clickWhenSettled`
// waits for consecutive stable frames before calling native Playwright `.click()`.
test.describe("A late response under the walk-in dialog (#8031)", () => {
  for (const [label, viewport] of SHEET_AND_SIDEBAR) {
    test.describe(`at ${label} width`, () => {
      test.use({ viewport });

      test("an Edit save leaves focus in the dialog", async ({ directEntryPage }) => {
        const save = await holdRequests(directEntryPage, BOB, "PATCH");
        await loadTimeline(directEntryPage);
        await block(directEntryPage, "res_e2e_002").click();
        await clickWhenSettled(directEntryPage.getByTestId("reservation-edit"));
        const drawer = directEntryPage.getByRole("dialog", { name: "Edit Reservation" });
        await clickWhenSettled(drawer.getByRole("button", { name: /^Save/ }));
        await expect.poll(() => save.held.length).toBe(1);
        const walkIn = await openWalkInFromPaletteAt(directEntryPage);

        save.release("ok");
        await expect(drawer).toHaveCount(0);
        await waitForPageIdle(directEntryPage);

        await expectFocusInside(walkIn);
      });

      for (const { name, id, url } of [
        { name: "Cancel Reservation", id: "res_e2e_002", url: BOB },
        { name: "Mark No-Show", id: "res_e2e_003", url: /\/api\/v1\/reservations\/res_e2e_003$/ },
      ]) {
        test(`a failed ${name} leaves focus in it, and Enter sends nothing more`, async ({
          directEntryPage,
        }) => {
          const save = await holdRequests(directEntryPage, url, "PATCH");
          await loadTimeline(directEntryPage);
          await block(directEntryPage, id).click();
          await clickWhenSettled(
            directEntryPage.getByRole("button", { name, exact: false }).first()
          );
          const dialog = directEntryPage.getByRole("dialog", { name });
          await clickWhenSettled(dialog.getByRole("button", { name, exact: true }));
          await expect.poll(() => save.held.length).toBe(1);
          const walkIn = await openWalkInFromPaletteAt(directEntryPage);

          save.release("fail");
          await expect(dialog.getByRole("alert")).toHaveCount(1);
          await waitForPageIdle(directEntryPage);

          await expectFocusInside(walkIn);
          await directEntryPage.keyboard.press("Enter");
          await waitForPageIdle(directEntryPage);
          expect(save.held.length).toBe(1);
          await expect(walkIn).toBeVisible();
        });

        test(`a successful ${name} leaves the dialog open and focused`, async ({
          directEntryPage,
        }) => {
          const save = await holdRequests(directEntryPage, url, "PATCH");
          await loadTimeline(directEntryPage);
          await block(directEntryPage, id).click();
          await clickWhenSettled(
            directEntryPage.getByRole("button", { name, exact: false }).first()
          );
          const dialog = directEntryPage.getByRole("dialog", { name });
          await clickWhenSettled(dialog.getByRole("button", { name, exact: true }));
          await expect.poll(() => save.held.length).toBe(1);
          const walkIn = await openWalkInFromPaletteAt(directEntryPage);

          save.release("ok");
          await expect(dialog).toHaveCount(0);
          await waitForPageIdle(directEntryPage);

          await expect(walkIn).toBeVisible();
          await expectFocusInside(walkIn);
        });
      }
    });
  }
});

// #8031 second review: a failure whose dialog has gone still has to reach someone.
// #12750: the held PATCH determines response ordering across the party switch, so reduced motion
// preserves late-failure attribution without click-stability backoff on animating dialogs.
test.describe("A failure after its dialog has gone, with the party open again (#8031)", () => {
  test.use({ viewport: DESKTOP });
  test.beforeEach(async ({ page }) => {
    await enableReducedMotion(page);
  });

  const flows = [
    {
      name: "Cancel Reservation",
      guest: "Bob Smith",
      id: "res_e2e_002",
      url: BOB,
      send: async (page: Page) => {
        await page.getByRole("button", { name: "Cancel Reservation", exact: true }).first().click();
        await page
          .getByRole("dialog", { name: "Cancel Reservation" })
          .getByRole("button", { name: "Cancel Reservation", exact: true })
          .click();
      },
    },
    {
      name: "Mark No-Show",
      guest: "Carol Davis",
      id: "res_e2e_003",
      url: /\/api\/v1\/reservations\/res_e2e_003$/,
      send: async (page: Page) => {
        await page.getByRole("button", { name: "Mark No-Show", exact: true }).first().click();
        await page
          .getByRole("dialog", { name: "Mark No-Show" })
          .getByRole("button", { name: "Mark No-Show", exact: true })
          .click();
      },
    },
    {
      name: "Edit",
      guest: "Bob Smith",
      id: "res_e2e_002",
      url: BOB,
      send: async (page: Page) => {
        await page.getByTestId("reservation-edit").click();
        await page
          .getByRole("dialog", { name: "Edit Reservation" })
          .getByRole("button", { name: /^Save/ })
          .click();
      },
    },
  ];

  for (const { name, guest, id, url, send } of flows) {
    test(`${name} failing is reported by name`, async ({ directEntryPage }) => {
      const save = await holdRequests(directEntryPage, url, "PATCH");
      await loadTimeline(directEntryPage);
      await block(directEntryPage, id).click();
      await send(directEntryPage);
      await expect.poll(() => save.held.length).toBe(1);

      await seatNowOverIt(directEntryPage);
      await block(directEntryPage, id).click();
      await expect(directEntryPage.getByTestId("reservation-detail-sidebar")).toContainText(guest);
      save.release("fail");

      const notifications = directEntryPage.getByRole("region", { name: "Notifications" });
      await expect(
        notifications.getByText(`The change to ${guest} did not go through.`)
      ).toBeVisible();
    });
  }
});

// #8031 second review: what a seat's late failure says, and for how long.
test.describe("A late seat failure's message (#8031)", () => {
  test.use({ viewport: DESKTOP });
  const SEAT_MESSAGE = "Seating Bob Smith did not finish. Check the reservation and the table.";
  const notifications = (page: Page) => page.getByRole("region", { name: "Notifications" });

  test("stays long enough to read", async ({ directEntryPage }) => {
    await directEntryPage.clock.install();
    const seat = await holdRequests(directEntryPage, BOB, "PATCH");
    await loadTimeline(directEntryPage);
    await block(directEntryPage, "res_e2e_002").click();
    await directEntryPage.getByRole("button", { name: "Seat Guest" }).click();
    await expect.poll(() => seat.held.length).toBe(1);
    await block(directEntryPage, "res_e2e_003").click();
    seat.release("fail");

    await expect(notifications(directEntryPage).getByText(SEAT_MESSAGE)).toBeVisible();
    await directEntryPage.clock.runFor(6000);
    await expect(notifications(directEntryPage).getByText(SEAT_MESSAGE)).toBeVisible();
  });

  test("does not claim nothing changed when only the table step failed", async ({
    directEntryPage,
  }) => {
    const table = await holdRequests(
      directEntryPage,
      /\/api\/v1\/tables\/[^/?]+\/status$/,
      "PATCH"
    );
    await loadTimeline(directEntryPage);
    await block(directEntryPage, "res_e2e_002").click();
    await directEntryPage.getByRole("button", { name: "Seat Guest" }).click();
    await expect.poll(() => table.held.length).toBe(1);
    await block(directEntryPage, "res_e2e_003").click();
    table.release("fail");

    await expect(notifications(directEntryPage).getByText(SEAT_MESSAGE)).toBeVisible();
    await expect(directEntryPage.getByText("did not go through")).toHaveCount(0);
  });
});

// #8031 second review: a late seat success moves focus only if the Host has not gone elsewhere.
test.describe("A late seat success leaves focus where the Host took it (#8031)", () => {
  const holdSeat = async (page: Page) => {
    const seat = await holdRequests(page, BOB, "PATCH");
    await loadTimeline(page);
    await block(page, "res_e2e_002").click();
    await page.getByRole("button", { name: "Seat Guest" }).click();
    await expect.poll(() => seat.held.length).toBe(1);
    return seat;
  };
  const settled = async (page: Page) => {
    await expect(page.getByRole("status").first()).toContainText("Seated");
    await waitForPageIdle(page);
  };

  test.describe("at desktop width", () => {
    test.use({ viewport: DESKTOP });

    test("on the Walk-in button", async ({ directEntryPage }) => {
      const seat = await holdSeat(directEntryPage);
      const walkIn = directEntryPage.getByRole("button", { name: "Walk-in", exact: true });
      await walkIn.focus();
      seat.release("ok");
      await settled(directEntryPage);

      await expect(walkIn).toBeFocused();
    });

    test("on a table status button, with another party opened and closed", async ({
      directEntryPage,
    }) => {
      const seat = await holdSeat(directEntryPage);
      await block(directEntryPage, "res_e2e_003").click();
      await directEntryPage.getByRole("button", { name: "Close reservation details" }).click();
      const trigger = tableStatusTriggers(directEntryPage).first();
      await trigger.focus();
      seat.release("ok");
      await settled(directEntryPage);

      await expect(trigger).toBeFocused();
    });

    test("on another day, and coming back does not replay the request", async ({
      directEntryPage,
    }) => {
      const seat = await holdSeat(directEntryPage);
      await directEntryPage.getByRole("button", { name: "Next day" }).click();
      await expect(block(directEntryPage, "res_e2e_002")).toHaveCount(0);
      seat.release("ok");
      await settled(directEntryPage);
      const previous = directEntryPage.getByRole("button", { name: "Previous day" });
      await previous.click();
      await expect(block(directEntryPage, "res_e2e_002")).toHaveCount(1);
      await waitForPageIdle(directEntryPage);

      await expect(previous).toBeFocused();
    });
  });

  test.describe("at tablet width", () => {
    test.use({ viewport: TABLET });

    test("on the new party's block, after Seat now and Escape", async ({ directEntryPage }) => {
      const seat = await holdSeat(directEntryPage);
      await seatNowOverIt(directEntryPage);
      await waitForPageIdle(directEntryPage);
      await directEntryPage.keyboard.press("Escape");
      await expectNoModal(directEntryPage);
      // Past the closed sheet's own focus restore, which would otherwise undo this. The test puts
      // focus on the block itself: it proves the late seat leaves focus there, and nothing about
      // where Escape lands.
      await waitForPageIdle(directEntryPage);
      await walkInBlock(directEntryPage).focus();
      seat.release("ok");
      await settled(directEntryPage);

      await expect(walkInBlock(directEntryPage)).toBeFocused();
    });
  });
});

// #8031 third review: the sheet under a dialog does not cover that dialog.
test.describe("A failed save with the details surface under its dialog (#8031)", () => {
  const CAROL = /\/api\/v1\/reservations\/res_e2e_003$/;
  const saves = [
    {
      name: "Cancel Reservation",
      party: "res_e2e_002",
      url: BOB,
      method: "PATCH",
      open: (page: Page) => page.getByRole("button", { name: /^cancel reservation$/i }).click(),
      action: "Cancel Reservation",
    },
    {
      name: "Mark No-Show",
      party: "res_e2e_003",
      url: CAROL,
      method: "PATCH",
      open: (page: Page) => page.getByRole("button", { name: /^mark no-show$/i }).click(),
      action: "Mark No-Show",
    },
    {
      name: "Edit Reservation",
      party: "res_e2e_002",
      url: BOB,
      method: "PATCH",
      open: (page: Page) => page.getByTestId("reservation-edit").click(),
      action: /^Save/,
    },
    {
      name: "Seat walk-in",
      party: "res_e2e_002",
      url: /\/reservations\/walk-in$/,
      method: "POST",
      open: (page: Page) => openWalkInFromPaletteAt(page),
      action: "Seat now",
    },
  ];

  for (const [label, viewport] of [
    ["phone", PHONE],
    ["tablet", TABLET],
  ] as const) {
    test.describe(`at ${label} width`, () => {
      test.use({ viewport });
      // #12749: Enter-retry checks do not depend on motion; keep full motion on the overlay
      // sibling ("with the command palette over it") below.
      test.beforeEach(async ({ page }) => {
        await enableReducedMotion(page);
      });

      for (const { name, party, url, method, open, action } of saves) {
        test(`${name}: focus lands on the action, and Enter retries`, async ({
          directEntryPage,
        }) => {
          const save = await holdRequests(directEntryPage, url, method);
          await loadTimeline(directEntryPage);
          await block(directEntryPage, party).click();
          await open(directEntryPage);
          const dialog = directEntryPage.getByRole("dialog", { name });
          const button = dialog.getByRole("button", {
            name: action,
            exact: typeof action === "string",
          });
          await button.click();
          await expect.poll(() => save.held.length).toBe(1);

          save.release("fail");
          await expect(dialog.getByRole("alert")).toHaveCount(1);

          await expect(button).toBeFocused();
          await directEntryPage.keyboard.press("Enter");
          await expect.poll(() => save.held.length).toBe(2);
        });
      }
    });
  }

  test.describe("with the command palette over it", () => {
    test.use({ viewport: TABLET });

    test("focus stays in the palette, which comes earlier in the page", async ({
      directEntryPage,
    }) => {
      const save = await holdRequests(directEntryPage, BOB, "PATCH");
      await loadTimeline(directEntryPage);
      await block(directEntryPage, "res_e2e_002").click();
      await directEntryPage.getByRole("button", { name: /^cancel reservation$/i }).click();
      const dialog = directEntryPage.getByRole("dialog", { name: "Cancel Reservation" });
      await dialog.getByRole("button", { name: "Cancel Reservation", exact: true }).click();
      await expect.poll(() => save.held.length).toBe(1);
      await directEntryPage.keyboard.press("ControlOrMeta+k");
      const search = directEntryPage.getByRole("combobox", {
        name: "Search commands",
        exact: true,
      });
      await expect(search).toBeFocused();

      save.release("fail");
      await expect(dialog.getByRole("alert")).toHaveCount(1);
      await waitForPageIdle(directEntryPage);

      await expect(search).toBeFocused();
    });
  });
});

// #8031 third review: the common case, with the menu still animating out when the response lands.
test.describe("A table status change (#8031)", () => {
  test.use({ viewport: DESKTOP });

  for (const menu of ["still closing", "gone"] as const) {
    test(`returns focus to its trigger when the response lands with the menu ${menu}`, async ({
      directEntryPage,
    }) => {
      await loadTimeline(directEntryPage);
      const trigger = tableStatusTriggers(directEntryPage).first();
      const testId = await trigger.getAttribute("data-testid");
      await trigger.click();
      const status = await holdRequests(
        directEntryPage,
        /\/api\/v1\/tables\/[^/?]+\/status$/,
        "PATCH"
      );
      await directEntryPage.getByRole("menuitem").first().click();
      await expect.poll(() => status.held.length).toBe(1);

      if (menu === "gone") await expect(directEntryPage.getByRole("menu")).toHaveCount(0);
      status.release("ok");

      await expect(directEntryPage.getByRole("menu")).toHaveCount(0);
      await expect(directEntryPage.getByTestId(testId ?? "")).toBeFocused();
    });
  }
});

// #8031 third review: 10 s is how long a request may take focus from the Host, not how long a slow
// refetch may leave focus nowhere.
test.describe("A walk-in whose refetch takes over 10 s (#8031)", () => {
  test.use({ viewport: DESKTOP });
  const OVER_THE_LIMIT_MS = 11_000;

  async function seatWithRefetchHeld(page: Page) {
    await page.clock.install();
    await loadTimeline(page);
    await expect(block(page, "res_e2e_002")).toHaveCount(1);
    const refetch = await holdRequests(page, /\/api\/v1\/reservations(\?.*)?$/, "GET");
    const walkIn = await openWalkInFromPaletteAt(page);
    await walkIn.getByRole("button", { name: "Seat now" }).click();
    await expect(walkIn).toHaveCount(0);
    await expect.poll(() => refetch.held.length).toBeGreaterThan(0);
    await expect(walkInBlock(page)).toHaveCount(0);
    await page.clock.runFor(OVER_THE_LIMIT_MS);
    return refetch;
  }

  test("still lands on the new block while focus is loose", async ({ directEntryPage }) => {
    test.slow();
    const refetch = await seatWithRefetchHeld(directEntryPage);
    await expect
      .poll(() => directEntryPage.evaluate(() => document.activeElement === document.body))
      .toBe(true);
    refetch.release("ok");

    await expect(walkInBlock(directEntryPage)).toBeFocused();
  });

  test("leaves focus alone once the Host has moved it", async ({ directEntryPage }) => {
    test.slow();
    const refetch = await seatWithRefetchHeld(directEntryPage);
    const previous = directEntryPage.getByRole("button", { name: "Walk-in", exact: true });
    await previous.focus();
    refetch.release("ok");
    await expect(walkInBlock(directEntryPage)).toHaveCount(1);
    await waitForPageIdle(directEntryPage);

    await expect(previous).toBeFocused();
  });
});
