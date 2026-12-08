import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { AvailabilityConfigState } from "@mbe/types";

vi.mock("../../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("./closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});
vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ user: { id: "auth0|me" } }) }));

import { fakeApi, renderWithApi, resetFakeApi } from "./closure-api-test-helpers.js";
import { SpecialDatesTab, type SpecialDatesTabHandle } from "./SpecialDatesTab.js";
import { EARLY_DINNER, fixtureConfig } from "./resolved-day-fixtures.js";

/**
 * availability-hub D5.1 (#8691 proposed change 1, Owner decision 2026-11-15): Special hours in
 * the Add special dates sheet hands off to the day editor on the chosen date, the same editor
 * the holiday line opens, so its save, its conflict dialog and its Undo are the ones already
 * there. Friday 2026-12-25 runs Lunch and Dinner in the fixture venue.
 */

const STATE = { config: fixtureConfig(), version: 7, source: "rows" } as AvailabilityConfigState;

const addHandle = createRef<SpecialDatesTabHandle>();

// The version a venue's own save produced outlives a case (`use-reload-hold`), and a later case's
// version 7 would read as behind it and hold the editor. So each case has its own venue.
let venueId = "venue-0";
let venueCount = 0;

async function renderTab(state: AvailabilityConfigState = STATE) {
  const view = renderWithApi(
    <SpecialDatesTab
      ref={addHandle}
      venueId={venueId}
      state={state}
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

async function pickDate(iso: string) {
  fireEvent.click(screen.getAllByLabelText("Date")[0]!);
  const cell = await waitFor(() => {
    const el = document.querySelector<HTMLElement>(`[data-date="${iso}"]`);
    if (!el) throw new Error(`no day cell for ${iso}`);
    return el;
  });
  fireEvent.click(cell);
  await waitFor(() => expect(document.querySelector("[role=grid]")).toBeNull());
}

async function handOffChristmas() {
  act(() => addHandle.current?.openAdd());
  await pickDate("2026-12-25");
  fireEvent.click(screen.getByRole("radio", { name: "Special hours" }));
  fireEvent.click(screen.getByTestId("add-dates-primary"));
}

const originalScrollIntoView = window.HTMLElement.prototype.scrollIntoView;
beforeEach(() => {
  resetFakeApi();
  venueCount += 1;
  venueId = `venue-${venueCount}`;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-01T12:00:00"));
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  vi.useRealTimers();
  window.HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
});

/** A holiday's "Closed" saves straight through unless something needs the sheet: a failed lookup. */
const keepSheetUp = () =>
  fakeApi.availability.getClosureImpact.mockRejectedValue(new Error("Offline"));

describe("Add special dates, Special hours", () => {
  it("opens the day editor on the chosen date, with its hours ready to change, and closes the sheet", async () => {
    await renderTab();
    await handOffChristmas();
    expect(screen.queryByRole("dialog", { name: "Add special dates" })).toBeNull();
    expect(await screen.findByRole("button", { name: "Remove Lunch" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove Dinner" })).toBeTruthy();
    expect(fakeApi.availability.getClosureImpact).not.toHaveBeenCalled();
  });

  it("saves through the day editor and offers Undo on the toast", async () => {
    await renderTab();
    await handOffChristmas();
    fireEvent.click(await screen.findByRole("button", { name: "Remove Lunch" }));
    fireEvent.click(screen.getByRole("button", { name: "Save for this date" }));

    await waitFor(() => expect(fakeApi.availability.saveConfig).toHaveBeenCalledTimes(1));
    expect(fakeApi.availability.saveConfig.mock.calls[0]![1].expectedVersion).toBe(7);
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(fakeApi.availability.revertChange).toHaveBeenCalledTimes(1));
  });
  it("from a holiday line, leaves the holiday buttons enabled once the day editor closes", async () => {
    keepSheetUp();
    await renderTab();
    fireEvent.click(screen.getByRole("button", { name: /^(Plan|View) holidays$/ }));
    const line = await screen.findByRole("group", { name: /^Christmas Day/ });
    fireEvent.click(within(line).getByRole("button", { name: "Closed" }));
    fireEvent.click(await screen.findByRole("radio", { name: "Special hours" }));
    fireEvent.click(screen.getByTestId("add-dates-primary"));
    await screen.findByRole("button", { name: "Remove Dinner" });
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Remove Dinner" })).toBeNull());
    for (const b of within(screen.getByRole("group", { name: /^Christmas Day/ })).getAllByRole(
      "button"
    )) {
      expect((b as HTMLButtonElement).disabled).toBe(false);
    }
  });
  it("from a holiday already on special hours, saving the editor never removes that rule", async () => {
    keepSheetUp();
    const own = { ...EARLY_DINNER, id: "r1", startsOn: "2026-12-25", endsOn: "2026-12-25" };
    await renderTab({ ...STATE, config: fixtureConfig(own) });
    fireEvent.click(screen.getByRole("button", { name: /^(Plan|View) holidays$/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Decided/ }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Change Christmas Day, Fri, Dec 25" })
    );
    fireEvent.click(
      within(screen.getByRole("group", { name: /^Christmas Day/ })).getByRole("button", {
        name: "Closed",
      })
    );
    fireEvent.click(await screen.findByRole("button", { name: "Close Christmas Day" }));
    fireEvent.click(await screen.findByRole("radio", { name: "Special hours" }));
    fireEvent.click(screen.getByTestId("add-dates-primary"));
    fireEvent.click(await screen.findByRole("button", { name: "Remove Lunch" }));
    fireEvent.click(screen.getByRole("button", { name: "Save for this date" }));

    await waitFor(() => expect(fakeApi.availability.saveConfig).toHaveBeenCalledTimes(1));
    await screen.findByRole("button", { name: "Undo" });
    // The chain's mocked reads and saves settle in microtasks; give them several turns.
    for (let turn = 0; turn < 10; turn += 1) await act(async () => Promise.resolve());
    for (const [, body] of fakeApi.availability.saveConfig.mock.calls) {
      expect(body.changes.remove?.dateRules ?? []).not.toContain("r1");
    }
  });
});
