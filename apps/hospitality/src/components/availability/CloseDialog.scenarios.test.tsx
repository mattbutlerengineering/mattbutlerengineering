import { afterEach, beforeAll, beforeEach, describe, it, expect, vi } from "vitest";
import { act, fireEvent, screen, within, waitFor } from "@testing-library/react";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("../../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("./closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});
vi.mock("../../hooks/useRefreshAvailability.js", () => ({ useRefreshAvailability: () => refresh }));
vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ user: { id: "auth0|me" } }) }));

import {
  DATE,
  IMPACT,
  NO_BOOKINGS,
  SAVED,
  pickTo,
  renderDialog,
  resetHarness,
  sent,
  setImpact,
  settle,
  whatIs,
  whenIs,
} from "./close-dialog-api-test-helpers.js";
import { fakeApi } from "./closure-api-test-helpers.js";
import type { AvailabilityBlock } from "@mbe/types";

const create = fakeApi.availability.createClosureV2;

describe("CloseDialog: dates, times, steps, title and toasts (availability-scenario-ux)", () => {
  const NOV_8 = "2026-11-08";

  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    resetHarness();
    refresh.mockReset();
    setImpact(NO_BOOKINGS);
    create.mockResolvedValue(SAVED);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe("quick dates", () => {
    it("offers Tonight and Tomorrow as chips and each holiday in the next 60 days on Nov 8, 2026", async () => {
      await renderDialog({ today: NOV_8, initialDate: null, startTonight: true });
      const group = within(screen.getByRole("group", { name: "Quick dates" }));
      expect(group.getAllByRole("button").map((c) => c.textContent)).toEqual([
        "Tonight",
        "Tomorrow",
      ]);
      fireEvent.click(group.getByRole("combobox", { name: "Holiday" }));
      expect(
        within(screen.getAllByRole("listbox").at(-1)!)
          .getAllByRole("option")
          .map((o) => o.textContent)
      ).toEqual([
        "Thanksgiving · Thu, Nov 26",
        "Christmas Eve · Thu, Dec 24",
        "Christmas Day · Fri, Dec 25",
        "New Year’s Eve · Thu, Dec 31",
        "New Year’s Day · Fri, Jan 1",
      ]);
    });

    it("sets One date from a holiday, and saves that date", async () => {
      await renderDialog({ today: NOV_8, initialDate: null, startTonight: true });
      const dialog = screen.getByRole("dialog");
      expect(within(dialog).getByRole("combobox", { name: "When" })).toHaveTextContent("Tonight");
      fireEvent.click(within(dialog).getByRole("combobox", { name: "Holiday" }));
      fireEvent.click(screen.getByRole("option", { name: "Christmas Eve · Thu, Dec 24" }));
      await settle();
      expect(within(dialog).getByRole("combobox", { name: "When" })).toHaveTextContent("One date");
      fireEvent.click(within(dialog).getByRole("button", { name: "Close Thu, Dec 24" }));
      await waitFor(() => expect(create).toHaveBeenCalled());
      expect(sent(create)[0]!.body.target.block).toMatchObject({
        startsOn: "2026-12-24",
        endsOn: "2026-12-24",
      });
    });

    it("moves When from Tonight to One date and names the holiday it chose", async () => {
      await renderDialog({ today: NOV_8, initialDate: null, startTonight: true });
      const dialog = screen.getByRole("dialog");
      expect(within(dialog).getByRole("combobox", { name: "When" })).toHaveTextContent("Tonight");
      fireEvent.click(within(dialog).getByRole("combobox", { name: "Holiday" }));
      fireEvent.click(screen.getByRole("option", { name: "Christmas Eve · Thu, Dec 24" }));
      expect(within(dialog).getByRole("combobox", { name: "When" })).toHaveTextContent("One date");
      expect(within(dialog).getByRole("combobox", { name: "Holiday" })).toHaveTextContent(
        "Christmas Eve · Thu, Dec 24"
      );
    });

    it("sits after the When choices, as shortcuts for the date", async () => {
      await renderDialog({ today: NOV_8, initialDate: null, startTonight: true });
      const dialog = screen.getByRole("dialog");
      const group = within(dialog).getByRole("group", { name: "Quick dates" });
      const whenSelect = within(dialog).getByRole("combobox", { name: "When" });
      expect(
        whenSelect.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
    });

    it("sets One date from Tomorrow and Tonight from When", async () => {
      await renderDialog({ today: NOV_8, initialDate: "2026-12-24" });
      const dialog = screen.getByRole("dialog");
      fireEvent.click(within(dialog).getByRole("button", { name: "Tomorrow" }));
      expect(within(dialog).getByRole("button", { name: "Close Mon, Nov 9" })).toBeTruthy();
      await whenIs("Tonight");
      expect(within(dialog).getByRole("combobox", { name: "When" })).toHaveTextContent("Tonight");
    });
  });

  describe("start times today", () => {
    it("lists All day and 6:30 PM to 10:30 PM at 6:00 PM, with Dinner to 11:00 PM", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-26T02:00:00Z")); // 6:00 PM Friday in Los Angeles
      await renderDialog({ today: "2026-12-25", initialDate: null, startTonight: true });
      fireEvent.click(screen.getByRole("combobox", { name: "Time" }));
      expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
        "All day",
        "Close early at 6:30 PM",
        "Close early at 7:00 PM",
        "Close early at 7:30 PM",
        "Close early at 8:00 PM",
        "Close early at 8:30 PM",
        "Close early at 9:00 PM",
        "Close early at 9:30 PM",
        "Close early at 10:00 PM",
        "Close early at 10:30 PM",
      ]);
    });

    it("starts at opening for a later date, whatever the time now", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-26T02:00:00Z"));
      await renderDialog({ today: "2026-12-25", initialDate: "2026-12-25" });
      await renderDialog({ today: "2026-12-18", initialDate: "2026-12-25" });
      fireEvent.click(screen.getAllByRole("combobox", { name: "Time" })[1]!);
      // The When list is still leaving; the one just opened is the last.
      expect(
        within(screen.getAllByRole("listbox").at(-1)!).getAllByRole("option")[1]
      ).toHaveTextContent("Close early at 11:30 AM");
    });
  });

  describe("Range and Repeating", () => {
    it("start with To empty and the primary disabled until it is chosen", async () => {
      await renderDialog();
      const dialog = screen.getByRole("dialog");
      await whenIs("Date range");
      const to = () =>
        (within(dialog).getByRole("combobox", { name: "To" }) as HTMLInputElement).value;
      const primary = () => within(dialog).getByTestId("close-primary");
      expect(to()).toBe("");
      expect(primary()).toBeDisabled();
      // The disabled primary says what is missing in its own label.
      expect(primary()).toHaveTextContent(/^Choose an end date$/);
      await pickTo("2026-12-27");
      expect(primary()).toBeEnabled();
      await whenIs("Repeating");
      expect(to()).toBe("");
      expect(primary()).toBeDisabled();
      // Neither a day nor an end yet: one label for both, never "every ," or "Invalid Date".
      expect(primary()).toHaveTextContent(/^Choose days and an end date$/);
      await pickTo("2026-12-27");
      expect(primary()).toHaveTextContent(/^Choose days$/);
    });
  });

  describe("start times on a range that includes today", () => {
    it("start at opening: the time now narrows only a closure of today alone", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-26T02:00:00Z")); // 6:00 PM Friday in Los Angeles
      await renderDialog({ today: "2026-12-25", initialDate: "2026-12-25" });
      const dialog = screen.getByRole("dialog");
      await whenIs("Date range");
      await pickTo("2026-12-27");
      fireEvent.click(within(dialog).getByRole("combobox", { name: "Time" }));
      // The When list is still leaving; the one just opened is the last.
      expect(
        within(screen.getAllByRole("listbox").at(-1)!).getAllByRole("option")[1]
      ).toHaveTextContent("Close early at 11:30 AM");
    });
  });

  describe("the step line", () => {
    it("is not shown when no booking is affected", async () => {
      await renderDialog();
      expect(screen.getByRole("button", { name: /^Close Thu, Dec 24$/ })).toBeTruthy();
      expect(screen.queryByText(/^Step \d of 2$/)).toBeNull();
    });

    it("is shown once bookings are affected, and on Step 2", async () => {
      setImpact(IMPACT);
      await renderDialog();
      const dialog = screen.getByRole("dialog");
      expect(within(dialog).getByText("Step 1 of 2")).toBeTruthy();
      fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
      expect(within(dialog).getByText("Step 2 of 2")).toBeTruthy();
    });
  });

  describe("the title", () => {
    it("follows the entry: Close, or Pause online booking from the pause entry", async () => {
      const { unmount } = await renderDialog();
      expect(
        within(screen.getByRole("dialog")).getByRole("heading", { name: "Close the venue" })
      ).toBeTruthy();
      unmount();
      await renderDialog({ initialDate: null, startTonight: true, pauseOnline: true });
      expect(
        within(screen.getByRole("dialog")).getByRole("heading", { name: "Pause online booking" })
      ).toBeTruthy();
    });
  });

  describe("the toast", () => {
    it("names the service it closed", async () => {
      await renderDialog();
      const dialog = screen.getByRole("dialog");
      await whatIs("One service");
      fireEvent.click(within(dialog).getByTestId("close-primary"));
      expect(await screen.findByText("Lunch closed on Thu, Dec 24")).toBeTruthy();
    });

    it("names the target and the start time on the button", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-25T20:00:00Z"));
      await renderDialog({ today: "2026-12-25", initialDate: null, startTonight: true });
      const dialog = screen.getByRole("dialog");
      await whatIs("One service");
      expect(within(dialog).getByTestId("close-primary")).toHaveTextContent(
        "Close Lunch on Fri, Dec 25"
      );
      fireEvent.click(within(dialog).getByRole("combobox", { name: "Time" }));
      fireEvent.click(screen.getByRole("option", { name: "Close early at 9:30 PM" }));
      await settle();
      expect(within(dialog).getByTestId("close-primary")).toHaveTextContent(
        "Close Lunch from 9:30 PM tonight"
      );
      await whatIs("Whole venue");
      expect(within(dialog).getByTestId("close-primary")).toHaveTextContent(
        "Close from 9:30 PM tonight"
      );
    });

    it("names a range's dates and a repeat's weekday, and says what the button will do", async () => {
      await renderDialog({ today: "2026-12-01", initialDate: "2026-12-21" });
      const dialog = screen.getByRole("dialog");
      await whenIs("Repeating");
      await pickTo("2026-12-31");
      fireEvent.click(within(dialog).getByRole("checkbox", { name: "Mon" }));
      await settle();
      expect(within(dialog).getByTestId("close-primary")).toHaveTextContent(
        "Close every Monday, Mon, Dec 21 – Mon, Dec 28"
      );
      fireEvent.click(within(dialog).getByTestId("close-primary"));
      expect(
        await screen.findByText("Closed every Monday, Mon, Dec 21 – Mon, Dec 28")
      ).toBeTruthy();
    });

    it("says the whole venue closed, and when a start time was chosen, from when", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-25T20:00:00Z")); // noon Friday in Los Angeles
      await renderDialog({ today: "2026-12-25", initialDate: null, startTonight: true });
      const dialog = screen.getByRole("dialog");
      fireEvent.click(within(dialog).getByRole("combobox", { name: "Time" }));
      fireEvent.click(screen.getByRole("option", { name: "Close early at 9:30 PM" }));
      await settle();
      fireEvent.click(within(dialog).getByTestId("close-primary"));
      expect(await screen.findByText("Closed from 9:30 PM tonight")).toBeTruthy();
    });
  });
});

describe("CloseDialog: date first (#8689)", () => {
  /** A weekly dinner-only closure from 10:00 PM, edited on one date. */
  const DINNER_SERIES: AvailabilityBlock = {
    id: "series-1",
    targetKind: "service",
    venueServiceId: "vs-dinner",
    startsOn: "2026-10-01",
    endsOn: "2027-03-31",
    repeatWeekdays: [4],
    excludedDates: [],
    window: { version: 1, from: 1320, to: 2880 },
    source: "manual",
  };

  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    resetHarness();
    refresh.mockReset();
    setImpact(NO_BOOKINGS);
  });
  afterEach(() => vi.useRealTimers());

  /** Enabled, visible controls in the dialog: what the audit counted. */
  const controls = (root: HTMLElement) =>
    Array.from(
      root.querySelectorAll<HTMLInputElement>(
        "button, a[href], input:not([type=hidden]), select, textarea, [role=radio]"
      )
    ).filter((el) => !el.disabled && !el.closest("[hidden]"));

  it("opens on When with a date field and no armed primary until a date is chosen", async () => {
    await renderDialog({ initialDate: null });
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("combobox", { name: "Date" })).toHaveValue("");
    const primary = within(dialog).getByTestId("close-primary");
    expect(primary).toHaveTextContent(/^Choose a date$/);
    expect(primary).toBeDisabled();
    expect(within(dialog).queryByRole("combobox", { name: "Time" })).toBeNull();
    // Nothing was asked of the server for a closure that is not one yet.
    expect(fakeApi.availability.getClosureImpactV2).not.toHaveBeenCalled();
    expect(within(dialog).queryByText(/reservations?/)).toBeNull();
  });

  it("arms the primary once Tomorrow, Tonight or a date is chosen", async () => {
    await renderDialog({ initialDate: null, today: "2026-11-08" });
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Tomorrow" }));
    await settle();
    expect(within(dialog).getByTestId("close-primary")).toHaveTextContent("Close Mon, Nov 9");
    expect(within(dialog).getByTestId("close-primary")).toBeEnabled();
  });

  it("keeps Tonight armed when opened from the Tonight popover's emergency close", async () => {
    await renderDialog({ initialDate: null, startTonight: true, today: "2026-11-08" });
    const primary = within(screen.getByRole("dialog")).getByTestId("close-primary");
    expect(primary).toHaveTextContent("Close Sun, Nov 8");
    expect(primary).toBeEnabled();
  });

  it("collapses What to one line and expands it on Change", async () => {
    await renderDialog({ initialDate: null });
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Whole venue")).toBeInTheDocument();
    expect(within(dialog).queryByRole("radio")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Change" }));
    expect(
      within(dialog)
        .getAllByRole("radio")
        .map((r) => (r as HTMLInputElement).value)
    ).toEqual(["venue", "service", "section", "booking"]);
  });

  it("keeps the notes and canned messages behind one disclosure", async () => {
    await renderDialog({ initialDate: null });
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByLabelText(/Note for staff/)).toBeNull();
    expect(within(dialog).queryByLabelText(/Message for guests/)).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Closed due to weather" })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Add a note or message" }));
    expect(within(dialog).getByLabelText(/Note for staff/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Message for guests/)).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "Closed due to weather" })
    ).toBeInTheDocument();
  });

  it("keeps a note that is already written in view, without opening the disclosure", async () => {
    await renderDialog({
      initialDate: DATE,
      editing: {
        ...DINNER_SERIES,
        id: "edit-1",
        startsOn: DATE,
        endsOn: DATE,
        repeatWeekdays: [],
        staffNote: "Private party",
      },
    });
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Add a note or message" })).toHaveAttribute(
      "aria-expanded",
      "true"
    );
    expect(within(dialog).getByLabelText(/Note for staff/)).toHaveValue("Private party");
  });

  it("has at most 10 controls on first paint, the primary included", async () => {
    await renderDialog({ initialDate: null });
    const dialog = screen.getByRole("dialog");
    // The primary is off until a date is chosen, so it is not an enabled control yet. 9 until
    // availability-hub C2.4 made the date typeable: its calendar button (not a tab stop) is the
    // tenth, as it is on the hub's date check (breakdown Notes, 2026-11-13).
    expect(controls(dialog).length).toBeLessThanOrEqual(10);
  });

  it("turns a date and an end date into a range without choosing the kind first", async () => {
    create.mockResolvedValue(SAVED);
    await renderDialog({ initialDate: "2026-12-24" });
    const dialog = screen.getByRole("dialog");
    fireEvent.keyDown(within(dialog).getByRole("combobox", { name: "End date (optional)" }), {
      key: "ArrowDown",
    });
    fireEvent.click(
      Array.from(document.querySelectorAll<HTMLElement>('[data-date="2026-12-31"]')).at(-1)!
    );
    await settle();
    expect(within(dialog).getByRole("combobox", { name: "When" })).toHaveTextContent("Date range");
    // The End field is now the range's To: focus stays on it, not on the body.
    await waitFor(() => expect(within(dialog).getByRole("combobox", { name: "To" })).toHaveFocus());
    expect(within(dialog).getByTestId("close-primary")).toHaveTextContent(
      "Close Thu, Dec 24 – Thu, Dec 31"
    );
    fireEvent.click(within(dialog).getByTestId("close-primary"));
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(sent(create)[0]!.body.target.block).toMatchObject({
      startsOn: "2026-12-24",
      endsOn: "2026-12-31",
    });
  });

  it("takes a typed date and a typed end date (walkthroughs 11 and 12)", async () => {
    await renderDialog({ initialDate: null });
    const dialog = screen.getByRole("dialog");
    const date = within(dialog).getByRole("combobox", { name: "Date" });
    fireEvent.change(date, { target: { value: "2026-12-26" } });
    fireEvent.keyDown(date, { key: "Enter" });
    expect(within(dialog).getByTestId("close-primary")).toHaveTextContent("Close Sat, Dec 26");
    const end = within(dialog).getByRole("combobox", { name: "End date (optional)" });
    end.focus();
    fireEvent.change(end, { target: { value: "2027-01-02" } });
    fireEvent.keyDown(end, { key: "Enter" });
    expect(within(dialog).getByRole("combobox", { name: "When" })).toHaveTextContent("Date range");
    expect(within(dialog).getByTestId("close-primary")).toHaveTextContent(
      "Close Sat, Dec 26 – Sat, Jan 2"
    );
    await waitFor(() => expect(within(dialog).getByRole("combobox", { name: "To" })).toHaveFocus());
  });

  it("leaves focus where Tab sent it after a typed date is read on blur", async () => {
    await renderDialog({ initialDate: null });
    const dialog = screen.getByRole("dialog");
    const date = within(dialog).getByRole("combobox", { name: "Date" });
    await waitFor(() => expect(date).toHaveFocus());
    fireEvent.change(date, { target: { value: "2026-12-26" } });
    const tomorrow = within(dialog).getByRole("button", { name: "Tomorrow" });
    // Tab: focus moves on, and the field reads the typed date on its blur.
    await act(async () => {
      tomorrow.focus();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    await settle();
    expect(tomorrow).toHaveFocus();
    expect(within(dialog).getByTestId("close-primary")).toHaveTextContent("Close Sat, Dec 26");
  });

  it("opens prefilled on a date range", async () => {
    await renderDialog({
      initialDate: null,
      initialRange: { from: "2027-01-04", to: "2027-01-10" },
    });
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("combobox", { name: "When" })).toHaveTextContent("Date range");
    expect(within(dialog).getByTestId("close-primary")).toHaveTextContent(
      "Close Mon, Jan 4 – Sun, Jan 10"
    );
  });

  it("titles the dialog for the venue or the chosen target, so Close is not its name too", async () => {
    await renderDialog({ initialDate: null });
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Close the venue" })).toBeTruthy();
    await whatIs("One section");
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Section" }));
    fireEvent.click(screen.getByRole("option", { name: "Bar" }));
    expect(within(dialog).getByRole("heading", { name: "Close Bar" })).toBeTruthy();
    // Only the dismiss control is a bare "Close".
    expect(within(dialog).queryByRole("button", { name: /^Close$/ })).toBeNull();
  });

  it("moves focus into the dialog, onto the date field, on open", async () => {
    await renderDialog({ initialDate: null });
    const dialog = screen.getByRole("dialog");
    await waitFor(() =>
      expect(within(dialog).getByRole("combobox", { name: "Date" })).toHaveFocus()
    );
  });

  it("tells a reservation what became of it in the toast after Step 2", async () => {
    setImpact(IMPACT);
    create.mockResolvedValue({
      ruleId: "rule",
      version: 8,
      changeId: "c",
      outcomes: { cancel: 14, move: 0, keep_notify: 0, keep_silent: 0 },
    });
    await renderDialog({ initialDate: DATE });
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
    fireEvent.click(within(dialog).getByRole("radio", { name: /Cancel, notify & refund/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Close and cancel 14" }));
    expect(
      await screen.findByText("Closed on Thu, Dec 24 · 14 bookings cancelled and notified")
    ).toBeTruthy();
  });

  it("puts focus on the main region after a save when the opener is gone, not on the body", async () => {
    const main = document.createElement("main");
    main.id = "main-content";
    main.tabIndex = -1;
    document.body.appendChild(main);
    create.mockResolvedValue(SAVED);
    const view = await renderDialog({ initialDate: DATE, onClose: () => view.unmount() });
    fireEvent.click(within(screen.getByRole("dialog")).getByTestId("close-primary"));
    await waitFor(() => expect(main).toHaveFocus());
    main.remove();
  });
});
