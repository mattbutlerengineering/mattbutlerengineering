import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures.js";
import { mockBigTable, PROPOSAL_TOKEN } from "./big-table-mock.js";

const VENUE_SLUG = "e2e-test-bistro";
const VENUE_NAME = "E2E Test Bistro";
/** Fixed in the spec, so locators on it are stable (never a clock-derived string). */
const GUEST_NAME = "Ada Lovelace";
const GUEST_EMAIL = "ada@example.com";
const PARTY_SIZE = 40;
/** Tables 4 (8 seats) and 2 (6 seats) from the tables fixture: the arrangement the owner builds. */
const ARRANGEMENT = ["tbl_e2e_004", "tbl_e2e_002"] as const;

/** The widget: an oversized party gets the event request form instead of times. */
async function submitEventRequest(page: Page): Promise<void> {
  await page.goto(`book/${VENUE_SLUG}`);
  await expect(page.getByRole("heading", { name: VENUE_NAME })).toBeVisible();
  // The venue maximum is 12; the overflow button selects the first party above it.
  await page.getByRole("button", { name: "12+" }).click();
  await expect(page.getByRole("heading", { name: "Planning something bigger?" })).toBeVisible();

  await page.getByLabel("Your name").fill(GUEST_NAME);
  await page.getByLabel("Email", { exact: true }).fill(GUEST_EMAIL);
  await page.getByLabel("Number of guests").fill(String(PARTY_SIZE));
  await page.getByRole("button", { name: "Send request" }).click();

  await expect(page.getByRole("heading", { name: "Request sent" })).toBeVisible();
}

/** The owner: open the request from the Events inbox, snap two tables together and send. */
async function buildAndSendProposal(page: Page): Promise<void> {
  await page.goto("events");
  await expect(page.getByRole("heading", { name: "Events" })).toBeVisible();
  await page.getByRole("link", { name: new RegExp(GUEST_NAME) }).click();

  await expect(page.getByRole("heading", { name: GUEST_NAME })).toBeVisible();
  await page.getByRole("button", { name: "Build proposal" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Build proposal" })).toBeVisible();

  const tables = page.getByRole("list", { name: "Tables in the arrangement" });
  await tables.getByRole("button", { name: /^Table 4 ·/ }).click();
  await tables.getByRole("button", { name: /^Table 2 ·/ }).click();
  await expect(page.getByText(`14 seats for a party of ${PARTY_SIZE}`)).toBeVisible();

  await page.getByRole("button", { name: "Send proposal" }).click();
  await expect(page.getByLabel("Proposal link")).toHaveValue(new RegExp(`/p/${PROPOSAL_TOKEN}$`));
}

test.describe("The Big Table: request to proposal to held tables (#11815)", () => {
  test("an oversized party's request is proposed, accepted, and blocks the tables on the timeline", async ({
    mockedPage,
  }) => {
    const mock = await mockBigTable(mockedPage);

    await submitEventRequest(mockedPage);
    expect(mock.requests()).toHaveLength(1);
    expect(mock.requests()[0]).toMatchObject({ guestName: GUEST_NAME, partySize: PARTY_SIZE });

    await buildAndSendProposal(mockedPage);

    // The guest follows the link, which carries no login.
    await mockedPage.goto(`p/${PROPOSAL_TOKEN}`);
    await expect(mockedPage.getByRole("heading", { name: "Your event proposal" })).toBeVisible();
    await expect(mockedPage.getByTestId("proposal-card")).toContainText(VENUE_NAME);
    await mockedPage.getByRole("button", { name: "Accept & pay deposit" }).click();
    await expect(mockedPage.getByText("Proposal accepted", { exact: true })).toBeVisible();
    expect(mock.heldTableIds()).toEqual([...ARRANGEMENT]);

    // The venue sees both tables blocked for the night.
    await mockedPage.goto("timeline");
    await expect(mockedPage.getByTestId("timeline-grid")).toBeVisible();
    for (const tableId of ARRANGEMENT) {
      await expect(mockedPage.getByTestId(`reservation-block-evh_${tableId}`)).toBeVisible();
    }
  });

  test("a table taken before accept shows the conflict and leaves the tables unblocked", async ({
    mockedPage,
  }) => {
    const mock = await mockBigTable(mockedPage, { acceptConflict: true });

    await submitEventRequest(mockedPage);
    await buildAndSendProposal(mockedPage);

    await mockedPage.goto(`p/${PROPOSAL_TOKEN}`);
    await mockedPage.getByRole("button", { name: "Accept & pay deposit" }).click();
    await expect(mockedPage.getByText(/One of these tables is no longer available/)).toBeVisible();
    // Still offered, still not accepted.
    await expect(mockedPage.getByRole("button", { name: "Accept & pay deposit" })).toBeVisible();
    expect(mock.heldTableIds()).toEqual([]);

    await mockedPage.goto("timeline");
    await expect(mockedPage.getByTestId("timeline-grid")).toBeVisible();
    for (const tableId of ARRANGEMENT) {
      await expect(mockedPage.getByTestId(`reservation-block-evh_${tableId}`)).toHaveCount(0);
    }
  });

  test("mock state resets between tests: a fresh page starts with an empty inbox", async ({
    mockedPage,
  }) => {
    const mock = await mockBigTable(mockedPage);

    await mockedPage.goto("events");
    await expect(mockedPage.getByRole("heading", { name: "No event requests yet" })).toBeVisible();
    expect(mock.requests()).toEqual([]);
    expect(mock.heldTableIds()).toEqual([]);
  });
});
