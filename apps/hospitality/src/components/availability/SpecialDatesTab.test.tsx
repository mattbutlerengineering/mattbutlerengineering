import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { axe } from "vitest-axe";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import type {
  AvailabilityConfigState,
  ClosureCallListEntry,
  ClosureSummary,
  DateRule,
} from "@mbe/types";

const summaries = vi.hoisted(() => ({ value: [] as ClosureSummary[] }));
/** `GET /closures` failing: `error` set, and the data (if any) is stale. */
const summaryQuery = vi.hoisted(() => ({
  error: null as unknown,
  data: undefined as unknown,
  /** The counts are on their way (a first read, or the refetch after an error). */
  loading: false,
  refetch: vi.fn(),
}));
const callList = vi.hoisted(() => ({ value: [] as ClosureCallListEntry[] }));
const reopen = vi.hoisted(() => vi.fn());
const retry = vi.hoisted(() => vi.fn());
const saveConfig = vi.hoisted(() => vi.fn());
const previewImpact = vi.hoisted(() => vi.fn());
const createClosure = vi.hoisted(() => vi.fn());
const holidayDecisions = vi.hoisted(() => ({ value: [] as unknown[] }));
const setDecision = vi.hoisted(() => vi.fn());
const clearDecision = vi.hoisted(() => vi.fn());

// The sheet's chat reads the session; signed out, it renders no chat.
vi.mock("@mbe/auth/react", () => ({
  useAuth: () => ({ isAuthenticated: false, accessToken: null }),
}));

vi.mock("../../hooks/useClosures.js", () => ({
  useClosureSummaries: () => ({
    data: summaryQuery.error || summaryQuery.loading ? summaryQuery.data : summaries.value,
    isLoading: summaryQuery.loading,
    error: summaryQuery.error,
    refetch: summaryQuery.refetch,
  }),
  useClosureCallList: () => ({ data: callList.value, isLoading: false, error: null }),
  useReopenClosure: () => ({ mutateAsync: reopen, isPending: false }),
  useRetryClosureRefunds: () => ({ mutateAsync: retry, isPending: false }),
  usePreviewClosureImpact: () => ({ mutateAsync: previewImpact, isPending: false }),
  useCreateClosure: () => ({ mutateAsync: createClosure, isPending: false }),
  // Add special date (opened from Upcoming holidays) previews and saves several dates at once.
  usePreviewClosureImpacts: () => ({ mutateAsync: previewImpact, isPending: false }),
  useCreateClosures: () => ({ mutateAsync: createClosure, isPending: false }),
}));
const revertChange = vi.hoisted(() => vi.fn());
vi.mock("../../hooks/useRefreshAvailability.js", () => ({ useRefreshAvailability: () => vi.fn() }));

vi.mock("../../hooks/useAvailability.js", () => ({
  useSaveAvailabilityConfig: () => ({ mutateAsync: saveConfig, isPending: false }),
  useRevertAvailabilityChange: () => ({ mutateAsync: revertChange, isPending: false }),
}));
vi.mock("../../hooks/useHolidayDecisions.js", () => ({
  useHolidayDecisions: () => ({
    data: holidayDecisions.value,
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  }),
  useSetHolidayDecision: () => ({ mutateAsync: setDecision, isPending: false }),
  useClearHolidayDecision: () => ({ mutateAsync: clearDecision, isPending: false }),
}));
vi.mock("../../hooks/useApiClient.js", () => ({
  useApiClient: () => ({ availability: { getConfig: vi.fn() } }),
}));
vi.mock("./AvailabilityGuestPreview.js", () => ({
  AvailabilityGuestPreview: () => <div data-testid="guest-preview" />,
}));
vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => ({
    selectedVenue: { id: "venue-1", ianaTimezone: "America/Los_Angeles", currencyCode: "USD" },
  }),
}));

import { VenueContext, type VenueContextValue } from "../../contexts/venue-context-object.js";
import { DEMO_WEEK_CONFIG } from "../../utils/demo-week.fixture.js";
import { SpecialDatesTab } from "./SpecialDatesTab.js";
import { EARLY_DINNER, fixtureConfig } from "./resolved-day-fixtures.js";

const summary = (ruleId: string, over: Partial<ClosureSummary> = {}): ClosureSummary => ({
  ruleId,
  total: 14,
  cancelled: 14,
  sent: 11,
  rebooked: 1,
  unreachable: 2,
  refundFailed: 0,
  refundFailures: [],
  refundPending: 0,
  ...over,
});

const RULES = [
  {
    id: "xmas",
    kind: "closure",
    targetKind: "venue",
    startsOn: "2026-12-24",
    endsOn: "2026-12-24",
    guestMessage: "Closed for a private event.",
  },
  {
    id: "mondays",
    kind: "closure",
    targetKind: "venue",
    startsOn: "2027-01-05",
    endsOn: "2027-03-30",
    repeat: { version: 1, weekdays: [1] },
  },
] as DateRule[];

const STATE = {
  version: 7,
  config: {
    schedules: [],
    venueServices: [],
    scheduleServices: [],
    assignments: [],
    dateRules: RULES,
  },
} as unknown as AvailabilityConfigState;

/** `useVenueFormat` reads this context, so times are on the venue clock in any test zone. */
const VENUE = {
  selectedVenue: { id: "venue-1", ianaTimezone: "America/Los_Angeles", currencyCode: "USD" },
} as VenueContextValue;

function tabElement(isManager = true, state: AvailabilityConfigState = STATE) {
  return (
    <VenueContext.Provider value={VENUE}>
      <ToastProvider>
        <main>
          <SpecialDatesTab
            venueId="venue-1"
            state={state}
            timezone="America/Los_Angeles"
            today="2026-12-01"
            onStale={vi.fn()}
            isManager={isManager}
          />
        </main>
      </ToastProvider>
    </VenueContext.Provider>
  );
}

function renderTab(isManager = true, state: AvailabilityConfigState = STATE) {
  return render(tabElement(isManager, state));
}

/** Answer the "which dates" question that Edit asks on a range or repeating special-hours row. */
function pickScope(choice: string) {
  const dialog = screen.getByRole("dialog", { name: "Edit special hours" });
  fireEvent.click(within(dialog).getByRole("radio", { name: choice }));
  fireEvent.click(within(dialog).getByRole("button", { name: "Continue" }));
}

/** The filter is one select: open it and pick an option. */
function pickFilter(name: string) {
  fireEvent.click(screen.getByRole("combobox", { name: "Filter special dates" }));
  fireEvent.click(screen.getByRole("option", { name }));
}

/** The holidays start as one line under the venue's own dates; this opens them in place. */
function planHolidays() {
  fireEvent.click(screen.getByRole("button", { name: /^(Plan|View) holidays$/ }));
}

// jsdom has no scrollIntoView; the Select's listbox calls it when it opens. Restored after each.
const originalScrollIntoView = window.HTMLElement.prototype.scrollIntoView;
beforeEach(() => {
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  window.HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
});

describe("SpecialDatesTab", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    summaryQuery.error = null;
    summaryQuery.data = undefined;
    summaryQuery.loading = false;
    summaries.value = [summary("xmas")];
    callList.value = [];
    reopen.mockResolvedValue({ version: 6, changeId: "c" });
    retry.mockResolvedValue({ enqueued: 1 });
  });

  it("lists closures with Sent, Rebooked and Unreachable counts", () => {
    renderTab();
    expect(screen.getByText("Closed for a private event.", { exact: false })).toBeTruthy();
    expect(screen.getByText("Sent 11 · Rebooked 1 · Unreachable 2")).toBeTruthy();
    expect(screen.getByText("Closed · Repeating")).toBeTruthy();
  });

  it("names a pause's channels and start time, and offers its removal (#8032)", () => {
    const fromSix: DateRule = {
      id: "pause",
      kind: "closure",
      targetKind: "booking",
      bookingTypes: ["online"],
      startsOn: "2026-11-13",
      endsOn: null,
      window: { version: 1, from: 18 * 60, to: 2880 },
    };
    renderTab(true, {
      ...STATE,
      config: { ...STATE.config, dateRules: [fromSix] },
    });
    expect(screen.getByText("Online booking paused · From 6:00 PM")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Remove closure for Fri, Nov 13 until reopened" })
    ).toBeTruthy();
  });

  it("names a marked dated pause as the banner does, and a dated online closure a pause only when marked", () => {
    const dated: DateRule = {
      id: "dated",
      kind: "closure",
      targetKind: "booking",
      bookingTypes: ["online"],
      startsOn: "2026-12-30",
      endsOn: "2026-12-30",
    };
    const { unmount } = renderTab(true, {
      ...STATE,
      config: { ...STATE.config, dateRules: [{ ...dated, origin: "pause" }] },
    });
    expect(screen.getByText("Online booking paused")).toBeTruthy();
    unmount();
    renderTab(true, { ...STATE, config: { ...STATE.config, dateRules: [dated] } });
    expect(screen.getByText("Booking paused: Online")).toBeTruthy();
    expect(screen.queryByText("Online booking paused")).toBeNull();
  });

  it("names a venue closure from a time as closing early, without a Closed prefix (#9930)", () => {
    const fromTen: DateRule = {
      id: "late",
      kind: "closure",
      targetKind: "venue",
      startsOn: "2026-12-24",
      endsOn: "2026-12-24",
      window: { version: 1, from: 22 * 60, to: 2880 },
    };
    renderTab(true, { ...STATE, config: { ...STATE.config, dateRules: [fromTen] } });
    // Dec 24: the row names the holiday first.
    expect(screen.getByText("Christmas Eve · Closing early · 10:00 PM")).toBeTruthy();
  });

  it("names a section closure from a time as the section closing early (#9930)", () => {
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
    render(
      <VenueContext.Provider value={VENUE}>
        <ToastProvider>
          <main>
            <SpecialDatesTab
              venueId="venue-1"
              state={{ ...STATE, config: { ...STATE.config, dateRules: [patio] } }}
              timezone="America/Los_Angeles"
              today="2026-12-01"
              onStale={vi.fn()}
              isManager
              sectionNames={new Map([["sec-patio", "Patio"]])}
            />
          </main>
        </ToastProvider>
      </VenueContext.Provider>
    );
    expect(screen.getByText("Patio closed · Closing early · 9:00 PM")).toBeTruthy();
  });

  it("names each closure row's buttons with its date", () => {
    summaries.value = [summary("xmas"), summary("mondays")];
    renderTab();
    expect(screen.getByRole("button", { name: "Remove closure for Thu, Dec 24" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Remove closure for Tue, Jan 5 to Tue, Mar 30" })
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Call list for Thu, Dec 24" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Call list for Tue, Jan 5 to Tue, Mar 30" })
    ).toBeTruthy();
  });

  it("leaves Add special dates to the page header, so the list holds no second primary", () => {
    renderTab(true);
    expect(screen.queryByRole("button", { name: "Add special dates" })).toBeNull();
  });

  it("shows a Manager the coming holidays and a Host the same panel read-only", () => {
    const { unmount } = renderTab(true);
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

    renderTab(false);
    planHolidays();
    const host = screen.getByRole("region", { name: "Upcoming holidays" });
    expect(within(host).queryByRole("group")).toBeNull();
    expect(within(host).getAllByText("Not decided").length).toBeGreaterThan(0);
  });

  it("Closed on a holiday saves it straight through the closure path when no booking is affected", async () => {
    previewImpact.mockResolvedValue([{ reservations: 0, covers: 0, depositsHeld: 0, groups: [] }]);
    createClosure.mockResolvedValue({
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
    renderTab(true);
    planHolidays();
    fireEvent.click(
      within(screen.getByRole("group", { name: "Christmas Day, Fri, Dec 25" })).getByRole(
        "button",
        {
          name: "Closed",
        }
      )
    );

    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(1));
    expect(createClosure.mock.calls[0]![0].body.items[0].rule).toMatchObject({
      kind: "closure",
      targetKind: "venue",
      startsOn: "2026-12-25",
      endsOn: "2026-12-25",
    });
    expect(await screen.findByText("Closed on Christmas Day, Fri, Dec 25")).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Add special dates" })).toBeNull();
  });

  it("Closed with bookings affected shows the sheet's one question first", async () => {
    previewImpact.mockResolvedValue([
      {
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
      },
    ]);
    renderTab(true);
    planHolidays();
    fireEvent.click(
      within(screen.getByRole("group", { name: "Christmas Day, Fri, Dec 25" })).getByRole(
        "button",
        {
          name: "Closed",
        }
      )
    );
    const sheet = await screen.findByRole("dialog", { name: "Add special dates" });
    expect(within(sheet).getByRole("radiogroup", { name: /What should happen/ })).toBeTruthy();
    expect(createClosure).not.toHaveBeenCalled();
  });

  it("Close these 3 closes the usually-closed holidays still undecided in one save", async () => {
    // From Dec 1 the twelve months hold Christmas Day, New Year's Day and next year's Thanksgiving.
    previewImpact.mockResolvedValue(
      Array.from({ length: 3 }, () => ({ reservations: 0, covers: 0, depositsHeld: 0, groups: [] }))
    );
    createClosure.mockResolvedValue({ version: 8, results: [] });
    renderTab(true);
    planHolidays();
    fireEvent.click(screen.getByRole("button", { name: "Close these 3" }));
    // It asks first, and nothing is written until it is confirmed.
    expect(createClosure).not.toHaveBeenCalled();
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Close these 3 dates?" })).getByRole("button", {
        name: "Close 3 dates",
      })
    );

    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(1));
    expect(
      createClosure.mock.calls[0]![0].body.items.map((i: { rule: DateRule }) => i.rule.startsOn)
    ).toEqual(["2026-12-25", "2027-01-01", "2027-11-25"]);
    expect(
      await screen.findByText("Closed on Christmas Day, New Year’s Day, and Thanksgiving")
    ).toBeTruthy();
    expect(setDecision).not.toHaveBeenCalled();
  });

  it("blocks a second Closed press while the first holiday's closure is in flight, then closes the second as its own", async () => {
    let finish: (value: unknown[]) => void = () => undefined;
    const promise = new Promise<unknown[]>((resolve) => {
      finish = resolve;
    });
    previewImpact.mockReturnValueOnce(promise);
    createClosure.mockResolvedValue({ version: 8, results: [] });
    renderTab(true);
    planHolidays();
    const closed = (name: string) =>
      within(screen.getByRole("group", { name })).getByRole("button", { name: "Closed" });
    fireEvent.click(closed("Christmas Day, Fri, Dec 25"));
    expect(closed("Christmas Day, Fri, Dec 25")).toBeDisabled();
    expect(closed("New Year’s Eve, Thu, Dec 31")).toBeDisabled();
    fireEvent.click(closed("New Year’s Eve, Thu, Dec 31"));
    expect(previewImpact).toHaveBeenCalledTimes(1);

    finish([{ reservations: 0, covers: 0, depositsHeld: 0, groups: [] }]);
    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(closed("New Year’s Eve, Thu, Dec 31")).toBeEnabled());

    previewImpact.mockResolvedValue([{ reservations: 0, covers: 0, depositsHeld: 0, groups: [] }]);
    fireEvent.click(closed("New Year’s Eve, Thu, Dec 31"));
    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(2));
    expect(createClosure.mock.calls[0]![0].body.items[0].rule.startsOn).toBe("2026-12-25");
    expect(createClosure.mock.calls[1]![0].body.items[0].rule.startsOn).toBe("2026-12-31");
  });
  it("Special hours… opens the day editor on that date, not the Add special dates sheet", () => {
    renderTab(true);
    planHolidays();
    fireEvent.click(
      within(screen.getByRole("group", { name: "Christmas Day, Fri, Dec 25" })).getByRole(
        "button",
        {
          name: "Special hours…",
        }
      )
    );
    expect(screen.queryByRole("dialog", { name: "Add special dates" })).toBeNull();
    // No regular week here: the editor opens with nothing to edit but a service to add.
    expect(screen.getByRole("combobox", { name: "Add service" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "You’re changing" })).toBeTruthy();
  });

  it("starts a Special hours… edit from the weekday's usual hours", () => {
    renderTab(true, {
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

  it("Open as usual saves the decision for the date", async () => {
    setDecision.mockResolvedValue({
      serviceDate: "2026-12-24",
      decision: "open_as_usual",
      createdAt: "2026-12-01T00:00:00Z",
    });
    renderTab(true);
    planHolidays();
    fireEvent.click(
      within(screen.getByRole("group", { name: "Valentine’s Day, Sun, Feb 14" })).getByRole(
        "button",
        { name: "Open as usual" }
      )
    );
    await waitFor(() =>
      expect(setDecision).toHaveBeenCalledWith({
        venueId: "venue-1",
        serviceDate: "2027-02-14",
        decision: "open_as_usual",
      })
    );
    expect(await screen.findByText("Valentine’s Day: open as usual")).toBeTruthy();
  });

  it("changing a closed holiday to Open as usual reopens the closure, then writes the decision", async () => {
    setDecision.mockResolvedValue({
      serviceDate: "2026-12-24",
      decision: "open_as_usual",
      createdAt: "2026-12-01T00:00:00Z",
    });
    renderTab(true);
    planHolidays();
    const panel = screen.getByRole("region", { name: "Upcoming holidays" });
    fireEvent.click(within(panel).getByRole("button", { name: "Decided (1)" }));
    fireEvent.click(
      within(panel).getByRole("button", { name: "Change Christmas Eve, Thu, Dec 24" })
    );
    fireEvent.click(
      within(screen.getByRole("group", { name: "Christmas Eve, Thu, Dec 24" })).getByRole(
        "button",
        {
          name: "Open as usual",
        }
      )
    );

    // The closure's own Reopen dialog comes first; the decision waits for it.
    const dialog = await screen.findByRole("dialog");
    expect(setDecision).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: /^Reopen/ }));
    await waitFor(() => expect(reopen).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(setDecision).toHaveBeenCalledWith({
        venueId: "venue-1",
        serviceDate: "2026-12-24",
        decision: "open_as_usual",
      })
    );
  });

  it("leaves the decision unwritten when the Reopen dialog is cancelled", async () => {
    renderTab(true);
    planHolidays();
    const panel = screen.getByRole("region", { name: "Upcoming holidays" });
    fireEvent.click(within(panel).getByRole("button", { name: "Decided (1)" }));
    fireEvent.click(
      within(panel).getByRole("button", { name: "Change Christmas Eve, Thu, Dec 24" })
    );
    fireEvent.click(
      within(screen.getByRole("group", { name: "Christmas Eve, Thu, Dec 24" })).getByRole(
        "button",
        {
          name: "Open as usual",
        }
      )
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /^Keep/ }));
    expect(setDecision).not.toHaveBeenCalled();
    expect(reopen).not.toHaveBeenCalled();
  });

  it("skips one date of a repeating closure and leaves the series alone", async () => {
    saveConfig.mockResolvedValue({ version: 8, changeId: "c" });
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: "Edit dates…" }));

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("radio", { name: /^This and following from/ })).toBeTruthy();
    expect(within(dialog).getByRole("radio", { name: "All dates" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Skip this date" }));

    await waitFor(() => expect(saveConfig).toHaveBeenCalledTimes(1));
    const { body } = saveConfig.mock.calls[0]![0];
    expect(body.expectedVersion).toBe(7);
    expect(body.changes.remove).toEqual({});
    expect(body.changes.upsert.dateRules).toHaveLength(1);
    expect(body.changes.upsert.dateRules[0]).toMatchObject({
      kind: "skip",
      seriesId: "mondays",
      startsOn: "2027-01-11",
      endsOn: "2027-01-11",
    });
  });

  it("refuses to skip a date that is already skipped, or to edit one that has its own change", () => {
    const skip = {
      id: "skip-1",
      kind: "skip",
      targetKind: "venue",
      startsOn: "2027-01-11",
      endsOn: "2027-01-11",
      seriesId: "mondays",
    } as DateRule;
    const state = {
      ...STATE,
      config: { ...STATE.config, dateRules: [...RULES, skip] },
    } as AvailabilityConfigState;
    renderTab(true, state);
    expect(screen.getByText(/Skipped/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit dates…" }));
    const dialog = screen.getByRole("dialog");

    fireEvent.click(within(dialog).getByRole("button", { name: "Skip this date" }));
    expect(within(dialog).getByText("This date is already skipped.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Edit this date…" }));
    expect(screen.getByRole("dialog", { name: "Edit dates" })).toBeTruthy();
    expect(saveConfig).not.toHaveBeenCalled();
  });

  describe("restoring a skipped date", () => {
    const skip = {
      id: "skip-1",
      kind: "skip",
      targetKind: "venue",
      startsOn: "2027-01-11",
      endsOn: "2027-01-11",
      seriesId: "mondays",
    } as DateRule;
    const skipped = {
      ...STATE,
      config: { ...STATE.config, dateRules: [...RULES, skip] },
    } as AvailabilityConfigState;

    it("removes the skip row from the series row, against the loaded version", async () => {
      saveConfig.mockResolvedValue({ version: 8, changeId: "c" });
      renderTab(true, skipped);
      fireEvent.click(screen.getByRole("button", { name: "Restore Mon, Jan 11" }));

      await waitFor(() => expect(saveConfig).toHaveBeenCalledTimes(1));
      const { body } = saveConfig.mock.calls[0]![0];
      expect(body.expectedVersion).toBe(7);
      expect(body.changes).toEqual({ upsert: {}, remove: { dateRules: ["skip-1"] } });
      expect(
        await screen.findByText("Mon, Jan 11 restored. The series closes it again.")
      ).toBeTruthy();
    });

    it("offers Undo of the restore, reverting that change (ux.md F-SER 4)", async () => {
      saveConfig.mockResolvedValue({ version: 8, changeId: "chg-8" });
      revertChange.mockResolvedValue({ version: 9, changeId: "chg-9" });
      renderTab(true, skipped);
      fireEvent.click(screen.getByRole("button", { name: "Restore Mon, Jan 11" }));

      fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
      await waitFor(() =>
        expect(revertChange).toHaveBeenCalledWith({
          venueId: "venue-1",
          changeId: "chg-8",
          expectedVersion: 8,
        })
      );
    });

    it("offers Undo of a skip made from the Edit dates dialog", async () => {
      saveConfig.mockResolvedValue({ version: 8, changeId: "chg-8" });
      revertChange.mockResolvedValue({ version: 9, changeId: "chg-9" });
      renderTab(true);
      fireEvent.click(screen.getByRole("button", { name: "Edit dates…" }));
      const dialog = screen.getByRole("dialog");
      fireEvent.click(within(dialog).getByRole("button", { name: "Skip this date" }));

      fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
      await waitFor(() =>
        expect(revertChange).toHaveBeenCalledWith({
          venueId: "venue-1",
          changeId: "chg-8",
          expectedVersion: 8,
        })
      );
    });

    it("offers Undo of a restore made from the Edit dates dialog", async () => {
      saveConfig.mockResolvedValue({ version: 8, changeId: "chg-8" });
      renderTab(true, skipped);
      fireEvent.click(screen.getByRole("button", { name: "Edit dates…" }));
      const dialog = screen.getByRole("dialog");
      fireEvent.click(within(dialog).getByRole("button", { name: "Skip this date" }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Restore this date" }));

      expect(await screen.findByRole("button", { name: "Undo" })).toBeTruthy();
    });

    it("is offered in the Edit dates dialog when the date is already skipped", async () => {
      saveConfig.mockResolvedValue({ version: 8, changeId: "c" });
      renderTab(true, skipped);
      fireEvent.click(screen.getByRole("button", { name: "Edit dates…" }));
      const dialog = screen.getByRole("dialog");
      fireEvent.click(within(dialog).getByRole("button", { name: "Skip this date" }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Restore this date" }));

      await waitFor(() => expect(saveConfig).toHaveBeenCalledTimes(1));
      expect(saveConfig.mock.calls[0]![0].body.changes.remove).toEqual({ dateRules: ["skip-1"] });
    });

    it("shows the stranded refusal and restores nothing", async () => {
      saveConfig.mockRejectedValue({
        problemDetails: {
          type: "about:blank",
          title: "Conflict",
          status: 409,
          detail: "x",
          code: "stranded-bookings",
          reservations: [
            { id: "r1", startTime: "2027-01-11T18:00:00Z", partySize: 2, reason: "closed" },
          ],
        },
      });
      renderTab(true, skipped);
      fireEvent.click(screen.getByRole("button", { name: "Restore Mon, Jan 11" }));

      expect(await screen.findByText(/would be left without service/)).toBeTruthy();
      expect(screen.queryByText(/restored/)).toBeNull();
    });

    it("drops the skipped-date alert when the date changes, so a one-date edit is never deleted", () => {
      const oneDateEdit = {
        id: "edit-1",
        kind: "closure",
        targetKind: "venue",
        startsOn: "2027-01-18",
        endsOn: "2027-01-18",
        seriesId: "mondays",
      } as DateRule;
      const both = {
        ...STATE,
        config: { ...STATE.config, dateRules: [...RULES, skip, oneDateEdit] },
      } as AvailabilityConfigState;
      renderTab(true, both);
      fireEvent.click(screen.getByRole("button", { name: "Edit dates…" }));
      const dialog = screen.getByRole("dialog");
      fireEvent.click(within(dialog).getByRole("button", { name: "Skip this date" }));
      expect(within(dialog).getByRole("button", { name: "Restore this date" })).toBeTruthy();

      fireEvent.click(within(dialog).getByRole("combobox"));
      fireEvent.click(document.querySelector('[data-date="2027-01-18"]')!);

      expect(within(dialog).queryByRole("button", { name: "Restore this date" })).toBeNull();
      expect(within(dialog).queryByText("This date is already skipped.")).toBeNull();
      expect(saveConfig).not.toHaveBeenCalled();
    });

    it("is hidden from a Host", () => {
      renderTab(false, skipped);
      expect(screen.queryByRole("button", { name: /Restore/ })).toBeNull();
    });
  });

  describe("special-hours rows", () => {
    const hours = {
      id: "nye",
      kind: "special_hours",
      targetKind: "venue",
      startsOn: "2026-12-31",
      endsOn: "2026-12-31",
      payload: { version: 1, services: [] },
    } as unknown as DateRule;
    const withHours = {
      ...STATE,
      config: { ...STATE.config, dateRules: [...RULES, hours] },
    } as AvailabilityConfigState;

    const removeHours = () => {
      fireEvent.click(screen.getByRole("button", { name: "Remove special hours for Thu, Dec 31" }));
      const dialog = screen.getByRole("alertdialog");
      fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    };

    it("removes through the config save and offers Undo of that change", async () => {
      saveConfig.mockResolvedValue({ version: 8, changeId: "chg-8" });
      revertChange.mockResolvedValue({ version: 9, changeId: "chg-9" });
      renderTab(true, withHours);
      removeHours();

      await waitFor(() => expect(saveConfig).toHaveBeenCalledTimes(1));
      const { body } = saveConfig.mock.calls[0]![0];
      expect(body.expectedVersion).toBe(7);
      expect(body.changes).toEqual({ upsert: {}, remove: { dateRules: ["nye"] } });

      fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
      await waitFor(() =>
        expect(revertChange).toHaveBeenCalledWith({
          venueId: "venue-1",
          changeId: "chg-8",
          expectedVersion: 8,
        })
      );
    });

    it("refuses a removal that would strand bookings, with no Undo and no cancels", async () => {
      saveConfig.mockRejectedValue({
        problemDetails: {
          type: "about:blank",
          title: "Conflict",
          status: 409,
          detail: "x",
          code: "stranded-bookings",
          reservations: [
            { id: "r1", startTime: "2026-12-31T18:00:00Z", partySize: 2, reason: "closed" },
          ],
        },
      });
      renderTab(true, withHours);
      removeHours();

      expect(await screen.findByText(/would be left without service/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    });

    it("shows one range per service, so a gap between services stays visible", () => {
      const service = (opensAt: number, closesAt: number) => ({
        venueServiceId: "vs",
        opensAt,
        lastSeatingAt: closesAt - 60,
        closesAt,
        seating: "regular",
        bookingTypes: ["online"],
      });
      const dinner = {
        ...hours,
        payload: { version: 1, services: [service(1080, 1500), service(660, 900)] },
        // Listed out of order: the row still reads earliest first.
      } as unknown as DateRule;
      renderTab(true, {
        ...STATE,
        config: { ...STATE.config, dateRules: [dinner] },
      } as AvailabilityConfigState);
      expect(
        screen.getByText(
          "New Year’s Eve · Special hours · 11:00 AM – 3:00 PM, 6:00 PM – 1:00 AM (next day)"
        )
      ).toBeTruthy();
    });

    it("edits the hours in the day editor", () => {
      renderTab(true, withHours);
      fireEvent.click(screen.getByRole("button", { name: "Edit hours for Thu, Dec 31" }));
      expect(screen.getByRole("dialog", { name: /Thursday, December 31/ })).toBeTruthy();
    });

    describe("rows that cover more than one date", () => {
      const rangeRule = {
        id: "holidays",
        kind: "special_hours",
        targetKind: "venue",
        startsOn: "2026-12-20",
        endsOn: "2027-01-01",
        payload: { version: 1, services: [] },
      } as unknown as DateRule;
      const fridays = {
        id: "fridays",
        kind: "special_hours",
        targetKind: "venue",
        startsOn: "2026-09-04",
        endsOn: null,
        repeat: { version: 1, weekdays: [5] },
        payload: { version: 1, services: [] },
      } as unknown as DateRule;
      const stateWith = (rule: DateRule) =>
        ({
          ...STATE,
          config: { ...STATE.config, dateRules: [rule] },
        }) as AvailabilityConfigState;

      it("asks which dates Edit reaches, and names the range when removing it", async () => {
        saveConfig.mockResolvedValue({ version: 8, changeId: "chg-8" });
        renderTab(true, stateWith(rangeRule));
        fireEvent.click(
          screen.getByRole("button", { name: "Edit special hours for Sun, Dec 20 to Fri, Jan 1" })
        );
        pickScope("Only Sun, Dec 20");
        expect(screen.getByRole("dialog", { name: /Sunday, December 20/ })).toBeTruthy();
        fireEvent.click(screen.getByRole("button", { name: "Close" }));

        fireEvent.click(
          screen.getByRole("button", { name: "Remove special hours for Sun, Dec 20 to Fri, Jan 1" })
        );
        const dialog = screen.getByRole("alertdialog");
        expect(
          within(dialog).getByText("Remove special hours for Sun, Dec 20 to Fri, Jan 1?")
        ).toBeTruthy();
        expect(within(dialog).getByText(/every date of it/)).toBeTruthy();
        fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

        await waitFor(() =>
          expect(saveConfig.mock.calls[0]![0].body.changes.remove).toEqual({
            dateRules: ["holidays"],
          })
        );
        expect(
          await screen.findByText("Special hours removed for Sun, Dec 20 to Fri, Jan 1")
        ).toBeTruthy();
      });

      it("words an open-ended repeating hours rule by its weekday and start, not 'until reopened'", () => {
        renderTab(true, stateWith(fridays));
        expect(screen.getByText("Every Friday, from Sep 4")).toBeTruthy();
        expect(screen.queryByText(/until reopened/)).toBeNull();
      });

      it("offers no Edit, only Remove, when no covered date is left before the rule ends", () => {
        const ended = { ...fridays, startsOn: "2026-11-27", endsOn: "2026-12-02" } as DateRule;
        renderTab(true, stateWith(ended));
        expect(screen.queryByRole("button", { name: /^Edit/ })).toBeNull();
        expect(screen.getByRole("button", { name: /Remove special hours/ })).toBeTruthy();
      });

      it("names the series when removing a repeating rule", async () => {
        saveConfig.mockResolvedValue({ version: 8, changeId: "chg-8" });
        renderTab(true, stateWith(fridays));
        expect(
          screen.getByRole("button", { name: "Edit special hours every Friday" })
        ).toBeTruthy();

        fireEvent.click(screen.getByRole("button", { name: "Remove special hours every Friday" }));
        const dialog = screen.getByRole("alertdialog");
        expect(within(dialog).getByText("Remove special hours every Friday?")).toBeTruthy();
        fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

        expect(await screen.findByText("Special hours removed every Friday")).toBeTruthy();
      });

      describe("scope choice (F-SER)", () => {
        // The same rules with real services, so the day editor has hours to change.
        const realRule = (rule: DateRule) =>
          ({
            version: 7,
            source: "rows",
            config: fixtureConfig({
              ...rule,
              payload: (EARLY_DINNER as never)["payload"],
            } as DateRule),
          }) as AvailabilityConfigState;
        const repeating = realRule(fridays);
        const ranged = realRule({
          ...rangeRule,
          startsOn: "2026-11-20",
          endsOn: "2026-12-20",
        } as DateRule);

        /** Edit the hours in the opened day drawer (Lunch removed) and save. */
        const shortenAndSave = () => {
          fireEvent.click(screen.getByRole("button", { name: "Edit Lunch" }));
          fireEvent.click(screen.getByRole("button", { name: "Remove Lunch" }));
          fireEvent.click(
            screen.getByRole("button", { name: /^Save (\d+ dates?|for this date)$/ })
          );
        };
        const sent = () => saveConfig.mock.calls.at(-1)![0].body;

        beforeEach(() => {
          saveConfig.mockResolvedValue({ version: 8, changeId: "chg-8" });
        });

        it("keeps plain Edit on a single-date row", () => {
          renderTab(true, realRule(hours));
          fireEvent.click(screen.getByRole("button", { name: "Edit hours for Thu, Dec 31" }));
          expect(screen.queryByRole("dialog", { name: "Edit special hours" })).toBeNull();
        });

        it("hides the choice from a Host", () => {
          renderTab(false, repeating);
          expect(screen.queryByRole("button", { name: /Edit special hours/ })).toBeNull();
        });

        it("all dates leaves the past as it was and edits the rest, against the loaded version", async () => {
          renderTab(true, repeating);
          fireEvent.click(screen.getByRole("button", { name: "Edit special hours every Friday" }));
          pickScope("All dates");
          shortenAndSave();

          await waitFor(() => expect(saveConfig).toHaveBeenCalledTimes(1));
          expect(sent().expectedVersion).toBe(7);
          expect(sent().scopeConflicts).toBe("keep");
          const [ended, created] = sent().changes.upsert.dateRules;
          // Today is Dec 1: the dates before it keep their hours.
          expect(ended).toMatchObject({
            id: "fridays",
            startsOn: "2026-09-04",
            endsOn: "2026-11-30",
          });
          expect(created).toMatchObject({ startsOn: "2026-12-01", endsOn: null });
          expect(
            created.payload.services.map((s: { venueServiceId: string }) => s.venueServiceId)
          ).toEqual(["vs-dinner"]);
        });

        it("all dates edits a rule that has not started yet in place", async () => {
          renderTab(true, realRule(rangeRule));
          fireEvent.click(
            screen.getByRole("button", {
              name: "Edit special hours for Sun, Dec 20 to Fri, Jan 1",
            })
          );
          pickScope("All dates");
          shortenAndSave();

          await waitFor(() => expect(saveConfig).toHaveBeenCalledTimes(1));
          const rows = sent().changes.upsert.dateRules;
          expect(rows).toHaveLength(1);
          expect(rows[0]).toMatchObject({
            id: "holidays",
            startsOn: "2026-12-20",
            endsOn: "2027-01-01",
          });
        });

        it("asks for a date on Only and This and following, not on All dates", () => {
          renderTab(true, repeating);
          fireEvent.click(screen.getByRole("button", { name: "Edit special hours every Friday" }));
          const dialog = screen.getByRole("dialog", { name: "Edit special hours" });
          expect(within(dialog).getByText("Date")).toBeTruthy();
          fireEvent.click(within(dialog).getByRole("radio", { name: "All dates" }));
          expect(within(dialog).queryByText("Date")).toBeNull();
        });

        describe("a date inside the range with its own hours", () => {
          const override = {
            ...(EARLY_DINNER as object),
            id: "dec25",
            startsOn: "2026-12-25",
            endsOn: "2026-12-25",
          } as DateRule;
          const withOverride = {
            version: 7,
            source: "rows",
            config: fixtureConfig(
              {
                ...rangeRule,
                endsOn: "2027-01-02",
                payload: (EARLY_DINNER as never)["payload"],
              } as DateRule,
              override
            ),
          } as AvailabilityConfigState;
          const openRange = () => {
            renderTab(true, withOverride);
            fireEvent.click(
              screen.getByRole("button", {
                name: "Edit special hours for Sun, Dec 20 to Sat, Jan 2",
              })
            );
            pickScope("All dates");
            fireEvent.click(screen.getByRole("button", { name: "Edit Lunch" }));
            fireEvent.click(screen.getByRole("button", { name: "Remove Lunch" }));
          };

          it("tells the Manager, counts only the dates that change, and keeps theirs", async () => {
            openRange();
            expect(
              screen.getByText("1 date in this scope already has its own changes")
            ).toBeTruthy();
            fireEvent.click(
              screen.getByRole("button", { name: "Save 13 dates, 1 keeps its own hours" })
            );

            await waitFor(() => expect(saveConfig).toHaveBeenCalledTimes(1));
            expect(sent().scopeConflicts).toBe("keep");
          });

          it("replaces them when asked, counting every date", async () => {
            openRange();
            fireEvent.click(screen.getByRole("radio", { name: "Replace them" }));
            fireEvent.click(screen.getByRole("button", { name: "Save 14 dates" }));

            await waitFor(() => expect(saveConfig).toHaveBeenCalledTimes(1));
            expect(sent().scopeConflicts).toBe("replace");
          });
        });

        it("this and following ends a repeating rule the day before and starts a new one", async () => {
          renderTab(true, repeating);
          fireEvent.click(screen.getByRole("button", { name: "Edit special hours every Friday" }));
          pickScope("This and following from Fri, Dec 4");
          shortenAndSave();

          await waitFor(() => expect(saveConfig).toHaveBeenCalledTimes(1));
          const [ended, created] = sent().changes.upsert.dateRules;
          expect(ended).toMatchObject({ id: "fridays", endsOn: "2026-12-03" });
          expect(created).toMatchObject({
            startsOn: "2026-12-04",
            endsOn: null,
            repeat: fridays.repeat,
          });
          expect(created.id).not.toBe("fridays");
        });

        const editRange = () =>
          fireEvent.click(
            screen.getByRole("button", {
              name: "Edit special hours for Fri, Nov 20 to Sun, Dec 20",
            })
          );

        it("this and following on a range ends it the day before and starts the rest", async () => {
          renderTab(true, ranged);
          editRange();
          pickScope("This and following from Tue, Dec 1");
          shortenAndSave();

          await waitFor(() => expect(saveConfig).toHaveBeenCalledTimes(1));
          const [ended, created] = sent().changes.upsert.dateRules;
          expect(ended).toMatchObject({
            id: "holidays",
            startsOn: "2026-11-20",
            endsOn: "2026-11-30",
          });
          expect(created).toMatchObject({ startsOn: "2026-12-01", endsOn: "2026-12-20" });
        });

        it("all dates on a range that has begun keeps its past dates as they were", async () => {
          renderTab(true, ranged);
          editRange();
          pickScope("All dates");
          shortenAndSave();

          await waitFor(() => expect(saveConfig).toHaveBeenCalledTimes(1));
          const [ended, created] = sent().changes.upsert.dateRules;
          expect(ended).toMatchObject({
            id: "holidays",
            startsOn: "2026-11-20",
            endsOn: "2026-11-30",
          });
          expect(created).toMatchObject({ startsOn: "2026-12-01", endsOn: "2026-12-20" });
        });

        it("only this date leaves the rule alone and writes a one-date rule", async () => {
          renderTab(true, repeating);
          fireEvent.click(screen.getByRole("button", { name: "Edit special hours every Friday" }));
          pickScope("Only Fri, Dec 4");
          shortenAndSave();

          await waitFor(() => expect(saveConfig).toHaveBeenCalledTimes(1));
          const rows = sent().changes.upsert.dateRules;
          expect(rows).toHaveLength(1);
          expect(rows[0]).toMatchObject({ startsOn: "2026-12-04", endsOn: "2026-12-04" });
          expect(rows[0].id).not.toBe("fridays");
        });

        it("refuses an edit that would strand bookings, naming the cost and cancelling nothing", async () => {
          saveConfig.mockRejectedValue({
            problemDetails: {
              type: "about:blank",
              title: "Conflict",
              status: 409,
              detail: "x",
              code: "stranded-bookings",
              reservations: [
                { id: "r1", startTime: "2026-12-04T18:00:00Z", partySize: 2, reason: "closed" },
              ],
            },
          });
          renderTab(true, repeating);
          fireEvent.click(screen.getByRole("button", { name: "Edit special hours every Friday" }));
          pickScope("All dates");
          shortenAndSave();

          expect(
            await screen.findByText(
              /1 booking would fall outside the new hours.*Nothing was cancelled/
            )
          ).toBeTruthy();
          expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
        });
      });
    });

    it("hides Edit and Remove from a Host", () => {
      renderTab(false, withHours);
      expect(screen.queryByRole("button", { name: /Edit hours/ })).toBeNull();
      expect(screen.queryByRole("button", { name: /Remove special hours/ })).toBeNull();
    });
  });

  describe("reopening", () => {
    it("says how many edited dates reopening a series also reopens (#7685)", () => {
      const edits = ["2027-01-11", "2027-01-18"].map(
        (day, i) =>
          ({
            id: `skip-${i}`,
            kind: "skip",
            targetKind: "venue",
            startsOn: day,
            endsOn: day,
            seriesId: "mondays",
          }) as DateRule
      );
      renderTab(true, {
        ...STATE,
        config: { ...STATE.config, dateRules: [...RULES, ...edits] },
      } as AvailabilityConfigState);
      fireEvent.click(screen.getAllByRole("button", { name: /^Remove closure for/ })[1]!);
      expect(
        within(screen.getByRole("dialog")).getByText("Also reopens 2 edited dates.")
      ).toBeTruthy();
    });

    it("adds no edited-dates line for a single date", () => {
      renderTab();
      fireEvent.click(screen.getByRole("button", { name: "Remove closure for Thu, Dec 24" }));
      expect(screen.queryByText(/edited date/)).toBeNull();
    });

    describe("naming what is removed (#7975)", () => {
      const withRules = (extra: DateRule[]) =>
        ({
          ...STATE,
          config: { ...STATE.config, dateRules: [...RULES, ...extra] },
        }) as AvailabilityConfigState;
      const SPAN = {
        id: "xmas-week",
        kind: "closure",
        targetKind: "venue",
        startsOn: "2026-12-24",
        endsOn: "2027-01-05",
      } as DateRule;

      it("names the whole span of a date range, not just its first day", () => {
        renderTab(true, withRules([SPAN]));
        fireEvent.click(
          screen.getByRole("button", { name: "Remove closure for Thu, Dec 24 to Tue, Jan 5" })
        );
        expect(
          within(screen.getByRole("dialog")).getByText("Reopen Thu, Dec 24 to Tue, Jan 5?")
        ).toBeTruthy();
      });

      it("names an open-ended closure as every date from its start", () => {
        const open = { ...SPAN, id: "open", endsOn: null } as DateRule;
        renderTab(true, withRules([open]));
        fireEvent.click(
          screen.getByRole("button", { name: "Remove closure for Thu, Dec 24 until reopened" })
        );
        expect(
          within(screen.getByRole("dialog")).getByText("Reopen all dates from Thu, Dec 24 on?")
        ).toBeTruthy();
      });

      it("names a repeating closure by its weekdays and span", () => {
        renderTab();
        fireEvent.click(
          screen.getByRole("button", { name: "Remove closure for Tue, Jan 5 to Tue, Mar 30" })
        );
        expect(
          within(screen.getByRole("dialog")).getByText(
            "Reopen every Monday (Tue, Jan 5 to Tue, Mar 30)?"
          )
        ).toBeTruthy();
      });
    });

    describe("a one-date edit of a series (#7975)", () => {
      const edit = {
        id: "edit-1",
        kind: "closure",
        targetKind: "venue",
        startsOn: "2027-01-18",
        endsOn: "2027-01-18",
        seriesId: "mondays",
        window: { version: 1, from: 1320, to: 2880 },
      } as DateRule;
      const openEdit = () => {
        renderTab(true, {
          ...STATE,
          config: { ...STATE.config, dateRules: [...RULES, edit] },
        } as AvailabilityConfigState);
        fireEvent.click(screen.getByRole("button", { name: "Remove closure for Mon, Jan 18" }));
      };

      it("does not promise guests can book again: the date returns to the series", () => {
        openEdit();
        const dialog = screen.getByRole("dialog");
        expect(within(dialog).queryByText("Guests can book again.", { exact: false })).toBeNull();
        expect(
          within(dialog).getByText(/goes back to the repeating closure/, { exact: false })
        ).toBeTruthy();
      });

      it("words the dialog as handing the date back, not as a reopen", () => {
        openEdit();
        const dialog = screen.getByRole("dialog", { name: "Put Mon, Jan 18 back in the series?" });
        expect(within(dialog).getByRole("button", { name: "Put back" })).toBeTruthy();
        expect(within(dialog).getByRole("button", { name: "Keep this edit" })).toBeTruthy();
        expect(within(dialog).queryByRole("button", { name: "Reopen" })).toBeNull();
      });

      it("never offers to tell guests to rebook a date that stays closed", async () => {
        summaries.value = [summary("edit-1", { cancelled: 3 })];
        openEdit();
        const dialog = screen.getByRole("dialog");
        expect(within(dialog).queryByRole("checkbox")).toBeNull();

        fireEvent.click(within(dialog).getByRole("button", { name: "Put back" }));

        await waitFor(() =>
          expect(reopen).toHaveBeenCalledWith({
            venueId: "venue-1",
            ruleId: "edit-1",
            tellCancelledGuests: false,
            seen: { rule: expect.objectContaining({ id: "edit-1" }), children: [] },
          })
        );
      });

      it("says the date is back in the series once done", async () => {
        summaries.value = [summary("edit-1", { cancelled: 3 })];
        openEdit();
        fireEvent.click(
          within(screen.getByRole("dialog")).getByRole("button", { name: "Put back" })
        );
        expect(await screen.findByText("Mon, Jan 18 is back in the series")).toBeTruthy();
        expect(screen.queryByText(/reopened/)).toBeNull();
      });

      it("shows the server's refusal as a count of bookings left without service", async () => {
        reopen.mockRejectedValue({
          problemDetails: {
            type: "about:blank",
            title: "Unprocessable Entity",
            status: 422,
            detail: "The closure is not valid.",
            code: "invalid-config",
            issues: [
              { path: "reservations.r1", code: "strands_booking", message: "x" },
              { path: "reservations.r2", code: "strands_booking", message: "x" },
            ],
          },
        });
        openEdit();
        fireEvent.click(
          within(screen.getByRole("dialog")).getByRole("button", { name: "Put back" })
        );

        expect(await screen.findByText(/2 bookings would be left without service/)).toBeTruthy();
      });

      describe("naming the stranded bookings (#8043)", () => {
        const stranded = (id: string, guestName: string | undefined, withBooking = true) => ({
          path: `reservations.${id}`,
          code: "strands_booking",
          message: "x",
          ...(withBooking
            ? {
                reservation: {
                  id,
                  startTime: "2026-12-25T03:00:00.000Z",
                  partySize: 4,
                  reason: "closed",
                  serviceDate: "2026-12-24",
                  ...(guestName ? { guestName } : {}),
                },
              }
            : {}),
        });
        const refuse = (issues: unknown[]) =>
          reopen.mockRejectedValue({
            problemDetails: {
              type: "about:blank",
              title: "Unprocessable Entity",
              status: 422,
              detail: "The closure is not valid.",
              code: "invalid-config",
              issues,
            },
          });
        const putBack = () => {
          openEdit();
          fireEvent.click(
            within(screen.getByRole("dialog")).getByRole("button", { name: "Put back" })
          );
        };

        it("lists each booking with a link, outside the alert", async () => {
          refuse([stranded("res-okafor", "Okafor"), stranded("res-nameless", undefined)]);
          putBack();

          const alert = await screen.findByRole("alert");
          expect(alert).toHaveTextContent(/2 bookings would be left without service/);
          const dialog = screen.getByRole("dialog");
          const link = within(dialog).getByRole("link", { name: /Okafor/ });
          expect(link).toHaveTextContent("party of 4");
          expect(link.getAttribute("href")).toMatch(
            /timeline\?date=2026-12-24&selected=res-okafor$/
          );
          expect(within(dialog).getByRole("link", { name: /^Guest ·/ })).toBeTruthy();
          // A long list read out whole would drown the sentence.
          expect(within(alert).queryAllByRole("link")).toEqual([]);
          expect(alert).not.toHaveTextContent("Okafor");
        });

        it("counts every booking and says how many are not listed when the server named only some", async () => {
          refuse([
            stranded("res-okafor", "Okafor"),
            stranded("res-2", undefined, false),
            stranded("res-3", undefined, false),
          ]);
          putBack();

          expect(await screen.findByText(/3 bookings would be left without service/)).toBeTruthy();
          expect(screen.getAllByRole("link")).toHaveLength(1);
          expect(screen.getByText(/and 2 more not listed/)).toBeTruthy();
        });

        it("keeps the count alone for an older server that names nobody", async () => {
          refuse([stranded("res-2", undefined, false)]);
          putBack();

          expect(await screen.findByText(/1 booking would be left without service/)).toBeTruthy();
          expect(screen.queryByRole("link")).toBeNull();
          expect(screen.queryByText(/not listed/)).toBeNull();
        });
      });
    });

    describe("when the guest count is unknown (#7975)", () => {
      it("blocks Reopen and offers Retry while GET /closures has failed", () => {
        summaryQuery.error = new Error("down");
        renderTab();
        fireEvent.click(screen.getByRole("button", { name: "Remove closure for Thu, Dec 24" }));
        const dialog = screen.getByRole("dialog");

        expect(within(dialog).getByText(/how many guests this closure cancelled/)).toBeTruthy();
        expect(within(dialog).getByRole("button", { name: "Reopen" })).toBeDisabled();
        expect(within(dialog).queryByRole("checkbox")).toBeNull();

        fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }));
        expect(summaryQuery.refetch).toHaveBeenCalled();
      });

      it("says it is still checking, not that it failed, while the counts load", () => {
        const view = renderTab();
        fireEvent.click(screen.getByRole("button", { name: "Remove closure for Thu, Dec 24" }));
        summaryQuery.loading = true;
        view.rerender(tabElement());
        const dialog = screen.getByRole("dialog");

        expect(within(dialog).queryByText(/Couldn't check/)).toBeNull();
        expect(within(dialog).getByText(/Checking how many guests/)).toBeTruthy();
        expect(within(dialog).getByRole("button", { name: "Reopen" })).toBeDisabled();
      });

      it("drops the notice promise when a refetch fails and the old counts are kept", () => {
        summaries.value = [summary("xmas", { cancelled: 5, upcomingCancelled: 2 })];
        const view = renderTab();
        fireEvent.click(screen.getByRole("button", { name: "Remove closure for Thu, Dec 24" }));
        const dialog = screen.getByRole("dialog");
        expect(within(dialog).getByRole("checkbox", { name: /\(2\)/ })).toBeTruthy();

        // The refetch fails; react-query keeps the last data beside the error.
        summaryQuery.data = summaries.value;
        summaryQuery.error = new Error("down");
        view.rerender(tabElement());

        expect(within(dialog).getByText(/Couldn't check how many guests/)).toBeTruthy();
        expect(within(dialog).queryByRole("checkbox")).toBeNull();
        expect(within(dialog).getByRole("button", { name: "Reopen" })).toBeDisabled();
      });

      it("treats a closure with no summary row as no cancelled guests", () => {
        summaries.value = [];
        renderTab();
        fireEvent.click(screen.getByRole("button", { name: "Remove closure for Thu, Dec 24" }));
        const dialog = screen.getByRole("dialog");
        expect(within(dialog).getByRole("button", { name: "Reopen" })).not.toBeDisabled();
        expect(within(dialog).queryByRole("checkbox")).toBeNull();
      });
    });

    it("offers no Remove on a closure that is already over (#7975)", () => {
      const over = {
        id: "over",
        kind: "closure",
        targetKind: "venue",
        startsOn: "2026-11-10",
        endsOn: "2026-11-10",
      } as DateRule;
      renderTab(true, {
        ...STATE,
        config: { ...STATE.config, dateRules: [...RULES, over] },
      } as AvailabilityConfigState);
      pickFilter("Past");
      expect(screen.getByText("Tue, Nov 10")).toBeTruthy();
      expect(screen.queryByRole("button", { name: /^Remove closure for/ })).toBeNull();
    });

    it("offers Undo when no guests were told", async () => {
      revertChange.mockResolvedValue({ version: 8, changeId: "c9" });
      renderTab();
      fireEvent.click(screen.getByRole("button", { name: "Remove closure for Thu, Dec 24" }));
      const dialog = screen.getByRole("dialog");
      fireEvent.click(within(dialog).getByRole("checkbox"));
      fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));

      fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
      await waitFor(() =>
        expect(revertChange).toHaveBeenCalledWith({
          venueId: "venue-1",
          changeId: "c",
          expectedVersion: 6,
        })
      );
    });

    describe("when some cancelled guests' dates have passed (#7975)", () => {
      const open = () => {
        renderTab();
        fireEvent.click(screen.getByRole("button", { name: "Remove closure for Thu, Dec 24" }));
        return screen.getByRole("dialog");
      };

      it("offers to tell only the guests it can still reach", () => {
        summaries.value = [summary("xmas", { cancelled: 5, upcomingCancelled: 2 })];
        const dialog = open();

        expect(
          within(dialog).getByRole("checkbox", { name: /Tell the cancelled guests.*\(2\)/ })
        ).toBeTruthy();
      });

      it("offers no notice, and tells nobody, when every date has passed", async () => {
        summaries.value = [summary("xmas", { cancelled: 3, upcomingCancelled: 0 })];
        const dialog = open();
        expect(within(dialog).queryByRole("checkbox")).toBeNull();

        fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));

        await waitFor(() =>
          expect(reopen).toHaveBeenCalledWith(
            expect.objectContaining({ ruleId: "xmas", tellCancelledGuests: false })
          )
        );
      });

      it("offers Undo when the server says no guest was told, though the box was ticked", async () => {
        reopen.mockResolvedValue({ version: 6, changeId: "c", notified: 0 });
        summaries.value = [summary("xmas", { cancelled: 3 })];
        const dialog = open();

        fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));

        expect(await screen.findByRole("button", { name: "Undo" })).toBeTruthy();
      });

      it("offers no Undo once the server says guests were told", async () => {
        reopen.mockResolvedValue({ version: 6, changeId: "c", notified: 2 });
        summaries.value = [summary("xmas", { cancelled: 5, upcomingCancelled: 2 })];
        const dialog = open();

        fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));

        expect(await screen.findByText("Thu, Dec 24 reopened")).toBeTruthy();
        expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
      });
    });

    it("offers no Undo once the cancelled guests were told", async () => {
      renderTab();
      fireEvent.click(screen.getByRole("button", { name: "Remove closure for Thu, Dec 24" }));
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Reopen" }));

      expect(await screen.findByText("Thu, Dec 24 reopened")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    });

    describe("one date of a range (#7984)", () => {
      const holidays = {
        id: "holidays",
        kind: "closure",
        targetKind: "venue",
        startsOn: "2026-12-24",
        endsOn: "2026-12-27",
      } as DateRule;
      const openRange = (isManager = true) => {
        summaries.value = [summary("holidays", { cancelled: 5, upcomingCancelled: 5 })];
        renderTab(isManager, {
          ...STATE,
          config: { ...STATE.config, dateRules: [holidays] },
        } as AvailabilityConfigState);
        fireEvent.click(
          screen.getByRole("button", { name: "Remove closure for Thu, Dec 24 to Sun, Dec 27" })
        );
        return screen.getByRole("dialog");
      };
      const pick = (dialog: HTMLElement, date: string) => {
        fireEvent.click(within(dialog).getByRole("combobox", { name: "What to reopen" }));
        fireEvent.click(screen.getByRole("option", { name: date }));
      };

      it("sends the date and the range as it was read, and words the reopen for that date", async () => {
        const dialog = openRange();
        pick(dialog, "Fri, Dec 25");

        expect(within(dialog).getByText("Reopen Fri, Dec 25?")).toBeTruthy();
        // The range cancelled guests, so the reservations that stay cancelled are named.
        expect(
          within(dialog).getByText(
            "Guests can book Fri, Dec 25 again. The other dates in this range stay closed. The reservations you cancelled stay cancelled."
          )
        ).toBeTruthy();
        // The count is of the range, not the date: the box does not imply a guest exists on it.
        expect(
          within(dialog).getByRole("checkbox", {
            name: /Tell any guests we cancelled on Fri, Dec 25/,
          })
        ).toBeTruthy();

        fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));
        await waitFor(() =>
          expect(reopen).toHaveBeenCalledWith({
            venueId: "venue-1",
            ruleId: "holidays",
            tellCancelledGuests: true,
            seen: { rule: holidays, children: [] },
            date: "2026-12-25",
          })
        );
        expect(await screen.findByText("Fri, Dec 25 reopened")).toBeTruthy();
      });

      it("does not say reservations stay cancelled when the range cancelled none", () => {
        summaries.value = [];
        renderTab(true, {
          ...STATE,
          config: { ...STATE.config, dateRules: [holidays] },
        } as AvailabilityConfigState);
        fireEvent.click(
          screen.getByRole("button", { name: "Remove closure for Thu, Dec 24 to Sun, Dec 27" })
        );
        const dialog = screen.getByRole("dialog");
        pick(dialog, "Fri, Dec 25");
        expect(
          within(dialog).getByText(
            "Guests can book Fri, Dec 25 again. The other dates in this range stay closed."
          )
        ).toBeTruthy();
      });

      it("shows how many guests the server told, and offers no Undo", async () => {
        reopen.mockResolvedValue({ version: 6, changeId: "c", notified: 2 });
        const dialog = openRange();
        pick(dialog, "Fri, Dec 25");
        fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));

        expect(await screen.findByText("Fri, Dec 25 reopened. 2 guests told.")).toBeTruthy();
        expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
      });

      it("offers Undo, with no count, when the date had no guest to tell", async () => {
        reopen.mockResolvedValue({ version: 6, changeId: "c", notified: 0 });
        const dialog = openRange();
        pick(dialog, "Fri, Dec 25");
        fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));

        expect(await screen.findByText("Fri, Dec 25 reopened")).toBeTruthy();
        expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
      });

      it("closes with the refresh notice when a teammate's reopen removed the range first", async () => {
        reopen.mockRejectedValueOnce({
          statusCode: 404,
          problemDetails: { type: "about:blank", title: "Not Found", status: 404, detail: "x" },
        });
        const dialog = openRange();
        pick(dialog, "Fri, Dec 25");
        fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));

        expect(await screen.findByText(/A teammate changed this closure/)).toBeTruthy();
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      });

      it("reopens the whole range, with no date, when no date is picked", async () => {
        const dialog = openRange();
        fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));
        await waitFor(() => expect(reopen).toHaveBeenCalled());
        expect(reopen.mock.lastCall?.[0]).not.toHaveProperty("date");
      });

      it("offers the dates from today on, not ones already past", () => {
        const dialog = openRange();
        fireEvent.click(within(dialog).getByRole("combobox", { name: "What to reopen" }));
        expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
          "All dates",
          "Thu, Dec 24",
          "Fri, Dec 25",
          "Sat, Dec 26",
          "Sun, Dec 27",
        ]);
      });

      it("offers no date for a single-date closure", () => {
        renderTab();
        fireEvent.click(screen.getByRole("button", { name: "Remove closure for Thu, Dec 24" }));
        expect(within(screen.getByRole("dialog")).queryByRole("combobox")).toBeNull();
      });
    });
  });

  it("names the closure, not the hours, when a series edit would strand bookings", async () => {
    saveConfig.mockRejectedValue({
      problemDetails: {
        type: "about:blank",
        title: "Conflict",
        status: 409,
        detail: "x",
        code: "stranded-bookings",
        reservations: [
          { id: "r1", startTime: "2027-01-11T18:00:00Z", partySize: 2, reason: "closed" },
        ],
      },
    });
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: "Edit dates…" }));
    fireEvent.click(screen.getByRole("button", { name: "Skip this date" }));

    expect(await screen.findByText(/would be left without service by this change/)).toBeTruthy();
    expect(screen.queryByText(/outside the new hours/)).toBeNull();
  });

  it("this and following ends the series before the date and starts a new one", async () => {
    saveConfig.mockResolvedValue({ version: 8, changeId: "c" });
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: "Edit dates…" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: /^This and following from/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(saveConfig).toHaveBeenCalledTimes(1));
    const rows = saveConfig.mock.calls[0]![0].body.changes.upsert.dateRules as DateRule[];
    expect(rows.find((r) => r.id === "mondays")?.endsOn).toBe("2027-01-10");
    expect(rows.find((r) => r.id !== "mondays")).toMatchObject({
      kind: "closure",
      startsOn: "2027-01-11",
    });
  });

  describe("a series edit that closes new dates", () => {
    const DATE = "2027-01-12";
    const impact = {
      reservations: 2,
      covers: 6,
      depositsHeld: 0,
      groups: [
        {
          groupKey: `${DATE}:closed`,
          date: DATE,
          kind: "closed",
          covers: 6,
          depositsHeld: 0,
          reservations: ["r1", "r2"].map((id) => ({
            id,
            startTime: `${DATE}T18:00:00Z`,
            endTime: `${DATE}T19:30:00Z`,
            partySize: 3,
            guestName: id,
            deposit: null,
            runsIntoClosure: false,
          })),
        },
      ],
    };
    const addTuesdayFromHere = () => {
      fireEvent.click(screen.getByRole("button", { name: "Edit dates…" }));
      const dialog = screen.getByRole("dialog");
      fireEvent.click(within(dialog).getByRole("radio", { name: /^This and following from/ }));
      fireEvent.click(within(dialog).getByRole("checkbox", { name: "Tue" }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    };

    it("shows Step 2 for the bookings it would strand, then saves through the closure command", async () => {
      previewImpact.mockResolvedValue(impact);
      createClosure.mockResolvedValue({
        ruleId: "new",
        version: 8,
        changeId: "c",
        outcomes: { cancel: 2, move: 0, keep_notify: 0, keep_silent: 0 },
      });
      renderTab();
      addTuesdayFromHere();

      await screen.findByText(/2 reservations/);
      const dialog = screen.getByRole("dialog");
      expect(saveConfig).not.toHaveBeenCalled();
      fireEvent.click(within(dialog).getByRole("radio", { name: /Cancel, notify & refund/ }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Close and cancel 2" }));

      await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(1));
      const { body } = createClosure.mock.calls[0]![0];
      expect(body.decisions).toEqual([
        { groupKey: `${DATE}:closed`, action: "cancel", reservationIds: expect.any(Array) },
      ]);
      expect(body.rule).toMatchObject({
        kind: "closure",
        startsOn: "2027-01-11",
        endsOn: "2027-03-30",
      });
      expect(body.rule.repeat.weekdays).toEqual([1, 2]);
      expect(body.alongside.upsert.find((r: DateRule) => r.id === "mondays")?.endsOn).toBe(
        "2027-01-10"
      );
      expect(previewImpact.mock.calls[0]![0]).toMatchObject({
        venueId: "venue-1",
        rule: body.rule,
        alongside: body.alongside,
      });
      expect(saveConfig).not.toHaveBeenCalled();
    });

    it("saves as a plain config save when no booking is affected", async () => {
      previewImpact.mockResolvedValue({ reservations: 0, covers: 0, depositsHeld: 0, groups: [] });
      saveConfig.mockResolvedValue({ version: 8, changeId: "c" });
      renderTab();
      addTuesdayFromHere();

      await waitFor(() => expect(saveConfig).toHaveBeenCalledTimes(1));
      expect(createClosure).not.toHaveBeenCalled();
    });

    it("does not ask Step 2 for an edit that only shrinks the series", async () => {
      saveConfig.mockResolvedValue({ version: 8, changeId: "c" });
      const weekends = {
        id: "weekends",
        kind: "closure",
        targetKind: "venue",
        startsOn: "2027-01-02",
        endsOn: "2027-03-30",
        repeat: { version: 1, weekdays: [5, 6] },
      } as DateRule;
      renderTab(true, { ...STATE, config: { ...STATE.config, dateRules: [weekends] } });
      fireEvent.click(screen.getByRole("button", { name: "Edit dates…" }));
      const dialog = screen.getByRole("dialog");
      fireEvent.click(within(dialog).getByRole("radio", { name: "All dates" }));
      fireEvent.click(within(dialog).getByRole("checkbox", { name: "Sat" }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

      await waitFor(() => expect(saveConfig).toHaveBeenCalledTimes(1));
      expect(previewImpact).not.toHaveBeenCalled();
      expect(createClosure).not.toHaveBeenCalled();
    });
  });

  it("filters to repeating closures", () => {
    renderTab();
    pickFilter("Repeating");
    expect(screen.queryByText("Sent 11 · Rebooked 1 · Unreachable 2")).toBeNull();
    expect(screen.getByText("Closed · Repeating")).toBeTruthy();
  });

  it("shows the empty state when nothing matches", () => {
    renderTab();
    pickFilter("Past");
    expect(screen.getByText("No special dates")).toBeTruthy();
  });

  it("reopens, telling the cancelled guests by default", async () => {
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: "Remove closure for Thu, Dec 24" }));

    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByRole("checkbox", { name: /Tell the cancelled guests/ })
    ).toHaveProperty("checked", true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));

    await waitFor(() =>
      expect(reopen).toHaveBeenCalledWith({
        venueId: "venue-1",
        ruleId: "xmas",
        tellCancelledGuests: true,
        seen: { rule: expect.objectContaining({ id: "xmas" }), children: [] },
      })
    );
  });

  it("closes the dialog with the refresh notice when the closure changed since it was read (#8121)", async () => {
    reopen.mockRejectedValueOnce({
      problemDetails: {
        type: "about:blank",
        title: "Conflict",
        status: 409,
        detail: "Availability changed since you loaded it.",
        code: "version-conflict",
        winningChange: null,
      },
    });
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: "Remove closure for Thu, Dec 24" }));

    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Reopen" }));

    expect(await screen.findByText(/A teammate changed this closure/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  describe("a date another closure also closes (#8006)", () => {
    const second: DateRule = {
      id: "second",
      kind: "closure",
      targetKind: "venue",
      startsOn: "2026-12-24",
      endsOn: "2026-12-24",
      window: null,
    };
    const withRules = (...rules: DateRule[]) => ({
      ...STATE,
      config: { ...STATE.config, dateRules: [...STATE.config.dateRules, ...rules] },
    });
    const stillClosed = (everyDate: boolean, dates = ["2026-12-24"]) => ({
      everyDate,
      by: [
        {
          ruleId: "second",
          targetKind: "venue",
          startsOn: dates[0],
          endsOn: dates[0],
          dates,
        },
      ],
    });
    const openXmas = () =>
      fireEvent.click(
        screen.getAllByRole("button", { name: "Remove closure for Thu, Dec 24" })[0]!
      );

    it("says the date stays closed and offers no notice to rebook it", () => {
      renderTab(true, withRules(second));
      openXmas();
      const dialog = screen.getByRole("dialog");

      expect(within(dialog).getByText("Stays closed on Thu, Dec 24: Whole venue.")).toBeTruthy();
      expect(within(dialog).queryByText(/Guests can book again/)).toBeNull();
      expect(within(dialog).getByText(/another still closes these dates/)).toBeTruthy();
      expect(within(dialog).queryByRole("checkbox")).toBeNull();
    });

    it("tells no guest, and the toast does not claim it reopened", async () => {
      reopen.mockResolvedValue({
        version: 6,
        changeId: "c",
        notified: 0,
        stillClosed: stillClosed(true),
      });
      renderTab(true, withRules(second));
      openXmas();
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Reopen" }));

      await waitFor(() =>
        expect(reopen).toHaveBeenCalledWith(expect.objectContaining({ tellCancelledGuests: false }))
      );
      expect(
        await screen.findByText(
          "Closure removed: Thu, Dec 24. Not reopened. Stays closed on Thu, Dec 24: Whole venue."
        )
      ).toBeTruthy();
      expect(screen.queryByText("Thu, Dec 24 reopened")).toBeNull();
    });

    it("takes the server's word in the toast when a closure arrived after the page loaded", async () => {
      reopen.mockResolvedValue({
        version: 6,
        changeId: "c",
        notified: 0,
        stillClosed: stillClosed(true),
      });
      renderTab();
      openXmas();
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Reopen" }));

      expect(
        await screen.findByText(
          "Closure removed: Thu, Dec 24. Not reopened. Stays closed on Thu, Dec 24: Whole venue."
        )
      ).toBeTruthy();
    });

    it("says which date of a range stays closed, and still offers the notice", async () => {
      summaries.value = [summary("week")];
      const week: DateRule = {
        ...second,
        id: "week",
        startsOn: "2026-12-23",
        endsOn: "2026-12-26",
      };
      const day: DateRule = { ...second, id: "day", startsOn: "2026-12-25", endsOn: "2026-12-25" };
      reopen.mockResolvedValue({
        version: 6,
        changeId: "c",
        notified: 1,
        stillClosed: stillClosed(false, ["2026-12-25"]),
      });
      renderTab(true, { ...STATE, config: { ...STATE.config, dateRules: [week, day] } });
      fireEvent.click(
        screen.getByRole("button", { name: "Remove closure for Wed, Dec 23 to Sat, Dec 26" })
      );
      const dialog = screen.getByRole("dialog");

      expect(within(dialog).getByText("Stays closed on Fri, Dec 25: Whole venue.")).toBeTruthy();
      expect(within(dialog).getByText(/Guests can book again/)).toBeTruthy();
      expect(within(dialog).getByRole("checkbox", { name: /Tell the cancelled/ })).toBeTruthy();

      fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));
      expect(
        await screen.findByText(
          "Reopened: Wed, Dec 23 to Sat, Dec 26. Stays closed on Fri, Dec 25: Whole venue."
        )
      ).toBeTruthy();
    });

    it("says nothing extra when no other closure is there", async () => {
      reopen.mockResolvedValue({
        version: 6,
        changeId: "c",
        notified: 2,
        stillClosed: { everyDate: false, by: [] },
      });
      renderTab();
      openXmas();
      const dialog = screen.getByRole("dialog");
      expect(within(dialog).queryByText(/Stays closed/)).toBeNull();
      fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));
      expect(await screen.findByText("Thu, Dec 24 reopened")).toBeTruthy();
    });
  });

  it("names a reopened span without a participle that must agree with it", async () => {
    summaries.value = [];
    const span = {
      id: "xmas-week",
      kind: "closure",
      targetKind: "venue",
      startsOn: "2026-12-24",
      endsOn: "2027-01-05",
    } as DateRule;
    renderTab(true, {
      ...STATE,
      // On its own: the fixture's other closures fall inside this span, and would stay closed.
      config: { ...STATE.config, dateRules: [span] },
    } as AvailabilityConfigState);
    fireEvent.click(
      screen.getByRole("button", { name: "Remove closure for Thu, Dec 24 to Tue, Jan 5" })
    );
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Reopen" }));

    expect(await screen.findByText("Reopened: Thu, Dec 24 to Tue, Jan 5")).toBeTruthy();
  });

  it("reopens without telling guests when the box is cleared", async () => {
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: "Remove closure for Thu, Dec 24" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("checkbox"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));

    await waitFor(() =>
      expect(reopen).toHaveBeenCalledWith(expect.objectContaining({ tellCancelledGuests: false }))
    );
  });

  it("retries refunds of a closure that still has a failed one", async () => {
    summaries.value = [summary("xmas", { refundFailed: 1 })];
    renderTab();
    expect(screen.getByText("Refund failed (1)")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Retry refunds" }));

    await waitFor(() => expect(retry).toHaveBeenCalledWith({ venueId: "venue-1", ruleId: "xmas" }));
  });

  it("names each failed refund with its guest and amount beside Retry", () => {
    summaries.value = [
      summary("xmas", {
        refundFailed: 2,
        refundFailures: [
          { outcomeId: "o-1", guestName: "Rivera", amountCents: 4000, currency: "usd" },
          { outcomeId: "o-2", guestName: null, amountCents: null, currency: null },
        ],
      }),
    ];
    renderTab();
    expect(screen.getByText("Refund failed: Rivera ($40.00), Unnamed guest")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry refunds" })).toBeTruthy();
  });

  it("keeps a retry for a Tonight close-early whose rule ended", async () => {
    summaries.value = [summary("tonight-1", { refundPending: 2 })];
    renderTab();
    expect(screen.getByText("Earlier closure")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Retry refunds" }));

    await waitFor(() =>
      expect(retry).toHaveBeenCalledWith({ venueId: "venue-1", ruleId: "tonight-1" })
    );
  });

  it("offers the call list only where guests are unreachable, and lists just those guests", () => {
    summaries.value = [summary("xmas", { unreachable: 1 }), summary("mondays", { unreachable: 0 })];
    callList.value = [
      {
        outcomeId: "o-2",
        reservationId: "r-2",
        guestName: "Rivera",
        partySize: 4,
        startTime: "2026-12-25T01:30:00.000Z",
        guestPhone: "+15555550100",
      },
    ];
    renderTab();
    const buttons = screen.getAllByRole("button", { name: "Call list for Thu, Dec 24" });
    expect(buttons).toHaveLength(1);

    fireEvent.click(buttons[0]!);

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Rivera")).toBeTruthy();
    expect(within(dialog).getByText("+15555550100")).toBeTruthy();
    expect(within(dialog).getAllByRole("row")).toHaveLength(2);
  });

  it("shows the date of each booking, since one list can span several days (#7978)", () => {
    summaries.value = [summary("mondays", { unreachable: 2 })];
    callList.value = [
      {
        outcomeId: "o-1",
        reservationId: "r-1",
        guestName: "Rivera",
        partySize: 4,
        startTime: "2027-01-06T01:30:00.000Z",
        guestPhone: "+15555550100",
      },
      {
        outcomeId: "o-2",
        reservationId: "r-2",
        guestName: "Okafor",
        partySize: 2,
        startTime: "2027-01-13T01:30:00.000Z",
        guestPhone: null,
      },
    ];
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: /^Call list for/ }));

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("columnheader", { name: "Date" })).toBeTruthy();
    expect(within(dialog).getByText("Tue, Jan 5")).toBeTruthy();
    expect(within(dialog).getByText("Tue, Jan 12")).toBeTruthy();
  });

  it("prints the call list from a chrome-free copy, only while the dialog is open", () => {
    summaries.value = [summary("xmas", { unreachable: 1 })];
    callList.value = [
      {
        outcomeId: "o-2",
        reservationId: "r-2",
        guestName: "Rivera",
        partySize: 4,
        startTime: "2026-12-25T01:30:00.000Z",
        guestPhone: "+15555550100",
      },
    ];
    renderTab();
    expect(document.querySelector("[data-call-list-print]")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Call list for Thu, Dec 24" }));

    const printCopy = document.querySelector("[data-call-list-print]")!;
    expect(printCopy.parentElement).toBe(document.body);
    expect(within(printCopy as HTMLElement).getByText("Rivera")).toBeTruthy();
    expect(document.body.hasAttribute("data-printing-call-list")).toBe(true);

    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]!);
    expect(document.querySelector("[data-call-list-print]")).toBeNull();
    expect(document.body.hasAttribute("data-printing-call-list")).toBe(false);
  });

  it("hides Remove and Retry from a Host but keeps the call list", () => {
    summaries.value = [summary("xmas", { refundFailed: 1 })];
    renderTab(false);
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry refunds" })).toBeNull();
    expect(screen.getByRole("button", { name: "Call list for Thu, Dec 24" })).toBeTruthy();
  });

  describe("the venue's own dates first, one vocabulary (#8692)", () => {
    const only = (rule: DateRule): AvailabilityConfigState => ({
      ...STATE,
      config: { ...STATE.config, dateRules: [rule] },
    });
    const pause = {
      id: "pause",
      kind: "closure",
      targetKind: "booking",
      bookingTypes: ["online"],
      startsOn: "2026-12-10",
      endsOn: "2026-12-10",
    } as DateRule;

    it("lists the venue's own dates before the holidays, which are one collapsed line", () => {
      renderTab();
      const row = screen.getByText("Thu, Dec 24");
      const holidays = screen.getByRole("region", { name: "Upcoming holidays" });
      expect(row.compareDocumentPosition(holidays) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(within(holidays).getByText(/holidays? not planned$/)).toBeTruthy();
      expect(within(holidays).getAllByRole("button")).toHaveLength(1);
    });

    it("hides the holidays unless the filter is All", () => {
      renderTab();
      for (const filter of ["Closures", "Special hours", "Repeating", "Past"]) {
        pickFilter(filter);
        expect(screen.queryByRole("region", { name: "Upcoming holidays" })).toBeNull();
      }
      pickFilter("All");
      expect(screen.getByRole("region", { name: "Upcoming holidays" })).toBeTruthy();
    });

    it("names a repeating closure's weekdays in its row", () => {
      renderTab();
      expect(screen.getByText("Every Monday, Jan 5 to Mar 30")).toBeTruthy();
    });

    it("asks to resume, not reopen, when a booking pause is removed", () => {
      renderTab(true, only(pause));
      fireEvent.click(screen.getByRole("button", { name: /^Remove closure for/ }));
      const dialog = screen.getByRole("dialog");
      expect(within(dialog).getByText("Resume online booking?")).toBeTruthy();
      expect(within(dialog).getByRole("button", { name: "Resume" })).toBeTruthy();
      expect(within(dialog).getByRole("button", { name: "Keep paused" })).toBeTruthy();
      expect(dialog.textContent).not.toMatch(/Reopen|Keep closed/);
    });

    it("keeps resume wording on every line of a multi-day pause", () => {
      renderTab(true, only({ ...pause, endsOn: "2026-12-12" } as DateRule));
      fireEvent.click(screen.getByRole("button", { name: /^Remove closure for/ }));
      const dialog = screen.getByRole("dialog");
      expect(within(dialog).getByText("Which dates to resume")).toBeTruthy();
      fireEvent.click(within(dialog).getByRole("combobox", { name: "Which dates to resume" }));
      fireEvent.click(screen.getByRole("option", { name: "Fri, Dec 11" }));
      expect(
        within(dialog).getByText(
          /Booking resumes on Fri, Dec 11\. The other dates in this range stay paused\./
        )
      ).toBeTruthy();
      expect(dialog.textContent).not.toMatch(/Reopen|reopen|Keep closed|stay closed|cancelled/);
    });

    it("names the section when a section closure is removed", () => {
      const bar = {
        id: "bar",
        kind: "closure",
        targetKind: "tables",
        sectionId: "sec-bar",
        tableIds: ["t1"],
        startsOn: "2026-12-10",
        endsOn: "2026-12-10",
      } as DateRule;
      render(
        <VenueContext.Provider value={VENUE}>
          <ToastProvider>
            <main>
              <SpecialDatesTab
                venueId="venue-1"
                state={only(bar)}
                timezone="America/Los_Angeles"
                today="2026-12-01"
                onStale={vi.fn()}
                isManager
                sectionNames={new Map([["sec-bar", "Bar"]])}
              />
            </main>
          </ToastProvider>
        </VenueContext.Provider>
      );
      fireEvent.click(screen.getByRole("button", { name: /^Remove closure for/ }));
      const dialog = screen.getByRole("dialog");
      expect(within(dialog).getByText("Reopen the Bar?")).toBeTruthy();
      expect(within(dialog).getByRole("button", { name: "Reopen the Bar" })).toBeTruthy();
    });

    it("keeps Reopen and Keep closed for a venue closure", () => {
      renderTab();
      fireEvent.click(screen.getByRole("button", { name: "Remove closure for Thu, Dec 24" }));
      const dialog = screen.getByRole("dialog");
      expect(within(dialog).getByText("Reopen Thu, Dec 24?")).toBeTruthy();
      expect(within(dialog).getByRole("button", { name: "Keep closed" })).toBeTruthy();
    });

    it("asks the same scope question, with the same labels, for special hours and a repeating closure", () => {
      const hours = {
        id: "hours",
        kind: "special_hours",
        targetKind: "venue",
        startsOn: "2026-12-04",
        endsOn: null,
        repeat: { version: 1, weekdays: [5] },
        payload: { version: 1, services: [] },
      } as unknown as DateRule;
      const labels = () =>
        within(screen.getByRole("dialog"))
          .getAllByRole("radio")
          .map((r) =>
            (r.getAttribute("aria-label") ?? r.closest("label")?.textContent ?? "").replace(
              /[A-Z][a-z]{2}, [A-Z][a-z]{2} \d+/,
              "<date>"
            )
          );
      const view = renderTab(true, only(hours));
      fireEvent.click(screen.getByRole("button", { name: /^Edit special hours/ }));
      const hoursLabels = labels();
      view.unmount();

      renderTab(true, STATE);
      fireEvent.click(screen.getByRole("button", { name: "Edit dates…" }));
      const closureLabels = labels();
      expect(hoursLabels).toEqual(closureLabels);
      expect(closureLabels).toEqual(["Only <date>", "This and following from <date>", "All dates"]);
    });
  });

  it("has no axe violations", async () => {
    const { container } = renderTab();
    const results = await axe(container, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations).toEqual([]);
  });
});
