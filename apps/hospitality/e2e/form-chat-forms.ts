import type { Locator, Page } from "@playwright/test";
import { expect } from "./fixtures.js";

/**
 * The four staff forms that carry the Fill with chat button (chat-fills-forms), and how to open
 * each one against the mocked API. Shared by the layout and safety specs; not a spec itself.
 */

export interface FormUnderTest {
  name: string;
  /** The `form` id the form-fill route and its patches use. */
  id: "newReservation" | "walkIn" | "editReservation" | "guest";
  open: (page: Page) => Promise<Locator>;
  /** The first field the form shows, to compare its position with the chat's. */
  firstField: (form: Locator) => Locator;
  /** The form's own cancel and save buttons, save last. */
  actions: (form: Locator) => Locator[];
  /** The one button that writes. */
  save: (form: Locator) => Locator;
}

async function openNewReservation(page: Page): Promise<Locator> {
  await page.goto("reservations");
  await page.getByRole("button", { name: "New reservation" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New Reservation" });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function openWalkIn(page: Page): Promise<Locator> {
  await page.goto("timeline");
  await page.getByRole("button", { name: "Walk-in", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Seat walk-in" });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function openEditDrawer(page: Page): Promise<Locator> {
  await page.goto("timeline");
  await page
    .getByTestId(/^reservation-block-/)
    .first()
    .click();
  await page
    .getByTestId("reservation-detail-sidebar")
    .getByRole("button", { name: /edit/i })
    .click();
  const drawer = page.getByRole("dialog", { name: "Edit Reservation" });
  await expect(drawer).toBeVisible();
  return drawer;
}

async function openGuestDrawerInEditMode(page: Page): Promise<Locator> {
  await page.goto("guests");
  await page
    .getByRole("button", { name: /view details for/i })
    .first()
    .click();
  const drawer = page.getByRole("dialog");
  await expect(drawer).toBeVisible();
  await drawer.getByRole("button", { name: /edit guest/i }).click();
  return drawer;
}

export const FORMS: FormUnderTest[] = [
  {
    name: "new reservation",
    id: "newReservation",
    open: openNewReservation,
    firstField: (form) => form.getByLabel(/guest name/i).first(),
    actions: (form) => [
      form.getByRole("button", { name: "Cancel" }),
      form.getByRole("button", { name: "Create Reservation" }),
    ],
    save: (form) => form.getByRole("button", { name: "Create Reservation" }),
  },
  {
    name: "walk-in",
    id: "walkIn",
    open: openWalkIn,
    firstField: (form) => form.getByLabel(/guest name/i).first(),
    actions: (form) => [
      form.getByRole("button", { name: "Cancel" }),
      form.getByRole("button", { name: "Seat now" }),
    ],
    save: (form) => form.getByRole("button", { name: "Seat now" }),
  },
  {
    name: "edit reservation",
    id: "editReservation",
    open: openEditDrawer,
    firstField: (form) => form.getByLabel(/party size/i),
    actions: (form) => [form.getByRole("button", { name: /save/i })],
    save: (form) => form.getByRole("button", { name: /save/i }),
  },
  {
    name: "guest",
    id: "guest",
    open: openGuestDrawerInEditMode,
    firstField: (form) => form.getByPlaceholder("Full name"),
    actions: (form) => [
      form.getByRole("button", { name: "Cancel" }),
      form.getByRole("button", { name: "Save" }),
    ],
    save: (form) => form.getByRole("button", { name: "Save" }),
  },
];

export const chatRegion = (page: Page) => page.getByRole("region", { name: "Fill with chat" });
export const chatToggle = (page: Page) => page.getByRole("button", { name: "Fill with chat" });
