import type { Locator, Page, Request } from "@playwright/test";
import type { AvailabilityConfig } from "@mbe/types";
import { expect } from "./fixtures.js";
import { mockClosures } from "./helpers/close-mock.js";
import { createSharedConfig, serveSharedConfig } from "./helpers/shared-config-mock.js";
import { buildAvailabilityConfigFixture } from "./api-mocks.js";

/**
 * The staff forms that carry the Fill with chat button (chat-fills-forms, then the availability
 * pages), and how to open each one against the mocked API. Shared by the layout and safety specs; not a spec itself.
 */

export interface FormUnderTest {
  name: string;
  /** The `form` id the form-fill route and its patches use. */
  id:
    | "newReservation"
    | "walkIn"
    | "editReservation"
    | "guest"
    | "bookingRules"
    | "regularHours"
    | "seasonalHours"
    | "specialDates"
    | "closeVenue";
  /**
   * Where the chat sits on a wide screen: in a column beside the fields, or above them. The hours
   * editors already give their second column to the guest preview, and the Close dialog has no
   * width for one, so those three stack.
   */
  chat: "beside" | "above";
  open: (page: Page) => Promise<Locator>;
  /** The first field the form shows, to compare its position with the chat's. */
  firstField: (form: Locator) => Locator;
  /** The form's own cancel and save buttons, save last. */
  actions: (form: Locator) => Locator[];
  /** The one button that writes. */
  save: (form: Locator) => Locator;
  /** The form's own save request, or null when this spec cannot submit the form. */
  saveRequest: ((request: Request) => boolean) | null;
  /** The field a refused patch must leave untouched, with its value before any chat. */
  guarded: (form: Locator) => { locator: Locator; check: (locator: Locator) => Promise<void> };
}

const EDITED_RESERVATION_ID = "res_e2e_001";
const EDITED_PARTY_SIZE = "4"; // the fixture's party size for res_e2e_001
const GUEST_EMAIL = "alice@example.com"; // the first guest in guests-list.json

const isWrite = (method: string, tail: RegExp) => (request: Request) =>
  request.method() === method && tail.test(new URL(request.url()).pathname);

/** The party-size button the form starts on (aria-pressed), shared by the two button forms. */
const defaultPartySize = (form: Locator) => ({
  locator: form.getByRole("button", { name: "2", exact: true }),
  check: (locator: Locator) => expect(locator).toHaveAttribute("aria-pressed", "true"),
});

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
  // res_e2e_001 is confirmed and on the timeline; res_e2e_004 is cancelled.
  await page.getByTestId(`reservation-block-${EDITED_RESERVATION_ID}`).click();
  await page.getByTestId("reservation-edit").click();
  const drawer = page.getByRole("dialog", { name: "Edit Reservation" });
  await expect(drawer).toBeVisible();
  return drawer;
}

async function openGuestDrawerInEditMode(page: Page): Promise<Locator> {
  await page.goto("guests");
  // By guest name, not by the table row's "View details for" label: at phone width the page shows
  // cards whose button is named by its text, and the table (with its labelled row buttons) is hidden.
  await page
    .getByRole("button", { name: /alice johnson/i })
    .first()
    .click();
  const drawer = page.locator("[data-rialto-drawer]");
  await expect(drawer).toBeVisible();
  await drawer.getByRole("button", { name: /edit guest/i }).click();
  return drawer;
}

async function openBookingRules(page: Page): Promise<Locator> {
  await page.goto("availability/booking-rules");
  const surface = page.getByTestId("booking-rules-page");
  await expect(surface).toBeVisible();
  return surface;
}

async function openRegularHours(page: Page): Promise<Locator> {
  await page.goto("availability/hours");
  const surface = page.getByTestId("week-panel");
  await expect(surface).toBeVisible();
  return surface;
}

async function openNewSeason(page: Page): Promise<Locator> {
  await page.goto("availability/seasonal/new");
  const surface = page.getByTestId("seasonal-editor");
  await expect(surface).toBeVisible();
  return surface;
}

async function openAddSpecialDates(page: Page): Promise<Locator> {
  // The sheet saves through `closures/batch`, which this stateful venue answers.
  const config = buildAvailabilityConfigFixture().config as AvailabilityConfig;
  await serveSharedConfig(page, createSharedConfig(config));
  await page.goto("availability/special-dates");
  await page.getByRole("button", { name: "Add special dates" }).first().click();
  const sheet = page.getByRole("dialog", { name: "Add special dates" });
  await expect(sheet).toBeVisible();
  return sheet;
}

async function openCloseDialog(page: Page): Promise<Locator> {
  await mockClosures(page);
  await page.goto("availability?tab=calendar");
  await page.getByRole("button", { name: "Close…", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: /^Close / });
  await expect(dialog).toBeVisible();
  return dialog;
}

const saveBarButton = (form: Locator) =>
  form.getByTestId("editor-save-bar").getByRole("button").last();

const writesConfig = isWrite("PUT", /\/api\/v1\/venues\/[^/]+\/availability\/config$/);
const writesClosure = isWrite("POST", /\/api\/v1\/venues\/[^/]+\/closures$/);
const writesClosureBatch = isWrite("POST", /\/api\/v1\/venues\/[^/]+\/closures\/batch$/);

export const FORMS: FormUnderTest[] = [
  {
    name: "new reservation",
    id: "newReservation",
    chat: "beside",
    open: openNewReservation,
    firstField: (form) => form.getByLabel(/guest name/i).first(),
    actions: (form) => [
      form.getByRole("button", { name: "Cancel" }),
      form.getByRole("button", { name: "Create Reservation" }),
    ],
    save: (form) => form.getByRole("button", { name: "Create Reservation" }),
    // Needs a guest and contact details to submit; NewReservationDialog.chat.test.tsx covers it.
    saveRequest: null,
    guarded: defaultPartySize,
  },
  {
    name: "walk-in",
    id: "walkIn",
    chat: "beside",
    open: openWalkIn,
    firstField: (form) => form.getByLabel(/guest name/i).first(),
    actions: (form) => [
      form.getByRole("button", { name: "Cancel" }),
      form.getByRole("button", { name: "Seat now" }),
    ],
    save: (form) => form.getByRole("button", { name: "Seat now" }),
    saveRequest: isWrite("POST", /\/api\/v1\/reservations\/walk-in$/),
    guarded: defaultPartySize,
  },
  {
    name: "edit reservation",
    id: "editReservation",
    chat: "beside",
    open: openEditDrawer,
    firstField: (form) => form.getByLabel(/party size/i),
    actions: (form) => [form.getByRole("button", { name: /save/i })],
    save: (form) => form.getByRole("button", { name: /save/i }),
    saveRequest: isWrite("PATCH", new RegExp(`/api/v1/reservations/${EDITED_RESERVATION_ID}$`)),
    guarded: (form) => ({
      locator: form.getByLabel(/party size/i),
      check: (locator) => expect(locator).toHaveValue(EDITED_PARTY_SIZE),
    }),
  },
  {
    name: "guest",
    id: "guest",
    chat: "beside",
    open: openGuestDrawerInEditMode,
    firstField: (form) => form.getByPlaceholder("Full name"),
    actions: (form) => [
      form.getByRole("button", { name: "Cancel" }),
      form.getByRole("button", { name: "Save" }),
    ],
    save: (form) => form.getByRole("button", { name: "Save" }),
    saveRequest: isWrite("PATCH", /\/api\/v1\/guests\/[^/]+$/),
    guarded: (form) => ({
      locator: form.getByPlaceholder("guest@example.com"),
      check: (locator) => expect(locator).toHaveValue(GUEST_EMAIL),
    }),
  },
  {
    name: "booking rules",
    id: "bookingRules",
    chat: "beside",
    open: openBookingRules,
    firstField: (form) => form.getByRole("spinbutton", { name: /How far ahead guests can book/ }),
    actions: (form) => [
      form.getByRole("button", { name: "Cancel" }),
      form.getByRole("button", { name: "Save", exact: true }),
    ],
    save: (form) => form.getByRole("button", { name: "Save", exact: true }),
    saveRequest: isWrite("PATCH", /\/api\/v1\/venues\/[^/]+$/),
    guarded: (form) => ({
      locator: form.getByRole("spinbutton", { name: /How far ahead guests can book/ }),
      // 900 is past the 730-day limit: the page would flag it, so the chat must not write it.
      check: (locator) => expect(locator).not.toHaveValue("900"),
    }),
  },
  {
    name: "regular hours",
    id: "regularHours",
    chat: "above",
    open: openRegularHours,
    firstField: (form) => form.getByRole("combobox", { name: "Starting" }),
    actions: (form) => [saveBarButton(form)],
    save: saveBarButton,
    saveRequest: writesConfig,
    // Save stays off while the form holds the saved hours, so off means nothing moved.
    guarded: (form) => ({
      locator: saveBarButton(form),
      check: (locator) => expect(locator).toBeDisabled(),
    }),
  },
  {
    name: "seasonal editor",
    id: "seasonalHours",
    chat: "above",
    open: openNewSeason,
    firstField: (form) => form.getByRole("textbox", { name: "Seasonal hours name" }),
    actions: (form) => [saveBarButton(form)],
    save: saveBarButton,
    saveRequest: writesConfig,
    guarded: (form) => ({
      locator: form.getByRole("textbox", { name: "Seasonal hours name" }),
      check: (locator) => expect(locator).toHaveValue(""),
    }),
  },
  {
    name: "add special dates",
    id: "specialDates",
    chat: "beside",
    open: openAddSpecialDates,
    firstField: (form) => form.locator("fieldset").first(),
    actions: (form) => [
      form.getByRole("button", { name: "Cancel" }),
      form.getByTestId("add-dates-primary"),
    ],
    save: (form) => form.getByTestId("add-dates-primary"),
    saveRequest: writesClosureBatch,
    guarded: (form) => ({
      locator: form.getByRole("combobox", { name: "Date" }),
      check: (locator) => expect(locator).toHaveValue(""),
    }),
  },
  {
    name: "close dialog",
    id: "closeVenue",
    chat: "above",
    open: openCloseDialog,
    firstField: (form) => form.locator("fieldset").first(),
    actions: (form) => [
      form.getByRole("button", { name: "Cancel" }),
      form.getByTestId("close-primary"),
    ],
    save: (form) => form.getByTestId("close-primary"),
    saveRequest: writesClosure,
    // The dialog opens on "One date"; the refused patch's past date must not reach that field.
    guarded: (form) => ({
      locator: form.getByRole("combobox", { name: "Date", exact: true }),
      check: (locator) => expect(locator).not.toHaveValue(/2020/),
    }),
  },
];

export const chatRegion = (page: Page) => page.getByTestId("form-chat-region");
export const chatToggle = (page: Page) => page.getByTestId("form-chat-toggle");
export const chatSummary = (page: Page) => page.getByTestId("form-chat-summary");
