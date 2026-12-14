import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { DateRule } from "@mbe/types";

vi.mock("../../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("./closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});
vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ user: { id: "auth0|me" } }) }));

import { fakeApi, flushPending } from "./closure-api-test-helpers.js";
import { CLOSURE_SUMMARIES_QUERY_KEY } from "../../hooks/useAvailability.js";
import {
  STATE,
  inShell,
  openRemove,
  pickFilter,
  renderTab,
  setupSpecialDatesCase,
  stateAlso,
  stateWith,
  summary,
  tabElement,
  venueId,
} from "./special-dates-tab-test-helpers.js";

const { availability } = fakeApi;

const REMOVE_XMAS = "Remove closure for Thu, Dec 24";

/** Remove on a closure row: the Reopen dialog, what it says, and what it sends. */
describe("SpecialDatesTab reopening", () => {
  setupSpecialDatesCase();

  it("says how many edited dates reopening a series also reopens (#7685)", async () => {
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
    await renderTab(true, stateAlso(...edits));
    fireEvent.click(screen.getAllByRole("button", { name: /^Remove closure for/ })[1]!);
    expect(
      within(screen.getByRole("dialog")).getByText("Also reopens 2 edited dates.")
    ).toBeTruthy();
  });

  it("adds no edited-dates line for a single date", async () => {
    await renderTab();
    const dialog = openRemove(REMOVE_XMAS);
    expect(within(dialog).getByText("Reopen Thu, Dec 24?")).toBeTruthy();
    expect(screen.queryByText(/edited date/)).toBeNull();
  });

  describe("naming what is removed (#7975)", () => {
    const SPAN = {
      id: "xmas-week",
      kind: "closure",
      targetKind: "venue",
      startsOn: "2026-12-24",
      endsOn: "2027-01-05",
    } as DateRule;

    it("names the whole span of a date range, not just its first day", async () => {
      await renderTab(true, stateAlso(SPAN));
      const dialog = openRemove("Remove closure for Thu, Dec 24 to Tue, Jan 5");
      expect(within(dialog).getByText("Reopen Thu, Dec 24 to Tue, Jan 5?")).toBeTruthy();
    });

    it("names an open-ended closure as every date from its start", async () => {
      const open = { ...SPAN, id: "open", endsOn: null } as DateRule;
      await renderTab(true, stateAlso(open));
      const dialog = openRemove("Remove closure for Thu, Dec 24 until reopened");
      expect(within(dialog).getByText("Reopen all dates from Thu, Dec 24 on?")).toBeTruthy();
    });

    it("names a repeating closure by its weekdays and span", async () => {
      await renderTab();
      const dialog = openRemove("Remove closure for Tue, Jan 5 to Tue, Mar 30");
      expect(
        within(dialog).getByText("Reopen every Monday (Tue, Jan 5 to Tue, Mar 30)?")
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
    const openEdit = async () => {
      await renderTab(true, stateAlso(edit));
      return openRemove("Remove closure for Mon, Jan 18");
    };
    const putBack = async () => {
      const dialog = await openEdit();
      fireEvent.click(within(dialog).getByRole("button", { name: "Put back" }));
    };

    it("does not promise guests can book again: the date returns to the series", async () => {
      const dialog = await openEdit();
      expect(within(dialog).queryByText("Guests can book again.", { exact: false })).toBeNull();
      expect(
        within(dialog).getByText(/goes back to the repeating closure/, { exact: false })
      ).toBeTruthy();
    });

    it("words the dialog as handing the date back, not as a reopen", async () => {
      await openEdit();
      const dialog = screen.getByRole("dialog", { name: "Put Mon, Jan 18 back in the series?" });
      expect(within(dialog).getByRole("button", { name: "Put back" })).toBeTruthy();
      expect(within(dialog).getByRole("button", { name: "Keep this edit" })).toBeTruthy();
      expect(within(dialog).queryByRole("button", { name: "Reopen" })).toBeNull();
    });

    it("never offers to tell guests to rebook a date that stays closed", async () => {
      availability.listClosures.mockResolvedValue([summary("edit-1", { cancelled: 3 })]);
      const dialog = await openEdit();
      expect(within(dialog).queryByRole("checkbox")).toBeNull();

      fireEvent.click(within(dialog).getByRole("button", { name: "Put back" }));

      await waitFor(() => expect(availability.reopenClosure).toHaveBeenCalledTimes(1));
      expect(availability.reopenClosure).toHaveBeenCalledWith(
        venueId,
        "edit-1",
        false,
        undefined,
        { rule: expect.objectContaining({ id: "edit-1" }), children: [] },
        undefined
      );
    });

    it("says the date is back in the series once done", async () => {
      availability.listClosures.mockResolvedValue([summary("edit-1", { cancelled: 3 })]);
      await putBack();
      expect(await screen.findByText("Mon, Jan 18 is back in the series")).toBeTruthy();
      expect(screen.queryByText(/reopened/)).toBeNull();
    });

    it("shows the server's refusal as a count of bookings left without service", async () => {
      availability.reopenClosure.mockRejectedValue(refusal(strandedIssues(2)));
      await putBack();

      expect(await screen.findByText(/2 bookings would be left without service/)).toBeTruthy();
    });

    describe("naming the stranded bookings (#8043)", () => {
      it("lists each booking with a link, outside the alert", async () => {
        availability.reopenClosure.mockRejectedValue(
          refusal([stranded("res-okafor", "Okafor"), stranded("res-nameless", undefined)])
        );
        await putBack();

        const alert = await screen.findByRole("alert");
        expect(alert).toHaveTextContent(/2 bookings would be left without service/);
        const dialog = screen.getByRole("dialog");
        const link = within(dialog).getByRole("link", { name: /Okafor/ });
        expect(link).toHaveTextContent("party of 4");
        expect(link.getAttribute("href")).toMatch(/timeline\?date=2026-12-24&selected=res-okafor$/);
        expect(within(dialog).getByRole("link", { name: /^Guest ·/ })).toBeTruthy();
        // A long list read out whole would drown the sentence.
        expect(within(alert).queryAllByRole("link")).toEqual([]);
        expect(alert).not.toHaveTextContent("Okafor");
      });

      it("counts every booking and says how many are not listed when the server named only some", async () => {
        availability.reopenClosure.mockRejectedValue(
          refusal([
            stranded("res-okafor", "Okafor"),
            stranded("res-2", undefined, false),
            stranded("res-3", undefined, false),
          ])
        );
        await putBack();

        expect(await screen.findByText(/3 bookings would be left without service/)).toBeTruthy();
        expect(screen.getAllByRole("link")).toHaveLength(1);
        expect(screen.getByText(/and 2 more not listed/)).toBeTruthy();
      });

      it("keeps the count alone for an older server that names nobody", async () => {
        availability.reopenClosure.mockRejectedValue(
          refusal([stranded("res-2", undefined, false)])
        );
        await putBack();

        expect(await screen.findByText(/1 booking would be left without service/)).toBeTruthy();
        expect(screen.queryByRole("link")).toBeNull();
        expect(screen.queryByText(/not listed/)).toBeNull();
      });
    });
  });

  describe("when the guest count is unknown (#7975)", () => {
    it("blocks Reopen and offers Retry while GET /closures has failed", async () => {
      availability.listClosures.mockRejectedValue(new Error("down"));
      await renderTab();
      const dialog = openRemove(REMOVE_XMAS);

      expect(within(dialog).getByText(/how many guests this closure cancelled/)).toBeTruthy();
      expect(within(dialog).getByRole("button", { name: "Reopen" })).toBeDisabled();
      expect(within(dialog).queryByRole("checkbox")).toBeNull();

      fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }));
      await waitFor(() => expect(availability.listClosures).toHaveBeenCalledTimes(2));
    });

    it("says it is still checking, not that it failed, while the counts load", async () => {
      const view = await renderTab();
      const dialog = openRemove(REMOVE_XMAS);
      // Another venue's counts are on their way: no data yet, and no error.
      availability.listClosures.mockReturnValue(new Promise(() => {}));
      view.rerender(inShell(tabElement(true, STATE, { venueId: "venue-elsewhere" })));

      expect(await within(dialog).findByText(/Checking how many guests/)).toBeTruthy();
      expect(within(dialog).queryByText(/Couldn't check/)).toBeNull();
      expect(within(dialog).getByRole("button", { name: "Reopen" })).toBeDisabled();
    });

    it("drops the notice promise when a refetch fails and the old counts are kept", async () => {
      availability.listClosures.mockResolvedValue([
        summary("xmas", { cancelled: 5, upcomingCancelled: 2 }),
      ]);
      const view = await renderTab();
      const dialog = openRemove(REMOVE_XMAS);
      expect(within(dialog).getByRole("checkbox", { name: /\(2\)/ })).toBeTruthy();

      // The refetch fails; react-query keeps the last data beside the error.
      availability.listClosures.mockRejectedValue(new Error("down"));
      await act(() => view.client.invalidateQueries({ queryKey: [CLOSURE_SUMMARIES_QUERY_KEY] }));

      expect(await within(dialog).findByText(/Couldn't check how many guests/)).toBeTruthy();
      expect(within(dialog).queryByRole("checkbox")).toBeNull();
      expect(within(dialog).getByRole("button", { name: "Reopen" })).toBeDisabled();
    });

    it("treats a closure with no summary row as no cancelled guests", async () => {
      availability.listClosures.mockResolvedValue([]);
      await renderTab();
      const dialog = openRemove(REMOVE_XMAS);
      expect(within(dialog).getByRole("button", { name: "Reopen" })).not.toBeDisabled();
      expect(within(dialog).queryByRole("checkbox")).toBeNull();
    });
  });

  it("offers no Remove on a closure that is already over (#7975)", async () => {
    const over = {
      id: "over",
      kind: "closure",
      targetKind: "venue",
      startsOn: "2026-11-10",
      endsOn: "2026-11-10",
    } as DateRule;
    await renderTab(true, stateAlso(over));
    pickFilter("Past");
    expect(screen.getByText("Tue, Nov 10")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Remove closure for/ })).toBeNull();
  });

  it("offers Undo when no guests were told", async () => {
    availability.revertChange.mockResolvedValue({ version: 8, changeId: "c9" });
    await renderTab();
    const dialog = openRemove(REMOVE_XMAS);
    fireEvent.click(within(dialog).getByRole("checkbox"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));

    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(availability.revertChange).toHaveBeenCalledWith(venueId, "c", 6));
  });

  describe("when some cancelled guests' dates have passed (#7975)", () => {
    const open = async () => {
      await renderTab();
      return openRemove(REMOVE_XMAS);
    };

    it("offers to tell only the guests it can still reach", async () => {
      availability.listClosures.mockResolvedValue([
        summary("xmas", { cancelled: 5, upcomingCancelled: 2 }),
      ]);
      const dialog = await open();

      expect(
        within(dialog).getByRole("checkbox", { name: /Tell the cancelled guests.*\(2\)/ })
      ).toBeTruthy();
    });

    it("offers no notice, and tells nobody, when every date has passed", async () => {
      availability.listClosures.mockResolvedValue([
        summary("xmas", { cancelled: 3, upcomingCancelled: 0 }),
      ]);
      const dialog = await open();
      expect(within(dialog).queryByRole("checkbox")).toBeNull();

      fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));

      await waitFor(() => expect(availability.reopenClosure).toHaveBeenCalledTimes(1));
      expect(availability.reopenClosure.mock.calls[0]!.slice(1, 3)).toEqual(["xmas", false]);
    });

    it("offers Undo when the server says no guest was told, though the box was ticked", async () => {
      availability.reopenClosure.mockResolvedValue({ version: 6, changeId: "c", notified: 0 });
      availability.listClosures.mockResolvedValue([summary("xmas", { cancelled: 3 })]);
      const dialog = await open();

      fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));

      expect(await screen.findByRole("button", { name: "Undo" })).toBeTruthy();
    });

    it("offers no Undo once the server says guests were told", async () => {
      availability.reopenClosure.mockResolvedValue({ version: 6, changeId: "c", notified: 2 });
      availability.listClosures.mockResolvedValue([
        summary("xmas", { cancelled: 5, upcomingCancelled: 2 }),
      ]);
      const dialog = await open();

      fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));

      expect(await screen.findByText("Thu, Dec 24 reopened")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    });
  });

  it("offers no Undo once the cancelled guests were told", async () => {
    await renderTab();
    const dialog = openRemove(REMOVE_XMAS);
    fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));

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
    const RANGE = "Remove closure for Thu, Dec 24 to Sun, Dec 27";
    const openRange = async (isManager = true) => {
      availability.listClosures.mockResolvedValue([
        summary("holidays", { cancelled: 5, upcomingCancelled: 5 }),
      ]);
      await renderTab(isManager, stateWith([holidays]));
      return openRemove(RANGE);
    };
    const pick = (dialog: HTMLElement, date: string) => {
      fireEvent.click(within(dialog).getByRole("combobox", { name: "What to reopen" }));
      fireEvent.click(screen.getByRole("option", { name: date }));
    };

    it("sends the date and the range as it was read, and words the reopen for that date", async () => {
      const dialog = await openRange();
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
        expect(availability.reopenClosure).toHaveBeenCalledWith(
          venueId,
          "holidays",
          true,
          undefined,
          { rule: holidays, children: [] },
          "2026-12-25"
        )
      );
      expect(await screen.findByText("Fri, Dec 25 reopened")).toBeTruthy();
    });

    it("does not say reservations stay cancelled when the range cancelled none", async () => {
      availability.listClosures.mockResolvedValue([]);
      await renderTab(true, stateWith([holidays]));
      const dialog = openRemove(RANGE);
      pick(dialog, "Fri, Dec 25");
      expect(
        within(dialog).getByText(
          "Guests can book Fri, Dec 25 again. The other dates in this range stay closed."
        )
      ).toBeTruthy();
    });

    it("shows how many guests the server told, and offers no Undo", async () => {
      availability.reopenClosure.mockResolvedValue({ version: 6, changeId: "c", notified: 2 });
      const dialog = await openRange();
      pick(dialog, "Fri, Dec 25");
      fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));

      expect(await screen.findByText("Fri, Dec 25 reopened. 2 guests told.")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    });

    it("offers Undo, with no count, when the date had no guest to tell", async () => {
      availability.reopenClosure.mockResolvedValue({ version: 6, changeId: "c", notified: 0 });
      const dialog = await openRange();
      pick(dialog, "Fri, Dec 25");
      fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));

      expect(await screen.findByText("Fri, Dec 25 reopened")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
    });

    it("keeps the refresh notice in the dialog when a teammate's reopen removed the range first (ADR-057)", async () => {
      availability.reopenClosure.mockRejectedValueOnce({
        statusCode: 404,
        problemDetails: { type: "about:blank", title: "Not Found", status: 404, detail: "x" },
      });
      const dialog = await openRange();
      pick(dialog, "Fri, Dec 25");
      fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));

      const alert = await within(dialog).findByRole("alert");
      expect(alert.textContent).toMatch(/A teammate changed this closure/);
      // The dialog's copy of the closure is stale: it cannot be reopened from here.
      expect(within(dialog).getByRole("button", { name: "Reopen" }).hasAttribute("disabled")).toBe(
        true
      );
    });

    it("reopens the whole range, with no date, when no date is picked", async () => {
      const dialog = await openRange();
      fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));
      await waitFor(() => expect(availability.reopenClosure).toHaveBeenCalledTimes(1));
      expect(availability.reopenClosure.mock.calls[0]![5]).toBeUndefined();
    });

    it("offers the dates from today on, not ones already past", async () => {
      const dialog = await openRange();
      fireEvent.click(within(dialog).getByRole("combobox", { name: "What to reopen" }));
      expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
        "All dates",
        "Thu, Dec 24",
        "Fri, Dec 25",
        "Sat, Dec 26",
        "Sun, Dec 27",
      ]);
    });

    it("offers no date for a single-date closure", async () => {
      await renderTab();
      const dialog = openRemove(REMOVE_XMAS);
      expect(within(dialog).queryByRole("combobox")).toBeNull();
    });
  });

  it("keeps the refresh notice in the dialog when the closure changed since it was read (#8121, ADR-057)", async () => {
    availability.reopenClosure.mockRejectedValueOnce({
      problemDetails: {
        type: "about:blank",
        title: "Conflict",
        status: 409,
        detail: "Availability changed since you loaded it.",
        code: "version-conflict",
        winningChange: null,
      },
    });
    await renderTab();
    const dialog = openRemove(REMOVE_XMAS);

    fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));

    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toMatch(/A teammate changed this closure/);
    expect(within(dialog).getByRole("button", { name: "Reopen" }).hasAttribute("disabled")).toBe(
      true
    );
  });

  it("reopens, telling the cancelled guests by default", async () => {
    await renderTab();
    const dialog = openRemove(REMOVE_XMAS);
    expect(
      within(dialog).getByRole("checkbox", { name: /Tell the cancelled guests/ })
    ).toHaveProperty("checked", true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));

    await waitFor(() =>
      expect(availability.reopenClosure).toHaveBeenCalledWith(
        venueId,
        "xmas",
        true,
        undefined,
        { rule: expect.objectContaining({ id: "xmas" }), children: [] },
        undefined
      )
    );
  });

  it("reopens without telling guests when the box is cleared", async () => {
    await renderTab();
    const dialog = openRemove(REMOVE_XMAS);
    fireEvent.click(within(dialog).getByRole("checkbox"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));

    await waitFor(() => expect(availability.reopenClosure).toHaveBeenCalledTimes(1));
    expect(availability.reopenClosure.mock.calls[0]![2]).toBe(false);
  });

  it("names a reopened span without a participle that must agree with it", async () => {
    availability.listClosures.mockResolvedValue([]);
    const span = {
      id: "xmas-week",
      kind: "closure",
      targetKind: "venue",
      startsOn: "2026-12-24",
      endsOn: "2027-01-05",
    } as DateRule;
    // On its own: the fixture's other closures fall inside this span, and would stay closed.
    await renderTab(true, stateWith([span]));
    const dialog = openRemove("Remove closure for Thu, Dec 24 to Tue, Jan 5");
    fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));

    expect(await screen.findByText("Reopened: Thu, Dec 24 to Tue, Jan 5")).toBeTruthy();
    await flushPending();
  });
});

/** A 422 the server sends when reopening would leave bookings without service. */
function refusal(issues: unknown[]) {
  return {
    problemDetails: {
      type: "about:blank",
      title: "Unprocessable Entity",
      status: 422,
      detail: "The closure is not valid.",
      code: "invalid-config",
      issues,
    },
  };
}

const strandedIssues = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    path: `reservations.r${i + 1}`,
    code: "strands_booking",
    message: "x",
  }));

function stranded(id: string, guestName: string | undefined, withBooking = true) {
  return {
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
  };
}
