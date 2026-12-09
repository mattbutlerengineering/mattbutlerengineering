import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { AvailabilityConfigState, DateRule } from "@mbe/types";

vi.mock("../../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("./closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});
vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ user: { id: "auth0|me" } }) }));

import { fakeApi } from "./closure-api-test-helpers.js";
import {
  pickScope,
  renderTab,
  setupSpecialDatesCase,
  stateAlso,
  stateWith,
  strandedRefusal,
  venueId,
} from "./special-dates-tab-test-helpers.js";
import { EARLY_DINNER, fixtureConfig } from "./resolved-day-fixtures.js";

const { availability } = fakeApi;

/** Special-hours rows on the tab: removal, the day editor, and the scope an Edit reaches. */
describe("SpecialDatesTab special-hours rows", () => {
  setupSpecialDatesCase();

  const hours = {
    id: "nye",
    kind: "special_hours",
    targetKind: "venue",
    startsOn: "2026-12-31",
    endsOn: "2026-12-31",
    payload: { version: 1, services: [] },
  } as unknown as DateRule;
  const withHours = stateAlso(hours);

  const removeHours = () => {
    fireEvent.click(screen.getByRole("button", { name: "Remove special hours for Thu, Dec 31" }));
    const dialog = screen.getByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
  };

  it("removes through the config save and offers Undo of that change", async () => {
    await renderTab(true, withHours);
    removeHours();

    await waitFor(() => expect(availability.saveConfig).toHaveBeenCalledTimes(1));
    const [calledVenue, body] = availability.saveConfig.mock.calls[0]!;
    expect(calledVenue).toBe(venueId);
    expect(body.expectedVersion).toBe(7);
    expect(body.changes).toEqual({ upsert: {}, remove: { dateRules: ["nye"] } });

    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(availability.revertChange).toHaveBeenCalledWith(venueId, "chg-8", 8)
    );
  });

  it("refuses a removal that would strand bookings, with no Undo and no cancels", async () => {
    availability.saveConfig.mockRejectedValue(strandedRefusal("2026-12-31T18:00:00Z"));
    await renderTab(true, withHours);
    removeHours();

    expect(await screen.findByText(/would be left without service/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("shows one range per service, so a gap between services stays visible", async () => {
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
      // Listed out of order: the row still reads earliest first.
      payload: { version: 1, services: [service(1080, 1500), service(660, 900)] },
    } as unknown as DateRule;
    await renderTab(true, stateWith([dinner]));
    expect(
      screen.getByText(
        "New Year’s Eve · Special hours · 11:00 AM – 3:00 PM, 6:00 PM – 1:00 AM (next day)"
      )
    ).toBeTruthy();
  });

  it("edits the hours in the day editor", async () => {
    await renderTab(true, withHours);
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
    const only = (rule: DateRule) => stateWith([rule]);

    it("asks which dates Edit reaches, and names the range when removing it", async () => {
      await renderTab(true, only(rangeRule));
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
        expect(availability.saveConfig.mock.calls[0]![1].changes.remove).toEqual({
          dateRules: ["holidays"],
        })
      );
      expect(
        await screen.findByText("Special hours removed for Sun, Dec 20 to Fri, Jan 1")
      ).toBeTruthy();
    });

    it("words an open-ended repeating hours rule by its weekday and start, not 'until reopened'", async () => {
      await renderTab(true, only(fridays));
      expect(screen.getByText("Every Friday, from Sep 4")).toBeTruthy();
      expect(screen.queryByText(/until reopened/)).toBeNull();
    });

    it("offers no Edit, only Remove, when no covered date is left before the rule ends", async () => {
      const ended = { ...fridays, startsOn: "2026-11-27", endsOn: "2026-12-02" } as DateRule;
      await renderTab(true, only(ended));
      expect(screen.queryByRole("button", { name: /^Edit/ })).toBeNull();
      expect(screen.getByRole("button", { name: /Remove special hours/ })).toBeTruthy();
    });

    it("names the series when removing a repeating rule", async () => {
      await renderTab(true, only(fridays));
      expect(screen.getByRole("button", { name: "Edit special hours every Friday" })).toBeTruthy();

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
        fireEvent.click(screen.getByRole("button", { name: /^Save (\d+ dates?|for this date)$/ }));
      };
      const sent = () => availability.saveConfig.mock.calls.at(-1)![1];

      beforeEach(() => {
        availability.saveConfig.mockResolvedValue({ version: 8, changeId: "chg-8" });
      });

      it("keeps plain Edit on a single-date row", async () => {
        await renderTab(true, realRule(hours));
        fireEvent.click(screen.getByRole("button", { name: "Edit hours for Thu, Dec 31" }));
        expect(screen.queryByRole("dialog", { name: "Edit special hours" })).toBeNull();
        expect(await screen.findByRole("dialog", { name: /Thursday, December 31/ })).toBeTruthy();
      });

      it("hides the choice from a Host", async () => {
        await renderTab(false, repeating);
        expect(screen.queryByRole("button", { name: /Edit special hours/ })).toBeNull();
      });

      it("all dates leaves the past as it was and edits the rest, against the loaded version", async () => {
        await renderTab(true, repeating);
        fireEvent.click(screen.getByRole("button", { name: "Edit special hours every Friday" }));
        pickScope("All dates");
        shortenAndSave();

        await waitFor(() => expect(availability.saveConfig).toHaveBeenCalledTimes(1));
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
        await renderTab(true, realRule(rangeRule));
        fireEvent.click(
          screen.getByRole("button", { name: "Edit special hours for Sun, Dec 20 to Fri, Jan 1" })
        );
        pickScope("All dates");
        shortenAndSave();

        await waitFor(() => expect(availability.saveConfig).toHaveBeenCalledTimes(1));
        const rows = sent().changes.upsert.dateRules;
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          id: "holidays",
          startsOn: "2026-12-20",
          endsOn: "2027-01-01",
        });
      });

      it("asks for a date on Only and This and following, not on All dates", async () => {
        await renderTab(true, repeating);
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
        const openRange = async () => {
          await renderTab(true, withOverride);
          fireEvent.click(
            screen.getByRole("button", { name: "Edit special hours for Sun, Dec 20 to Sat, Jan 2" })
          );
          pickScope("All dates");
          fireEvent.click(screen.getByRole("button", { name: "Edit Lunch" }));
          fireEvent.click(screen.getByRole("button", { name: "Remove Lunch" }));
        };

        it("tells the Manager, counts only the dates that change, and keeps theirs", async () => {
          await openRange();
          expect(screen.getByText("1 date in this scope already has its own changes")).toBeTruthy();
          fireEvent.click(
            screen.getByRole("button", { name: "Save 13 dates, 1 keeps its own hours" })
          );

          await waitFor(() => expect(availability.saveConfig).toHaveBeenCalledTimes(1));
          expect(sent().scopeConflicts).toBe("keep");
        });

        it("replaces them when asked, counting every date", async () => {
          await openRange();
          fireEvent.click(screen.getByRole("radio", { name: "Replace them" }));
          fireEvent.click(screen.getByRole("button", { name: "Save 14 dates" }));

          await waitFor(() => expect(availability.saveConfig).toHaveBeenCalledTimes(1));
          expect(sent().scopeConflicts).toBe("replace");
        });
      });

      it("this and following ends a repeating rule the day before and starts a new one", async () => {
        await renderTab(true, repeating);
        fireEvent.click(screen.getByRole("button", { name: "Edit special hours every Friday" }));
        pickScope("This and following from Fri, Dec 4");
        shortenAndSave();

        await waitFor(() => expect(availability.saveConfig).toHaveBeenCalledTimes(1));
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
          screen.getByRole("button", { name: "Edit special hours for Fri, Nov 20 to Sun, Dec 20" })
        );

      it("this and following on a range ends it the day before and starts the rest", async () => {
        await renderTab(true, ranged);
        editRange();
        pickScope("This and following from Tue, Dec 1");
        shortenAndSave();

        await waitFor(() => expect(availability.saveConfig).toHaveBeenCalledTimes(1));
        const [ended, created] = sent().changes.upsert.dateRules;
        expect(ended).toMatchObject({
          id: "holidays",
          startsOn: "2026-11-20",
          endsOn: "2026-11-30",
        });
        expect(created).toMatchObject({ startsOn: "2026-12-01", endsOn: "2026-12-20" });
      });

      it("all dates on a range that has begun keeps its past dates as they were", async () => {
        await renderTab(true, ranged);
        editRange();
        pickScope("All dates");
        shortenAndSave();

        await waitFor(() => expect(availability.saveConfig).toHaveBeenCalledTimes(1));
        const [ended, created] = sent().changes.upsert.dateRules;
        expect(ended).toMatchObject({
          id: "holidays",
          startsOn: "2026-11-20",
          endsOn: "2026-11-30",
        });
        expect(created).toMatchObject({ startsOn: "2026-12-01", endsOn: "2026-12-20" });
      });

      it("only this date leaves the rule alone and writes a one-date rule", async () => {
        await renderTab(true, repeating);
        fireEvent.click(screen.getByRole("button", { name: "Edit special hours every Friday" }));
        pickScope("Only Fri, Dec 4");
        shortenAndSave();

        await waitFor(() => expect(availability.saveConfig).toHaveBeenCalledTimes(1));
        const rows = sent().changes.upsert.dateRules;
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ startsOn: "2026-12-04", endsOn: "2026-12-04" });
        expect(rows[0].id).not.toBe("fridays");
      });

      it("refuses an edit that would strand bookings, naming the cost and cancelling nothing", async () => {
        availability.saveConfig.mockRejectedValue(strandedRefusal("2026-12-04T18:00:00Z"));
        await renderTab(true, repeating);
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

  it("hides Edit and Remove from a Host", async () => {
    await renderTab(false, withHours);
    expect(screen.queryByRole("button", { name: /Edit hours/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Remove special hours/ })).toBeNull();
  });
});
