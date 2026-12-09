import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { axe } from "vitest-axe";
import type { AvailabilityConfigState, DateRule } from "@mbe/types";

vi.mock("../../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("./closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});
vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ user: { id: "auth0|me" } }) }));

import { fakeApi } from "./closure-api-test-helpers.js";
import {
  STATE,
  openRemove,
  pickFilter,
  renderTab,
  setupSpecialDatesCase,
  stateWith,
  summary,
  venueId,
} from "./special-dates-tab-test-helpers.js";

const { availability } = fakeApi;

const REMOVE_XMAS = "Remove closure for Thu, Dec 24";

/** Row actions and wording: filters, refunds, the call list, and a date another closure holds. */
describe("SpecialDatesTab rows", () => {
  setupSpecialDatesCase();

  it("filters to repeating closures", async () => {
    await renderTab();
    pickFilter("Repeating");
    expect(screen.queryByText("Sent 11 · Rebooked 1 · Unreachable 2")).toBeNull();
    expect(screen.getByText("Closed · Repeating")).toBeTruthy();
  });

  it("shows the empty state when nothing matches", async () => {
    await renderTab();
    pickFilter("Past");
    expect(screen.getByText("No special dates")).toBeTruthy();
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
    const withSecond = stateWith([...STATE.config.dateRules, second]);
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
      fireEvent.click(screen.getAllByRole("button", { name: REMOVE_XMAS })[0]!);

    it("says the date stays closed and offers no notice to rebook it", async () => {
      await renderTab(true, withSecond);
      openXmas();
      const dialog = screen.getByRole("dialog");

      expect(within(dialog).getByText("Stays closed on Thu, Dec 24: Whole venue.")).toBeTruthy();
      expect(within(dialog).queryByText(/Guests can book again/)).toBeNull();
      expect(within(dialog).getByText(/another still closes these dates/)).toBeTruthy();
      expect(within(dialog).queryByRole("checkbox")).toBeNull();
    });

    it("tells no guest, and the toast does not claim it reopened", async () => {
      availability.reopenClosure.mockResolvedValue({
        version: 6,
        changeId: "c",
        notified: 0,
        stillClosed: stillClosed(true),
      });
      await renderTab(true, withSecond);
      openXmas();
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Reopen" }));

      await waitFor(() => expect(availability.reopenClosure).toHaveBeenCalledTimes(1));
      expect(availability.reopenClosure.mock.calls[0]![2]).toBe(false);
      expect(
        await screen.findByText(
          "Closure removed: Thu, Dec 24. Not reopened. Stays closed on Thu, Dec 24: Whole venue."
        )
      ).toBeTruthy();
      expect(screen.queryByText("Thu, Dec 24 reopened")).toBeNull();
    });

    it("takes the server's word in the toast when a closure arrived after the page loaded", async () => {
      availability.reopenClosure.mockResolvedValue({
        version: 6,
        changeId: "c",
        notified: 0,
        stillClosed: stillClosed(true),
      });
      await renderTab();
      openXmas();
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Reopen" }));

      expect(
        await screen.findByText(
          "Closure removed: Thu, Dec 24. Not reopened. Stays closed on Thu, Dec 24: Whole venue."
        )
      ).toBeTruthy();
    });

    it("says which date of a range stays closed, and still offers the notice", async () => {
      availability.listClosures.mockResolvedValue([summary("week")]);
      const week: DateRule = {
        ...second,
        id: "week",
        startsOn: "2026-12-23",
        endsOn: "2026-12-26",
      };
      const day: DateRule = { ...second, id: "day", startsOn: "2026-12-25", endsOn: "2026-12-25" };
      availability.reopenClosure.mockResolvedValue({
        version: 6,
        changeId: "c",
        notified: 1,
        stillClosed: stillClosed(false, ["2026-12-25"]),
      });
      await renderTab(true, stateWith([week, day]));
      const dialog = openRemove("Remove closure for Wed, Dec 23 to Sat, Dec 26");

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
      availability.reopenClosure.mockResolvedValue({
        version: 6,
        changeId: "c",
        notified: 2,
        stillClosed: { everyDate: false, by: [] },
      });
      await renderTab();
      openXmas();
      const dialog = screen.getByRole("dialog");
      expect(within(dialog).queryByText(/Stays closed/)).toBeNull();
      fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));
      expect(await screen.findByText("Thu, Dec 24 reopened")).toBeTruthy();
    });
  });

  it("names each failed refund with its guest and amount beside Retry", async () => {
    availability.listClosures.mockResolvedValue([
      summary("xmas", {
        refundFailed: 2,
        refundFailures: [
          { outcomeId: "o-1", guestName: "Rivera", amountCents: 4000, currency: "usd" },
          { outcomeId: "o-2", guestName: null, amountCents: null, currency: null },
        ],
      }),
    ]);
    await renderTab();
    expect(screen.getByText("Refund failed: Rivera ($40.00), Unnamed guest")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry refunds" })).toBeTruthy();
  });

  it("keeps a retry for a Tonight close-early whose rule ended", async () => {
    availability.listClosures.mockResolvedValue([summary("tonight-1", { refundPending: 2 })]);
    await renderTab();
    expect(screen.getByText("Earlier closure")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Retry refunds" }));

    await waitFor(() =>
      expect(availability.retryClosureRefunds).toHaveBeenCalledWith(venueId, "tonight-1")
    );
  });

  const rivera = {
    outcomeId: "o-2",
    reservationId: "r-2",
    guestName: "Rivera",
    partySize: 4,
    startTime: "2026-12-25T01:30:00.000Z",
    guestPhone: "+15555550100",
  };

  it("offers the call list only where guests are unreachable, and lists just those guests", async () => {
    availability.listClosures.mockResolvedValue([
      summary("xmas", { unreachable: 1 }),
      summary("mondays", { unreachable: 0 }),
    ]);
    availability.closureCallList.mockResolvedValue([rivera]);
    await renderTab();
    const buttons = screen.getAllByRole("button", { name: "Call list for Thu, Dec 24" });
    expect(buttons).toHaveLength(1);

    fireEvent.click(buttons[0]!);

    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByText("Rivera")).toBeTruthy();
    expect(within(dialog).getByText("+15555550100")).toBeTruthy();
    expect(within(dialog).getAllByRole("row")).toHaveLength(2);
  });

  it("shows the date of each booking, since one list can span several days (#7978)", async () => {
    availability.listClosures.mockResolvedValue([summary("mondays", { unreachable: 2 })]);
    availability.closureCallList.mockResolvedValue([
      { ...rivera, outcomeId: "o-1", reservationId: "r-1", startTime: "2027-01-06T01:30:00.000Z" },
      {
        outcomeId: "o-2",
        reservationId: "r-2",
        guestName: "Okafor",
        partySize: 2,
        startTime: "2027-01-13T01:30:00.000Z",
        guestPhone: null,
      },
    ]);
    await renderTab();
    fireEvent.click(screen.getByRole("button", { name: /^Call list for/ }));

    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByRole("columnheader", { name: "Date" })).toBeTruthy();
    expect(await within(dialog).findByText("Tue, Jan 5")).toBeTruthy();
    expect(within(dialog).getByText("Tue, Jan 12")).toBeTruthy();
  });

  it("prints the call list from a chrome-free copy, only while the dialog is open", async () => {
    availability.listClosures.mockResolvedValue([summary("xmas", { unreachable: 1 })]);
    availability.closureCallList.mockResolvedValue([rivera]);
    await renderTab();
    expect(document.querySelector("[data-call-list-print]")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Call list for Thu, Dec 24" }));

    const printCopy = await waitFor(() => {
      const el = document.querySelector<HTMLElement>("[data-call-list-print]");
      if (!el) throw new Error("no print copy yet");
      return el;
    });
    expect(printCopy.parentElement).toBe(document.body);
    expect(await within(printCopy).findByText("Rivera")).toBeTruthy();
    expect(document.body.hasAttribute("data-printing-call-list")).toBe(true);

    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]!);
    await waitFor(() => expect(document.querySelector("[data-call-list-print]")).toBeNull());
    expect(document.body.hasAttribute("data-printing-call-list")).toBe(false);
  });

  it("hides Remove and Retry from a Host but keeps the call list", async () => {
    availability.listClosures.mockResolvedValue([summary("xmas", { refundFailed: 1 })]);
    await renderTab(false);
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry refunds" })).toBeNull();
    expect(screen.getByRole("button", { name: "Call list for Thu, Dec 24" })).toBeTruthy();
  });

  describe("the venue's own dates first, one vocabulary (#8692)", () => {
    const only = (rule: DateRule): AvailabilityConfigState => stateWith([rule]);
    const pause = {
      id: "pause",
      kind: "closure",
      targetKind: "booking",
      bookingTypes: ["online"],
      startsOn: "2026-12-10",
      endsOn: "2026-12-10",
    } as DateRule;

    it("lists the venue's own dates before the holidays, which are one collapsed line", async () => {
      await renderTab();
      const row = screen.getByText("Thu, Dec 24");
      const holidays = screen.getByRole("region", { name: "Upcoming holidays" });
      expect(row.compareDocumentPosition(holidays) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(within(holidays).getByText(/holidays? not planned$/)).toBeTruthy();
      expect(within(holidays).getAllByRole("button")).toHaveLength(1);
    });

    it("hides the holidays unless the filter is All", async () => {
      await renderTab();
      for (const filter of ["Closures", "Special hours", "Repeating", "Past"]) {
        pickFilter(filter);
        expect(screen.queryByRole("region", { name: "Upcoming holidays" })).toBeNull();
      }
      pickFilter("All");
      expect(screen.getByRole("region", { name: "Upcoming holidays" })).toBeTruthy();
    });

    it("names a repeating closure's weekdays in its row", async () => {
      await renderTab();
      expect(screen.getByText("Every Monday, Jan 5 to Mar 30")).toBeTruthy();
    });

    it("asks to resume, not reopen, when a booking pause is removed", async () => {
      await renderTab(true, only(pause));
      const dialog = openRemove(/^Remove closure for/);
      expect(within(dialog).getByText("Resume online booking?")).toBeTruthy();
      expect(within(dialog).getByRole("button", { name: "Resume" })).toBeTruthy();
      expect(within(dialog).getByRole("button", { name: "Keep paused" })).toBeTruthy();
      expect(dialog.textContent).not.toMatch(/Reopen|Keep closed/);
    });

    it("keeps resume wording on every line of a multi-day pause", async () => {
      await renderTab(true, only({ ...pause, endsOn: "2026-12-12" } as DateRule));
      const dialog = openRemove(/^Remove closure for/);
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

    it("keeps Reopen and Keep closed for a venue closure", async () => {
      await renderTab();
      const dialog = openRemove(REMOVE_XMAS);
      expect(within(dialog).getByText("Reopen Thu, Dec 24?")).toBeTruthy();
      expect(within(dialog).getByRole("button", { name: "Keep closed" })).toBeTruthy();
    });

    it("asks the same scope question, with the same labels, for special hours and a repeating closure", async () => {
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
      const view = await renderTab(true, only(hours));
      fireEvent.click(screen.getByRole("button", { name: /^Edit special hours/ }));
      const hoursLabels = labels();
      view.unmount();

      await renderTab(true, STATE);
      fireEvent.click(screen.getByRole("button", { name: "Edit dates…" }));
      const closureLabels = labels();
      expect(hoursLabels).toEqual(closureLabels);
      expect(closureLabels).toEqual(["Only <date>", "This and following from <date>", "All dates"]);
    });
  });

  it("has no axe violations", async () => {
    const { container } = await renderTab();
    const results = await axe(container, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations).toEqual([]);
  });
});
