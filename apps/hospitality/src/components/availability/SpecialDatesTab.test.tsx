import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { AvailabilityConfigState, DateRule } from "@mbe/types";

vi.mock("../../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("./closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});
vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ user: { id: "auth0|me" } }) }));

import { fakeApi, flushPending } from "./closure-api-test-helpers.js";
import {
  NO_BOOKINGS,
  RULES,
  STATE,
  planHolidays,
  renderTab,
  setupSpecialDatesCase,
  stateWith,
  summary,
  venueId,
} from "./special-dates-tab-test-helpers.js";
import { DEMO_WEEK_CONFIG } from "../../utils/demo-week.fixture.js";

const { availability } = fakeApi;

/** The listing, the holiday line and its decisions. Same tab, real hooks, fake API client. */
describe("SpecialDatesTab", () => {
  setupSpecialDatesCase();

  it("lists closures with Sent, Rebooked and Unreachable counts", async () => {
    await renderTab();
    expect(screen.getByText("Closed for a private event.", { exact: false })).toBeTruthy();
    expect(screen.getByText("Sent 11 · Rebooked 1 · Unreachable 2")).toBeTruthy();
    expect(screen.getByText("Closed · Repeating")).toBeTruthy();
  });

  it("names a pause's channels and start time, and offers its removal (#8032)", async () => {
    const fromSix: DateRule = {
      id: "pause",
      kind: "closure",
      targetKind: "booking",
      bookingTypes: ["online"],
      startsOn: "2026-11-13",
      endsOn: null,
      window: { version: 1, from: 18 * 60, to: 2880 },
    };
    await renderTab(true, stateWith([fromSix]));
    expect(screen.getByText("Online booking paused · From 6:00 PM")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Remove closure for Fri, Nov 13 until reopened" })
    ).toBeTruthy();
  });

  it("names a marked dated pause as the banner does, and a dated online closure a pause only when marked", async () => {
    const dated: DateRule = {
      id: "dated",
      kind: "closure",
      targetKind: "booking",
      bookingTypes: ["online"],
      startsOn: "2026-12-30",
      endsOn: "2026-12-30",
    };
    const { unmount } = await renderTab(true, stateWith([{ ...dated, origin: "pause" }]));
    expect(screen.getByText("Online booking paused")).toBeTruthy();
    unmount();
    await renderTab(true, stateWith([dated]));
    expect(screen.getByText("Booking paused: Online")).toBeTruthy();
    expect(screen.queryByText("Online booking paused")).toBeNull();
  });

  it("names a venue closure from a time as closing early, without a Closed prefix (#9930)", async () => {
    const fromTen: DateRule = {
      id: "late",
      kind: "closure",
      targetKind: "venue",
      startsOn: "2026-12-24",
      endsOn: "2026-12-24",
      window: { version: 1, from: 22 * 60, to: 2880 },
    };
    await renderTab(true, stateWith([fromTen]));
    // Dec 24: the row names the holiday first.
    expect(screen.getByText("Christmas Eve · Closing early · 10:00 PM")).toBeTruthy();
  });

  it("names a section closure from a time as the section closing early (#9930)", async () => {
    const patio = {
      id: "patio",
      kind: "closure",
      targetKind: "tables",
      sectionId: "sec-patio",
      tableIds: ["t1"],
      startsOn: "2026-12-10",
      endsOn: "2026-12-10",
      window: { version: 1, from: 21 * 60, to: 2880 },
    } as DateRule;
    await renderTab(true, stateWith([patio]), {
      sectionNames: new Map([["sec-patio", "Patio"]]),
    });
    expect(screen.getByText("Patio closed · Closing early · 9:00 PM")).toBeTruthy();
  });

  it("names each closure row's buttons with its date", async () => {
    availability.listClosures.mockResolvedValue([summary("xmas"), summary("mondays")]);
    await renderTab();
    expect(screen.getByRole("button", { name: "Remove closure for Thu, Dec 24" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Remove closure for Tue, Jan 5 to Tue, Mar 30" })
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Call list for Thu, Dec 24" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Call list for Tue, Jan 5 to Tue, Mar 30" })
    ).toBeTruthy();
  });

  it("leaves Add special dates to the page header, so the list holds no second primary", async () => {
    await renderTab(true);
    expect(screen.queryByRole("button", { name: "Add special dates" })).toBeNull();
  });

  it("shows a Manager the coming holidays and a Host the same panel read-only", async () => {
    const { unmount } = await renderTab(true);
    planHolidays();
    const panel = screen.getByRole("region", { name: "Upcoming holidays" });
    // Dec 24 is already closed, so it is decided; the first five undecided show.
    expect(
      within(panel)
        .getAllByRole("listitem")
        .filter((li) => within(li).queryByRole("group"))
        .slice(0, 4)
        .map((li) => li.firstChild?.textContent)
    ).toEqual(["Christmas Day", "New Year’s Eve", "New Year’s Day", "Valentine’s Day"]);
    expect(within(panel).getByRole("button", { name: "Decided (1)" })).toBeTruthy();
    unmount();

    await renderTab(false);
    planHolidays();
    const host = screen.getByRole("region", { name: "Upcoming holidays" });
    expect(within(host).queryByRole("group")).toBeNull();
    expect(within(host).getAllByText("Not decided").length).toBeGreaterThan(0);
  });

  const closedOn = (group: string) =>
    fireEvent.click(
      within(screen.getByRole("group", { name: group })).getByRole("button", { name: "Closed" })
    );
  const saved = (version = 8) => ({ version, results: [] });

  it("Closed on a holiday saves it straight through the closure path when no booking is affected", async () => {
    availability.createClosures.mockResolvedValue({
      version: 8,
      results: [
        {
          ruleId: "r",
          version: 8,
          changeId: "c",
          outcomes: { cancel: 0, move: 0, keep_notify: 0, keep_silent: 0 },
        },
      ],
    });
    await renderTab(true);
    planHolidays();
    closedOn("Christmas Day, Fri, Dec 25");

    await waitFor(() => expect(availability.createClosures).toHaveBeenCalledTimes(1));
    expect(availability.createClosures.mock.calls[0]![0]).toBe(venueId);
    expect(availability.createClosures.mock.calls[0]![1].items[0].rule).toMatchObject({
      kind: "closure",
      targetKind: "venue",
      startsOn: "2026-12-25",
      endsOn: "2026-12-25",
    });
    expect(await screen.findByText("Closed on Christmas Day, Fri, Dec 25")).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Add special dates" })).toBeNull();
  });

  it("Closed with bookings affected shows the sheet's one question first", async () => {
    availability.getClosureImpact.mockResolvedValue({
      reservations: 1,
      covers: 2,
      depositsHeld: 0,
      groups: [
        {
          groupKey: "2026-12-25:closed",
          date: "2026-12-25",
          kind: "closed",
          covers: 2,
          depositsHeld: 0,
          reservations: [
            {
              id: "b1",
              startTime: "2026-12-25T17:30:00Z",
              endTime: "2026-12-25T19:00:00Z",
              partySize: 2,
              guestName: "Guest One",
              deposit: null,
              runsIntoClosure: false,
            },
          ],
        },
      ],
    });
    await renderTab(true);
    planHolidays();
    closedOn("Christmas Day, Fri, Dec 25");
    const sheet = await screen.findByRole("dialog", { name: "Add special dates" });
    expect(within(sheet).getByRole("radiogroup", { name: /What should happen/ })).toBeTruthy();
    await flushPending();
    expect(availability.createClosures).not.toHaveBeenCalled();
  });

  it("Close these 3 closes the usually-closed holidays still undecided in one save", async () => {
    // From Dec 1 the twelve months hold Christmas Day, New Year's Day and next year's Thanksgiving.
    availability.createClosures.mockResolvedValue(saved());
    await renderTab(true);
    planHolidays();
    fireEvent.click(screen.getByRole("button", { name: "Close these 3" }));
    // It asks first, and nothing is written until it is confirmed.
    const ask = await screen.findByRole("dialog", { name: "Close these 3 dates?" });
    await flushPending();
    expect(availability.createClosures).not.toHaveBeenCalled();
    fireEvent.click(within(ask).getByRole("button", { name: "Close 3 dates" }));

    await waitFor(() => expect(availability.createClosures).toHaveBeenCalledTimes(1));
    expect(
      availability.createClosures.mock.calls[0]![1].items.map(
        (i: { rule: DateRule }) => i.rule.startsOn
      )
    ).toEqual(["2026-12-25", "2027-01-01", "2027-11-25"]);
    expect(
      await screen.findByText("Closed on Christmas Day, New Year’s Day, and Thanksgiving")
    ).toBeTruthy();
    expect(availability.setHolidayDecision).not.toHaveBeenCalled();
  });

  it("blocks a second Closed press while the first holiday's closure is in flight, then closes the second as its own", async () => {
    let finish: (value: unknown) => void = () => undefined;
    availability.getClosureImpact.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    availability.createClosures.mockResolvedValue(saved());
    await renderTab(true);
    planHolidays();
    const closed = (name: string) =>
      within(screen.getByRole("group", { name })).getByRole("button", { name: "Closed" });
    fireEvent.click(closed("Christmas Day, Fri, Dec 25"));
    await waitFor(() => expect(availability.getClosureImpact).toHaveBeenCalledTimes(1));
    expect(closed("Christmas Day, Fri, Dec 25")).toBeDisabled();
    expect(closed("New Year’s Eve, Thu, Dec 31")).toBeDisabled();
    fireEvent.click(closed("New Year’s Eve, Thu, Dec 31"));
    await flushPending();
    expect(availability.getClosureImpact).toHaveBeenCalledTimes(1);

    finish(NO_BOOKINGS);
    await waitFor(() => expect(availability.createClosures).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(closed("New Year’s Eve, Thu, Dec 31")).toBeEnabled());

    fireEvent.click(closed("New Year’s Eve, Thu, Dec 31"));
    await waitFor(() => expect(availability.createClosures).toHaveBeenCalledTimes(2));
    const dateOf = (call: number) =>
      availability.createClosures.mock.calls[call]![1].items[0].rule.startsOn;
    expect(dateOf(0)).toBe("2026-12-25");
    expect(dateOf(1)).toBe("2026-12-31");
  });

  it("Special hours… opens the day editor on that date, not the Add special dates sheet", async () => {
    await renderTab(true);
    planHolidays();
    fireEvent.click(
      within(screen.getByRole("group", { name: "Christmas Day, Fri, Dec 25" })).getByRole(
        "button",
        { name: "Special hours…" }
      )
    );
    expect(screen.queryByRole("dialog", { name: "Add special dates" })).toBeNull();
    // No regular week here: the editor opens with nothing to edit but a service to add.
    expect(screen.getByRole("combobox", { name: "Add service" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "You’re changing" })).toBeTruthy();
  });

  it("starts a Special hours… edit from the weekday's usual hours", async () => {
    await renderTab(true, {
      ...STATE,
      config: { ...DEMO_WEEK_CONFIG, dateRules: RULES },
    } as AvailabilityConfigState);
    planHolidays();
    fireEvent.click(
      within(screen.getByRole("group", { name: "Valentine’s Day, Sun, Feb 14" })).getByRole(
        "button",
        { name: "Special hours…" }
      )
    );
    // Valentine's Day is a Sunday: the editor starts from Sunday's Brunch and Dinner.
    expect(screen.getAllByLabelText("Closes").map((c) => (c as HTMLInputElement).value)).toEqual([
      "2:00 PM",
      "11:00 PM",
    ]);
  });

  const openAsUsual = {
    serviceDate: "2026-12-24",
    decision: "open_as_usual",
    createdAt: "2026-12-01T00:00:00Z",
  };

  it("Open as usual saves the decision for the date", async () => {
    availability.setHolidayDecision.mockResolvedValue(openAsUsual);
    await renderTab(true);
    planHolidays();
    fireEvent.click(
      within(screen.getByRole("group", { name: "Valentine’s Day, Sun, Feb 14" })).getByRole(
        "button",
        { name: "Open as usual" }
      )
    );
    await waitFor(() =>
      expect(availability.setHolidayDecision).toHaveBeenCalledWith(
        venueId,
        "2027-02-14",
        "open_as_usual"
      )
    );
    expect(await screen.findByText("Valentine’s Day: open as usual")).toBeTruthy();
  });

  const changeChristmasEve = () => {
    planHolidays();
    const panel = screen.getByRole("region", { name: "Upcoming holidays" });
    fireEvent.click(within(panel).getByRole("button", { name: "Decided (1)" }));
    fireEvent.click(
      within(panel).getByRole("button", { name: "Change Christmas Eve, Thu, Dec 24" })
    );
    fireEvent.click(
      within(screen.getByRole("group", { name: "Christmas Eve, Thu, Dec 24" })).getByRole(
        "button",
        { name: "Open as usual" }
      )
    );
  };

  it("changing a closed holiday to Open as usual reopens the closure, then writes the decision", async () => {
    availability.setHolidayDecision.mockResolvedValue(openAsUsual);
    await renderTab(true);
    changeChristmasEve();

    // The closure's own Reopen dialog comes first; the decision waits for it.
    const dialog = await screen.findByRole("dialog");
    await flushPending();
    expect(availability.setHolidayDecision).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: /^Reopen/ }));
    await waitFor(() => expect(availability.reopenClosure).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(availability.setHolidayDecision).toHaveBeenCalledWith(
        venueId,
        "2026-12-24",
        "open_as_usual"
      )
    );
  });

  it("leaves the decision unwritten when the Reopen dialog is cancelled", async () => {
    await renderTab(true);
    changeChristmasEve();
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /^Keep/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await flushPending();
    expect(availability.setHolidayDecision).not.toHaveBeenCalled();
    expect(availability.reopenClosure).not.toHaveBeenCalled();
  });
});
