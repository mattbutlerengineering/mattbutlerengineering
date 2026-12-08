import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { AvailabilityConfigState } from "@mbe/types";

vi.mock("../../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("./closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});
vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ user: { id: "auth0|me" } }) }));

import { fakeApi, renderWithApi, resetFakeApi } from "./closure-api-test-helpers.js";
import { SpecialDatesTab } from "./SpecialDatesTab.js";
import { fixtureConfig } from "./resolved-day-fixtures.js";

/**
 * availability-hub D5.1 (#8691 proposed change 1): the holiday line's "Special hours…" opens the
 * day editor on that date, not the Add special dates sheet. Christmas Day 2026 is a Friday, which
 * the fixture venue runs Lunch and Dinner on.
 */

const STATE = { config: fixtureConfig(), version: 7, source: "rows" } as AvailabilityConfigState;

// The version a venue's own save produced outlives a case (`use-reload-hold`), and a later case's
// version 7 would read as behind it and hold the editor. So each case has its own venue.
let venueId = "venue-0";
let venueCount = 0;

async function renderTab() {
  const view = renderWithApi(
    <SpecialDatesTab
      venueId={venueId}
      state={STATE}
      timezone="America/Los_Angeles"
      today="2026-12-01"
      onStale={vi.fn()}
      isManager
    />
  );
  // The list is a skeleton until the closure counts and holiday marks are in.
  await screen.findByRole("button", { name: /^(Plan|View) holidays$/ });
  return view;
}

const originalScrollIntoView = window.HTMLElement.prototype.scrollIntoView;
beforeEach(() => {
  resetFakeApi();
  venueCount += 1;
  venueId = `venue-${venueCount}`;
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  window.HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
});

function pressSpecialHours() {
  fireEvent.click(screen.getByRole("button", { name: /^(Plan|View) holidays$/ }));
  const group = screen.getByRole("group", { name: "Christmas Day, Fri, Dec 25" });
  fireEvent.click(within(group).getByRole("button", { name: "Special hours…" }));
}

describe("a holiday's Special hours…", () => {
  it("opens the day editor on that date, with its hours ready to change, and no sheet", async () => {
    await renderTab();
    pressSpecialHours();
    expect(screen.queryByRole("dialog", { name: "Add special dates" })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove Lunch" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove Dinner" })).toBeTruthy();
  });

  it("saves through the date editor, and clears an Open as usual mark once it saved", async () => {
    fakeApi.availability.listHolidayDecisions.mockResolvedValue([
      { serviceDate: "2026-12-25", decision: "open_as_usual", createdAt: "2026-11-01T00:00:00Z" },
    ]);
    await renderTab();
    fireEvent.click(screen.getByRole("button", { name: /^(Plan|View) holidays$/ }));
    const panel = screen.getByRole("region", { name: "Upcoming holidays" });
    fireEvent.click(await within(panel).findByRole("button", { name: /^Decided/ }));
    fireEvent.click(within(panel).getByRole("button", { name: /^Change Christmas Day/ }));
    fireEvent.click(
      within(screen.getByRole("group", { name: "Christmas Day, Fri, Dec 25" })).getByRole(
        "button",
        { name: "Special hours…" }
      )
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove Lunch" }));
    fireEvent.click(screen.getByRole("button", { name: "Save for this date" }));

    await waitFor(() => expect(fakeApi.availability.saveConfig).toHaveBeenCalledTimes(1));
    expect(fakeApi.availability.saveConfig.mock.calls[0]![1].expectedVersion).toBe(7);
    await waitFor(() =>
      expect(fakeApi.availability.clearHolidayDecision).toHaveBeenCalledWith(venueId, "2026-12-25")
    );
  });

  it("leaves the line pressable again when the editor is closed without saving", async () => {
    await renderTab();
    pressSpecialHours();
    const line = () =>
      within(
        screen.getByRole("group", { name: "Christmas Day, Fri, Dec 25", hidden: true })
      ).getByRole("button", { name: "Special hours…", hidden: true });
    expect(line()).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(line()).toBeEnabled();
  });
});
