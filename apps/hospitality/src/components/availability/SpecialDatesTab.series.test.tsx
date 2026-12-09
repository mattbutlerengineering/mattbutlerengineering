import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { DateRule } from "@mbe/types";

vi.mock("../../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("./closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});
vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ user: { id: "auth0|me" } }) }));

import { fakeApi, flushPending } from "./closure-api-test-helpers.js";
import {
  STATE,
  renderTab,
  setupSpecialDatesCase,
  stateAlso,
  stateWith,
  strandedRefusal,
  venueId,
} from "./special-dates-tab-test-helpers.js";

const { availability } = fakeApi;

/** Edit dates on a repeating closure: skip, restore, split the series, and the closures it adds. */
describe("SpecialDatesTab series edits", () => {
  setupSpecialDatesCase();

  const editDates = async (state = STATE) => {
    await renderTab(true, state);
    fireEvent.click(screen.getByRole("button", { name: "Edit dates…" }));
    return screen.getByRole("dialog");
  };
  const savedBody = () => availability.saveConfig.mock.calls[0]![1];

  it("skips one date of a repeating closure and leaves the series alone", async () => {
    const dialog = await editDates();
    expect(within(dialog).getByRole("radio", { name: /^This and following from/ })).toBeTruthy();
    expect(within(dialog).getByRole("radio", { name: "All dates" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Skip this date" }));

    await waitFor(() => expect(availability.saveConfig).toHaveBeenCalledTimes(1));
    expect(availability.saveConfig.mock.calls[0]![0]).toBe(venueId);
    const body = savedBody();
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

  const skip = {
    id: "skip-1",
    kind: "skip",
    targetKind: "venue",
    startsOn: "2027-01-11",
    endsOn: "2027-01-11",
    seriesId: "mondays",
  } as DateRule;
  const skipped = stateAlso(skip);

  it("refuses to skip a date that is already skipped, or to edit one that has its own change", async () => {
    await renderTab(true, skipped);
    expect(screen.getByText(/Skipped/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit dates…" }));
    const dialog = screen.getByRole("dialog");

    fireEvent.click(within(dialog).getByRole("button", { name: "Skip this date" }));
    expect(within(dialog).getByText("This date is already skipped.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Edit this date…" }));
    expect(screen.getByRole("dialog", { name: "Edit dates" })).toBeTruthy();
    await flushPending();
    expect(availability.saveConfig).not.toHaveBeenCalled();
  });

  describe("restoring a skipped date", () => {
    it("offers Undo of a skip made from the Edit dates dialog", async () => {
      const dialog = await editDates();
      fireEvent.click(within(dialog).getByRole("button", { name: "Skip this date" }));

      fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
      await waitFor(() =>
        expect(availability.revertChange).toHaveBeenCalledWith(venueId, "chg-8", 8)
      );
    });

    it("offers Undo of a restore made from the Edit dates dialog", async () => {
      const dialog = await editDates(skipped);
      fireEvent.click(within(dialog).getByRole("button", { name: "Skip this date" }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Restore this date" }));

      expect(await screen.findByRole("button", { name: "Undo" })).toBeTruthy();
    });

    it("is offered in the Edit dates dialog when the date is already skipped", async () => {
      const dialog = await editDates(skipped);
      fireEvent.click(within(dialog).getByRole("button", { name: "Skip this date" }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Restore this date" }));

      await waitFor(() => expect(availability.saveConfig).toHaveBeenCalledTimes(1));
      expect(savedBody().changes.remove).toEqual({ dateRules: ["skip-1"] });
    });

    it("shows the stranded refusal and restores nothing", async () => {
      availability.saveConfig.mockRejectedValue(strandedRefusal("2027-01-11T18:00:00Z"));
      await renderTab(true, skipped);
      fireEvent.click(screen.getByRole("button", { name: "Restore Mon, Jan 11" }));

      expect(await screen.findByText(/would be left without service/)).toBeTruthy();
      expect(screen.queryByText(/restored/)).toBeNull();
    });

    it("drops the skipped-date alert when the date changes, so a one-date edit is never deleted", async () => {
      const oneDateEdit = {
        id: "edit-1",
        kind: "closure",
        targetKind: "venue",
        startsOn: "2027-01-18",
        endsOn: "2027-01-18",
        seriesId: "mondays",
      } as DateRule;
      const dialog = await editDates(stateAlso(skip, oneDateEdit));
      fireEvent.click(within(dialog).getByRole("button", { name: "Skip this date" }));
      expect(within(dialog).getByRole("button", { name: "Restore this date" })).toBeTruthy();

      fireEvent.click(within(dialog).getByRole("combobox"));
      fireEvent.click(document.querySelector('[data-date="2027-01-18"]')!);

      expect(within(dialog).queryByRole("button", { name: "Restore this date" })).toBeNull();
      expect(within(dialog).queryByText("This date is already skipped.")).toBeNull();
      await flushPending();
      expect(availability.saveConfig).not.toHaveBeenCalled();
    });

    it("is hidden from a Host", async () => {
      await renderTab(false, skipped);
      expect(screen.queryByRole("button", { name: /Restore/ })).toBeNull();
    });
  });

  it("names the closure, not the hours, when a series edit would strand bookings", async () => {
    availability.saveConfig.mockRejectedValue(strandedRefusal("2027-01-11T18:00:00Z"));
    await renderTab();
    fireEvent.click(screen.getByRole("button", { name: "Edit dates…" }));
    fireEvent.click(screen.getByRole("button", { name: "Skip this date" }));

    expect(await screen.findByText(/would be left without service by this change/)).toBeTruthy();
    expect(screen.queryByText(/outside the new hours/)).toBeNull();
  });

  it("this and following ends the series before the date and starts a new one", async () => {
    const dialog = await editDates();
    fireEvent.click(within(dialog).getByRole("radio", { name: /^This and following from/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(availability.saveConfig).toHaveBeenCalledTimes(1));
    const rows = savedBody().changes.upsert.dateRules as DateRule[];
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
    const addTuesdayFromHere = (dialog: HTMLElement) => {
      fireEvent.click(within(dialog).getByRole("radio", { name: /^This and following from/ }));
      fireEvent.click(within(dialog).getByRole("checkbox", { name: "Tue" }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    };

    it("shows Step 2 for the bookings it would strand, then saves through the closure command", async () => {
      availability.getClosureImpact.mockResolvedValue(impact);
      availability.createClosure.mockResolvedValue({
        ruleId: "new",
        version: 8,
        changeId: "c",
        outcomes: { cancel: 2, move: 0, keep_notify: 0, keep_silent: 0 },
      });
      addTuesdayFromHere(await editDates());

      await screen.findByText(/2 reservations/);
      const dialog = screen.getByRole("dialog");
      expect(availability.saveConfig).not.toHaveBeenCalled();
      fireEvent.click(within(dialog).getByRole("radio", { name: /Cancel, notify & refund/ }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Close and cancel 2" }));

      await waitFor(() => expect(availability.createClosure).toHaveBeenCalledTimes(1));
      const [calledVenue, body] = availability.createClosure.mock.calls[0]!;
      expect(calledVenue).toBe(venueId);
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
      const [askedVenue, askedRule, askedAlongside] = availability.getClosureImpact.mock.calls[0]!;
      expect(askedVenue).toBe(venueId);
      expect(askedRule).toEqual(body.rule);
      expect(askedAlongside).toEqual(body.alongside);
      expect(availability.saveConfig).not.toHaveBeenCalled();
    });

    it("saves as a plain config save when no booking is affected", async () => {
      addTuesdayFromHere(await editDates());

      await waitFor(() => expect(availability.saveConfig).toHaveBeenCalledTimes(1));
      expect(availability.createClosure).not.toHaveBeenCalled();
    });

    it("does not ask Step 2 for an edit that only shrinks the series", async () => {
      const weekends = {
        id: "weekends",
        kind: "closure",
        targetKind: "venue",
        startsOn: "2027-01-02",
        endsOn: "2027-03-30",
        repeat: { version: 1, weekdays: [5, 6] },
      } as DateRule;
      const dialog = await editDates(stateWith([weekends]));
      fireEvent.click(within(dialog).getByRole("radio", { name: "All dates" }));
      fireEvent.click(within(dialog).getByRole("checkbox", { name: "Sat" }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

      await waitFor(() => expect(availability.saveConfig).toHaveBeenCalledTimes(1));
      await flushPending();
      expect(availability.getClosureImpact).not.toHaveBeenCalled();
      expect(availability.createClosure).not.toHaveBeenCalled();
    });
  });
});
