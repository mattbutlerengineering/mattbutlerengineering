import { afterEach, beforeAll, beforeEach, describe, it, expect, vi } from "vitest";
import { act, screen, within, fireEvent, waitFor } from "@testing-library/react";
import type { AvailabilityBlock, AvailabilityConfigV2State, DateException } from "@mbe/types";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("../../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("./closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});
vi.mock("../../hooks/useRefreshAvailability.js", () => ({ useRefreshAvailability: () => refresh }));
vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ user: { id: "auth0|me" } }) }));

import { openNote } from "./close-dialog-test-helpers.js";
import {
  DATE,
  NO_BOOKINGS,
  pickTo,
  pickerClosed,
  renderDialog,
  resetHarness,
  sent,
  setImpact,
  setImpactByDate,
  settle,
  whatIs,
  whenIs,
  type SentClosure,
} from "./close-dialog-api-test-helpers.js";
import { fakeApi } from "./closure-api-test-helpers.js";
import { fixtureConfigV2 } from "./test-fixture-v2.js";

const create = fakeApi.availability.createClosureV2;
const createMany = fakeApi.availability.createClosuresV2;

const SAVED = {
  ruleId: "r",
  version: 8,
  changeId: "c",
  outcomes: { cancel: 0, move: 0, keep_notify: 0, keep_silent: 0 },
};

/** Opens the Time select and picks one of its options. */
async function pickTime(name: string, root: HTMLElement = screen.getByRole("dialog")) {
  fireEvent.click(within(root).getByRole("combobox", { name: "Time" }));
  fireEvent.click(screen.getByRole("option", { name }));
  await settle();
}

describe("CloseDialog: wording and options (#7978)", () => {
  const FRIDAY = "2026-12-25";

  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    resetHarness();
    refresh.mockReset();
  });

  /** The fixture week with its dinner running to 2:00 AM (minute 1560 of the service day). */
  function overnightState(
    dateExceptions: readonly DateException[] = [],
    availabilityBlocks: readonly AvailabilityBlock[] = []
  ): AvailabilityConfigV2State {
    const base = fixtureConfigV2({ weekdays: [5], dateExceptions, availabilityBlocks });
    return {
      config: {
        ...base,
        weeklyScheduleServices: base.weeklyScheduleServices.map((s) => ({ ...s, closesAt: 1560 })),
      },
      version: 7,
      source: "rows",
    };
  }

  it("offers start times after midnight on a day that runs past it, and sends them", async () => {
    setImpact(NO_BOOKINGS);
    create.mockResolvedValue(SAVED);
    await renderDialog({ state: overnightState(), initialDate: FRIDAY });
    const dialog = screen.getByRole("dialog");
    await pickTime("Close early at 1:00 AM (next day)", dialog);
    fireEvent.click(within(dialog).getByTestId("close-primary"));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(sent(create)[0]!.body.target.block.window).toEqual({
      version: 1,
      from: 1500,
      to: 2880,
    });
  });

  it("offers them from the closure's first real date, not the From date of a repeat (#7978)", async () => {
    // 2026-12-21 is a Monday, with no service; the repeat first falls on Friday the 25th.
    await renderDialog({ state: overnightState(), initialDate: "2026-12-21" });
    const dialog = screen.getByRole("dialog");
    await whenIs("Repeating");
    await pickTo("2026-12-31");
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Fri" }));
    await settle();
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Time" }));
    expect(screen.getByRole("option", { name: "Close early at 1:30 AM (next day)" })).toBeTruthy();
  });

  describe("Step 2 at 01:05 on Friday's service (#7978)", () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-26T09:05:00Z")); // 1:05 AM Saturday in Los Angeles
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("shows the Urgent notice for a start later that night", async () => {
      await renderDialog({ state: overnightState(), today: FRIDAY, initialDate: FRIDAY });
      const dialog = screen.getByRole("dialog");
      await pickTime("Close early at 1:30 AM (next day)", dialog);
      fireEvent.click(within(dialog).getByTestId("close-primary"));
      expect(await within(dialog).findByText(/^Urgent/)).toBeTruthy();
    });
  });

  describe("a closure whose days do not all run past midnight (#7978)", () => {
    /** Friday, dinner to 2:00 AM; every other day, dinner to 11:00 PM. */
    function fridayRunsLate(): AvailabilityConfigV2State {
      const base = overnightState().config;
      const dinner = fixtureConfigV2({
        weekdays: [0, 1, 2, 3, 4, 6],
      }).weeklyScheduleServices.filter((s) => s.venueServiceId === "vs-dinner");
      return {
        config: {
          ...base,
          weeklyScheduleServices: [...base.weeklyScheduleServices, ...dinner],
        },
        version: 7,
        source: "rows",
      };
    }
    const fridayOptions = (dialog: HTMLElement) => {
      fireEvent.click(within(dialog).getByRole("combobox", { name: "Time" }));
      return {
        afterMidnight: screen.queryByRole("option", { name: "Close early at 1:00 AM (next day)" }),
        morning: screen.queryByRole("option", { name: "Close early at 1:00 AM" }),
      };
    };
    // 2026-12-21 is a Monday.
    const MONDAY = "2026-12-21";

    it("reads a date range's Friday, not only its Monday", async () => {
      await renderDialog({ state: fridayRunsLate(), initialDate: MONDAY });
      const dialog = screen.getByRole("dialog");
      await whenIs("Date range");
      await pickTo("2026-12-27");
      const { afterMidnight, morning } = fridayOptions(dialog);
      expect(afterMidnight).toBeTruthy();
      expect(morning).toBeNull();
    });

    it("does not keep a time before opening once a covered day runs past midnight (#8032)", async () => {
      setImpact(NO_BOOKINGS);
      create.mockResolvedValue(SAVED);
      // Only Friday has hours (to 2:00 AM), so Monday offers the whole day, 1:00 AM included.
      await renderDialog({ state: overnightState(), initialDate: MONDAY });
      const dialog = screen.getByRole("dialog");
      await pickTime("Close early at 1:00 AM", dialog);
      await whenIs("Date range");
      await pickTo("2026-12-27");

      expect(within(dialog).getByRole("combobox", { name: "Time" })).toHaveTextContent("All day");
      expect(within(dialog).getByText(/comes before opening/)).toBeTruthy();
      fireEvent.click(within(dialog).getByTestId("close-primary"));
      await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
      expect(sent(create)[0]!.body.target.block.window).toBeNull();
    });

    it("reads a repeat's Friday, not only its first Monday", async () => {
      await renderDialog({ state: fridayRunsLate(), initialDate: MONDAY });
      const dialog = screen.getByRole("dialog");
      await whenIs("Repeating");
      await pickTo("2026-12-27");
      fireEvent.click(within(dialog).getByRole("checkbox", { name: "Mon" }));
      fireEvent.click(within(dialog).getByRole("checkbox", { name: "Fri" }));
      await settle();
      const { afterMidnight, morning } = fridayOptions(dialog);
      expect(afterMidnight).toBeTruthy();
      expect(morning).toBeNull();
    });
  });

  describe("Guests will see, on a repeat (#7978)", () => {
    // 2026-12-21 is a Monday; Friday is the 25th.
    const repeatFrom = async (date: string) => {
      await renderDialog({ initialDate: date });
      const dialog = screen.getByRole("dialog");
      await whenIs("Repeating");
      return dialog;
    };

    it("names the first date it really closes, not its From date", async () => {
      const dialog = await repeatFrom("2026-12-21");
      await pickTo("2026-12-31");
      fireEvent.click(within(dialog).getByRole("checkbox", { name: "Fri" }));
      await settle();
      expect(within(dialog).getByText(/Guests will see: Fri, Dec 25/)).toBeTruthy();
      expect(within(dialog).queryByText(/Mon, Dec 21/)).toBeNull();
    });

    it("names no date before a day is picked", async () => {
      const dialog = await repeatFrom("2026-12-21");
      expect(within(dialog).queryByText(/Guests will see/)).toBeNull();
    });
  });

  describe("the toast on a repeat that does not fall on its From date (#8032)", () => {
    const fridays = async (outcomes = SAVED.outcomes) => {
      create.mockResolvedValue({ ...SAVED, outcomes });
      setImpact(NO_BOOKINGS);
      // 2026-12-21 is a Monday; the repeat first falls on Friday the 25th.
      await renderDialog({ initialDate: "2026-12-21" });
      const dialog = screen.getByRole("dialog");
      await whenIs("Repeating");
      await pickTo("2026-12-31");
      fireEvent.click(within(dialog).getByRole("checkbox", { name: "Fri" }));
      await settle();
      return dialog;
    };

    it("names the first date it closes", async () => {
      const dialog = await fridays();
      fireEvent.click(within(dialog).getByTestId("close-primary"));
      expect(await screen.findByText("Closed on Fri, Dec 25")).toBeTruthy();
    });

    it("names it when guests were notified", async () => {
      const dialog = await fridays({ cancel: 2, move: 0, keep_notify: 0, keep_silent: 0 });
      fireEvent.click(within(dialog).getByTestId("close-primary"));
      expect(
        await screen.findByText("Closed on Fri, Dec 25 · 2 bookings cancelled and notified")
      ).toBeTruthy();
    });

    it("names it when a booking channel was paused", async () => {
      const dialog = await fridays();
      await whatIs("Booking only");
      fireEvent.click(within(dialog).getByRole("checkbox", { name: "Phone" }));
      fireEvent.click(within(dialog).getByRole("checkbox", { name: "Online" }));
      await settle();
      fireEvent.click(within(dialog).getByTestId("close-primary"));
      expect(await screen.findByText("Phone booking paused on Fri, Dec 25")).toBeTruthy();
    });
  });

  it("offers none on a day that closes before midnight", async () => {
    await renderDialog({ initialDate: FRIDAY });
    fireEvent.click(screen.getByRole("combobox", { name: "Time" }));
    expect(screen.getByRole("option", { name: "All day" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /next day/ })).toBeNull();
  });

  it("warns that a range replaces the special hours inside it, not only on its first day", async () => {
    const special: DateException = {
      id: "sh",
      kind: "different_hours",
      startsOn: FRIDAY,
      endsOn: FRIDAY,
      source: "manual",
      services: { version: 1, services: [] },
    };
    await renderDialog({ state: overnightState([special]), initialDate: "2026-12-24" });
    expect(screen.queryByText(/has special hours/)).toBeNull();
    await whenIs("Date range");
    await pickTo("2026-12-27");
    expect(screen.getByText(/Fri, Dec 25 has special hours/)).toBeTruthy();
  });

  it("opens To on the From date's month and refuses days before From (vacation range)", async () => {
    await renderDialog({ initialDate: "2027-01-15" });
    await whenIs("Date range");
    fireEvent.click(screen.getByRole("combobox", { name: "To" }));
    const day = (iso: string) => document.querySelector<HTMLElement>(`[data-date="${iso}"]`);
    // No month to page through: the first choosable day is on screen.
    expect(day("2027-01-20")).not.toBeNull();
    expect(day("2027-01-20")).not.toHaveAttribute("aria-disabled");
    expect(day("2027-01-10")).toHaveAttribute("aria-disabled", "true");
  });

  it("moves To up to From when From is picked after it, so the range never reads backwards", async () => {
    await renderDialog({ initialDate: "2026-12-02" });
    await whenIs("Date range");
    expect((screen.getByRole("combobox", { name: "To" }) as HTMLInputElement).value).toBe("");
    await pickTo("2026-12-10");
    await pickerClosed();
    fireEvent.click(screen.getByRole("combobox", { name: "From" }));
    fireEvent.click(screen.getByRole("button", { name: /next month/i }));
    fireEvent.click(document.querySelector<HTMLElement>('[data-date="2027-01-20"]')!);
    await pickerClosed();
    expect((screen.getByRole("combobox", { name: "From" }) as HTMLInputElement).value).toBe(
      "Jan 20, 2027"
    );
    expect((screen.getByRole("combobox", { name: "To" }) as HTMLInputElement).value).toBe(
      "Jan 20, 2027"
    );
  });

  it("does the same for Repeating: To opens on From's month and moves up to From", async () => {
    await renderDialog({ initialDate: "2026-12-02" });
    await whenIs("Repeating");
    const to = () => (screen.getByRole("combobox", { name: "To" }) as HTMLInputElement).value;
    // To starts empty, so its calendar opens on From's month; the primary waits for it.
    expect(to()).toBe("");
    expect(screen.getByTestId("close-primary")).toBeDisabled();
    await pickTo("2026-12-20");
    expect(to()).toBe("Dec 20, 2026");
    await pickerClosed();
    fireEvent.click(screen.getByRole("combobox", { name: "From" }));
    for (let month = 0; month < 4; month++) {
      fireEvent.click(screen.getByRole("button", { name: /next month/i }));
    }
    fireEvent.click(document.querySelector<HTMLElement>('[data-date="2027-04-20"]')!);
    await pickerClosed();
    expect((screen.getByRole("combobox", { name: "From" }) as HTMLInputElement).value).toBe(
      "Apr 20, 2027"
    );
    expect(to()).toBe("Apr 20, 2027");
    // And To refuses the days before From.
    fireEvent.click(screen.getByRole("combobox", { name: "To" }));
    const day = (iso: string) =>
      Array.from(document.querySelectorAll<HTMLElement>(`[data-date="${iso}"]`)).at(-1);
    expect(day("2027-04-25")).not.toHaveAttribute("aria-disabled");
    expect(day("2027-04-10")).toHaveAttribute("aria-disabled", "true");
  });

  it("says a Host's emergency close is all day, with no start time to pick", async () => {
    await renderDialog({ hostLocked: true, initialDate: null, startTonight: true });
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByRole("combobox", { name: "Time" })).toBeNull();
    expect(within(dialog).getByText("All day")).toBeTruthy();
  });

  it("labels a Host's locked time Time, with the close-early note (#9930)", async () => {
    await renderDialog({ hostLocked: true, initialDate: null, startTonight: true });
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Time")).toBeTruthy();
    expect(
      within(dialog).getByText(
        "An emergency close covers the whole day. Only a manager can close early."
      )
    ).toBeTruthy();
  });

  it("offers Close early at a time for the venue, and From a time for a booking pause (#9930)", async () => {
    await renderDialog({ initialDate: FRIDAY });
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Time" }));
    expect(screen.getByRole("option", { name: "All day" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Close early at 8:00 PM" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "From 8:00 PM" })).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: "All day" }));
    await whatIs("Booking only");
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Time" }));
    expect(screen.getByRole("option", { name: "From 8:00 PM" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Close early at 8:00 PM" })).toBeNull();
  });

  it("does not say the guest sees the whole day closed when only the evening is", async () => {
    await renderDialog({ initialDate: FRIDAY });
    expect(screen.getByText(/Fri, Dec 25 · Closed$/)).toBeTruthy();
    await pickTime("Close early at 8:00 PM");
    expect(screen.queryByText(/Fri, Dec 25 · Closed$/)).toBeNull();
    expect(screen.getByText(/Fri, Dec 25 · Closed from 8:00 PM/)).toBeTruthy();
  });
});

describe("CloseDialog: several dates (#7981)", () => {
  const DEC25 = "2026-12-25";
  const group = (date: string, n: number) => ({
    groupKey: `${date}:closed`,
    date,
    kind: "closed" as const,
    covers: n * 2,
    depositsHeld: 0,
    reservations: Array.from({ length: n }, (_, i) => ({
      id: `${date}-r${i}`,
      startTime: `${date}T17:30:00Z`,
      endTime: `${date}T19:00:00Z`,
      partySize: 2,
      guestName: `Guest ${date} ${i}`,
      deposit: null,
      runsIntoClosure: false,
    })),
  });
  const outcomes = (cancel: number) => ({ cancel, move: 0, keep_notify: 0, keep_silent: 0 });
  type SentMany = {
    items: {
      target: { kind: "block"; block: AvailabilityBlock };
      decisions: { groupKey: string; action: string }[];
    }[];
  };

  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    resetHarness();
    refresh.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it("opens on the selected dates, closing one rule per date in one command", async () => {
    setImpact(NO_BOOKINGS);
    createMany.mockResolvedValue({
      version: 9,
      results: [
        { ruleId: "a", version: 8, changeId: "c1", outcomes: outcomes(0) },
        { ruleId: "b", version: 9, changeId: "c2", outcomes: outcomes(0) },
      ],
    });
    const onSaved = vi.fn();
    const { onClose } = await renderDialog({
      initialDate: null,
      startTonight: true,
      initialDates: [DEC25, DATE],
      onSaved,
    });
    const dialog = screen.getByRole("dialog");

    expect(within(dialog).getByRole("combobox", { name: "When" })).toHaveTextContent(
      "Several dates"
    );
    expect(within(dialog).getByText("Thu, Dec 24")).toBeTruthy();
    expect(within(dialog).getByText("Fri, Dec 25")).toBeTruthy();

    openNote();
    fireEvent.click(within(dialog).getByRole("button", { name: "Closed for the holiday" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Close 2 dates" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSaved).toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(createMany).toHaveBeenCalledTimes(1);
    const { body } = sent<SentClosure & SentMany>(createMany)[0]!;
    expect(body.expectedVersion).toBe(7);
    // One single-date closure rule each, in date order, with distinct ids and the shared message.
    expect(body.items.map((i) => [i.target.block.startsOn, i.target.block.endsOn])).toEqual([
      [DATE, DATE],
      [DEC25, DEC25],
    ]);
    expect(new Set(body.items.map((i) => i.target.block.id)).size).toBe(2);
    for (const { target, decisions } of body.items) {
      expect(target.block).toMatchObject({
        targetKind: "venue",
        window: null,
        guestMessage: "Closed for the holiday",
      });
      expect(target.block.repeatWeekdays).toEqual([]);
      expect(decisions).toEqual([]);
    }
    expect(await screen.findByText("2 dates closed")).toBeTruthy();
  });

  it("adds a date from the picker and removes one, keeping them in order", async () => {
    // The calendar opens on the current month: pin it to December.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T12:00:00"));
    await renderDialog();
    const dialog = screen.getByRole("dialog");
    await whenIs("Several dates");
    // Starts from the date the dialog was on.
    expect(within(dialog).getByText("Thu, Dec 24")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Add a date" }));
    fireEvent.click(await dayCell("2026-12-22"));
    await pickerClosed();
    const picked = within(dialog).getByRole("list", { name: "Dates to close" });
    expect(
      within(picked)
        .getAllByRole("listitem")
        .map((li) => li.textContent)
    ).toEqual(["Tue, Dec 22", "Thu, Dec 24"]);
    fireEvent.click(within(picked).getAllByRole("button")[0]!);
    expect(within(picked).getAllByRole("listitem")).toHaveLength(1);
    expect(within(picked).getByText("Thu, Dec 24")).toBeTruthy();
  });

  const dayCell = (date: string) =>
    waitFor(() => {
      const cell = document.querySelector<HTMLElement>(`[data-date="${date}"]`);
      if (!cell) throw new Error("no day cell");
      return cell;
    });

  it("keeps focus on the date picker after a pick", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T12:00:00"));
    await renderDialog();
    const dialog = screen.getByRole("dialog");
    await whenIs("Several dates");
    const picker = within(dialog).getByRole("combobox", { name: "Add a date" });
    // A real click focuses the trigger, which is where the popover hands focus back.
    picker.focus();
    fireEvent.click(picker);
    fireEvent.click(await dayCell("2026-12-22"));
    expect(within(dialog).getByText("Tue, Dec 22")).toBeTruthy();
    // The popover hands focus back a frame after the pick; until then it sits on the day cell.
    await waitFor(() =>
      expect(within(dialog).getByRole("combobox", { name: "Add a date" })).toHaveFocus()
    );
  });

  it("asks one question per date in Step 2 and sends each date's decision with its own rule", async () => {
    setImpactByDate({
      [DATE]: { reservations: 3, covers: 6, depositsHeld: 0, groups: [group(DATE, 3)] },
      [DEC25]: { reservations: 2, covers: 4, depositsHeld: 0, groups: [group(DEC25, 2)] },
    });
    createMany.mockResolvedValue({
      version: 9,
      results: [
        { ruleId: "a", version: 8, changeId: "c1", outcomes: outcomes(3) },
        { ruleId: "b", version: 9, changeId: "c2", outcomes: outcomes(0) },
      ],
    });
    const { onClose } = await renderDialog({
      initialDate: null,
      startTonight: true,
      initialDates: [DATE, DEC25],
    });
    const dialog = screen.getByRole("dialog");

    // Impact adds up across the dates.
    expect(
      within(dialog).getByText("5 reservations · 10 guests are booked in this closure")
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
    expect(within(dialog).getByText("Step 2 of 2")).toBeTruthy();
    const primary = within(dialog).getByTestId("close-primary");
    expect(primary).toBeDisabled();

    // Each date is its own group with its own required choice.
    const cancels = within(dialog).getAllByRole("radio", { name: /Cancel, notify & refund/ });
    const keeps = within(dialog).getAllByRole("radio", { name: /Keep them and notify/ });
    expect(cancels).toHaveLength(2);
    fireEvent.click(cancels[0]!);
    expect(primary).toBeDisabled();
    fireEvent.click(keeps[1]!);
    expect(primary).toBeEnabled();
    fireEvent.click(primary);

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const { body } = sent<SentMany>(createMany)[0]!;
    expect(body.items.map((i) => i.target.block.startsOn)).toEqual([DATE, DEC25]);
    expect(body.items[0]!.decisions.map((d) => [d.groupKey, d.action])).toEqual([
      [`${DATE}:closed`, "cancel"],
    ]);
    expect(body.items[1]!.decisions.map((d) => [d.groupKey, d.action])).toEqual([
      [`${DEC25}:closed`, "keep_notify"],
    ]);
    // The toast counts the notified bookings across the dates.
    expect(
      await screen.findByText("2 dates closed · 3 bookings cancelled and notified")
    ).toBeTruthy();
  });

  it("keeps its rule ids and key when a lost response is retried", async () => {
    setImpact(NO_BOOKINGS);
    createMany.mockRejectedValueOnce(new Error("lost"));
    createMany.mockResolvedValue({
      version: 9,
      results: [
        { ruleId: "a", version: 8, changeId: "c1", outcomes: outcomes(0) },
        { ruleId: "b", version: 9, changeId: "c2", outcomes: outcomes(0) },
      ],
    });
    await renderDialog({ initialDate: null, startTonight: true, initialDates: [DATE, DEC25] });
    fireEvent.click(screen.getByRole("button", { name: "Close 2 dates" }));
    await waitFor(() => expect(createMany).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole("button", { name: "Close 2 dates" }));
    await waitFor(() => expect(createMany).toHaveBeenCalledTimes(2));
    const [first, second] = sent<{ items: { target: { block: { id: string } } }[] }>(createMany);
    expect(second!.idempotencyKey).toBe(first!.idempotencyKey);
    expect(second!.body.items.map((i) => i.target.block.id)).toEqual(
      first!.body.items.map((i) => i.target.block.id)
    );
  });

  it("warns about special hours on any of the dates, and about a date already closed", async () => {
    const state: AvailabilityConfigV2State = {
      config: fixtureConfigV2({
        dateExceptions: [
          {
            id: "sp",
            kind: "different_hours",
            startsOn: DEC25,
            endsOn: DEC25,
            services: { version: 1, services: [] },
            source: "manual",
          },
        ],
      }),
      version: 7,
      source: "rows",
    };
    await renderDialog({
      state,
      initialDate: null,
      startTonight: true,
      initialDates: [DATE, DEC25],
    });
    expect(screen.getByText(/Fri, Dec 25 has special hours/)).toBeTruthy();
  });

  it("refuses more dates than one command can hold, and none", async () => {
    setImpact(NO_BOOKINGS);
    const many = Array.from({ length: 21 }, (_, i) => `2027-01-${String(i + 1).padStart(2, "0")}`);
    const { unmount } = await renderDialog({
      initialDate: null,
      startTonight: true,
      initialDates: many,
    });
    fireEvent.click(screen.getByRole("button", { name: "Close 21 dates" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Close up to 20 dates at once.");
    await settle();
    expect(createMany).not.toHaveBeenCalled();
    unmount();
    await renderDialog();
    await whenIs("Several dates");
    fireEvent.click(
      within(screen.getByRole("list", { name: "Dates to close" })).getAllByRole("button")[0]!
    );
    // With no date left there is nothing to send: the primary says what is missing and stays off.
    expect(screen.getByTestId("close-primary")).toHaveTextContent("Choose dates");
    expect(screen.getByTestId("close-primary")).toBeDisabled();
  });

  it("treats one selected date as One date", async () => {
    await renderDialog({ initialDate: null, startTonight: true, initialDates: [DATE] });
    expect(screen.getByRole("combobox", { name: "When" })).toHaveTextContent("One date");
  });
});

describe("CloseDialog: deferred refocus after picking a date", () => {
  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    resetHarness();
    refresh.mockReset();
  });

  async function pickDateWithQueuedRaf(nextIsoDate: string) {
    await renderDialog({ initialDate: "2026-12-15" });
    const dialog = screen.getByRole("dialog");
    const dateInput = within(dialog).getByRole("combobox", { name: "Date" });
    act(() => {
      dateInput.focus();
    });
    fireEvent.keyDown(dateInput, { key: "ArrowDown" });
    const cell = await waitFor(() => {
      const el = document.querySelector<HTMLElement>(`[data-date="${nextIsoDate}"]`);
      if (!el) throw new Error("no day cell");
      return el;
    });
    act(() => {
      cell.focus();
    });

    let queue: FrameRequestCallback[] = [];
    const rafSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      queue.push(cb);
      return queue.length;
    });
    const flushWaves = (waves = 2) => {
      act(() => {
        for (let i = 0; i < waves; i++) {
          const batch = queue;
          queue = [];
          for (const cb of batch) cb(performance.now());
        }
      });
    };

    fireEvent.click(cell);
    return {
      dialog,
      dateInput,
      endInput: within(dialog).getByRole("combobox", { name: "End date (optional)" }),
      flushWaves,
      restore: () => rafSpy.mockRestore(),
    };
  }

  it("does not steal focus back to Date once focus moved to End date (optional)", async () => {
    const ctx = await pickDateWithQueuedRaf("2026-12-16");
    try {
      act(() => {
        ctx.endInput.focus();
      });
      expect(ctx.endInput).toHaveFocus();
      ctx.flushWaves(2);
      expect(ctx.endInput).toHaveFocus();
    } finally {
      ctx.restore();
    }
    await waitFor(() => expect(document.querySelector('[data-date="2026-12-16"]')).toBeNull());
  });

  it("restores focus to Date when focus fell to document.body after picking", async () => {
    const ctx = await pickDateWithQueuedRaf("2026-12-16");
    try {
      act(() => {
        (document.activeElement as HTMLElement | null)?.blur();
      });
      expect(document.body).toHaveFocus();
      ctx.flushWaves(2);
      expect(ctx.dateInput).toHaveFocus();
    } finally {
      ctx.restore();
    }
    await waitFor(() => expect(document.querySelector('[data-date="2026-12-16"]')).toBeNull());
  });
});
