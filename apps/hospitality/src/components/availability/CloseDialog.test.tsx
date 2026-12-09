import { beforeAll, beforeEach, describe, it, expect, vi } from "vitest";
import { screen, within, fireEvent, waitFor } from "@testing-library/react";
import { axe } from "vitest-axe";
import { ApiClientError } from "@mbe/api-client";
import type { ClosureImpact, DateRule } from "@mbe/types";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("../../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("./closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});
vi.mock("../../hooks/useRefreshAvailability.js", () => ({ useRefreshAvailability: () => refresh }));
vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ user: { id: "auth0|me" } }) }));

import { guestMessageField, openNote, openWhat } from "./close-dialog-test-helpers.js";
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
  whenIs,
} from "./close-dialog-api-test-helpers.js";
import { fakeApi, flushPending } from "./closure-api-test-helpers.js";

const AXE_OPTIONS = { rules: { "color-contrast": { enabled: false } } };
const create = fakeApi.availability.createClosure;
const getImpact = fakeApi.availability.getClosureImpact;

/** A weekly dinner-only closure from 10:00 PM: the series whose one date is being edited. */
const DINNER_SERIES: DateRule = {
  id: "series-1",
  kind: "closure",
  targetKind: "service",
  venueServiceId: "vs-dinner",
  startsOn: "2026-10-01",
  endsOn: "2027-03-31",
  repeat: { version: 1, weekdays: [4] },
  window: { version: 1, from: 1320, to: 2880 },
};

const SAVED_CANCELLED = {
  ruleId: "rule",
  version: 8,
  changeId: "c",
  outcomes: { cancel: 14, move: 0, keep_notify: 0, keep_silent: 0 },
};

const apiError = (status: number, code: string, title: string, extra: object = {}) =>
  new ApiClientError(
    { type: "about:blank", title, status, detail: title, code, ...extra } as never,
    "POST",
    "closures"
  );

describe("CloseDialog", () => {
  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    resetHarness();
    refresh.mockReset();
  });

  it("shows the guest-message character counter once", async () => {
    await renderDialog();
    openNote();
    expect(screen.getAllByText("0/200")).toHaveLength(1);
  });

  it("names the holiday in the holiday message on a holiday, and keeps it generic otherwise", async () => {
    const { unmount } = await renderDialog();
    openNote();
    fireEvent.click(screen.getByText("Closed for Christmas Eve"));
    expect(guestMessageField()).toHaveValue("Closed for Christmas Eve");
    unmount();
    await renderDialog({ initialDate: "2026-12-02" });
    openNote();
    expect(screen.getByText("Closed for the holiday")).toBeInTheDocument();
    expect(screen.queryByText(/Closed for Christmas/)).not.toBeInTheDocument();
  });

  it("explains an over-limit guest message", async () => {
    await renderDialog();
    fireEvent.change(guestMessageField(), {
      target: { value: "x".repeat(201) },
    });
    expect(screen.getByText("Keep it to 200 characters.").getAttribute("role")).toBe("alert");
  });

  it("judges the guest message length trimmed, as Next does", async () => {
    await renderDialog();
    fireEvent.change(guestMessageField(), {
      target: { value: `${"x".repeat(199)}  ` },
    });
    expect(screen.queryByText("Keep it to 200 characters.")).toBeNull();
  });

  it("starts the date picker's weeks on Monday", async () => {
    await renderDialog();
    // The date can be typed, so the calendar opens on ArrowDown (or its button), not a click.
    fireEvent.keyDown(screen.getAllByRole("combobox", { name: "Date" })[0]!, { key: "ArrowDown" });
    expect(screen.getAllByRole("columnheader")[0]!.textContent).toMatch(/^Mo/);
  });

  it("edits one date of a series: When is fixed to that date and What starts as the series", async () => {
    create.mockResolvedValue(SAVED_CANCELLED);
    await renderDialog({ series: DINNER_SERIES });
    const dialog = screen.getByRole("dialog");

    // No range, repeat or until-reopen can be typed: the engine applies the edit on its start only.
    expect(within(dialog).queryByRole("combobox", { name: "When" })).toBeNull();
    expect(within(dialog).getByText(/^One service: /)).toBeTruthy();
    openWhat();
    expect(within(dialog).getByRole("radio", { name: "One service" })).toHaveProperty(
      "checked",
      true
    );

    fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
    fireEvent.click(within(dialog).getByRole("radio", { name: /Cancel, notify & refund/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Close and cancel 14" }));

    await waitFor(() => expect(create).toHaveBeenCalled());
    const { body } = sent(create)[0]!;
    expect(body.rule).toMatchObject({
      kind: "closure",
      seriesId: "series-1",
      targetKind: "service",
      venueServiceId: "vs-dinner",
      startsOn: DATE,
      endsOn: DATE,
      repeat: null,
      window: { from: 1320 },
    });
    expect(body.decisions).toHaveLength(1);
  });

  it("shows the live count, then requires a choice before it will save", async () => {
    create.mockResolvedValue(SAVED_CANCELLED);
    const { onClose } = await renderDialog();
    const dialog = screen.getByRole("dialog");

    expect(within(dialog).getByText("Step 1 of 2")).toBeTruthy();
    expect(
      within(dialog).getByText("14 reservations · 52 guests are booked in this closure")
    ).toBeTruthy();

    openNote();
    fireEvent.click(within(dialog).getByRole("button", { name: "Closed for a private event" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));

    expect(within(dialog).getByText("Step 2 of 2")).toBeTruthy();
    // No outcome chosen yet, so the button asks for one instead of naming it, and is disabled.
    const primary = within(dialog).getByTestId("close-primary");
    expect(primary).toHaveTextContent(/^Choose for each group$/);
    expect(primary).toBeDisabled();
    expect(primary).toHaveAccessibleDescription(/each group/i);

    fireEvent.click(within(dialog).getByRole("radio", { name: /Cancel, notify & refund/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Close and cancel 14" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    // The toast says what became of the bookings: 14 reservations, not the 52 guests booked.
    expect(
      await screen.findByText("Closed on Thu, Dec 24 · 14 bookings cancelled and notified")
    ).toBeTruthy();
    const { body } = sent(create)[0]!;
    expect(body.expectedVersion).toBe(7);
    expect(body.rule).toMatchObject({
      kind: "closure",
      targetKind: "venue",
      startsOn: DATE,
      guestMessage: "Closed for a private event",
    });
    expect(body.decisions).toEqual([
      {
        groupKey: `${DATE}:closed`,
        action: "cancel",
        reservationIds: IMPACT.groups[0]!.reservations.map((r) => r.id),
      },
    ]);
  });

  it("lists proposed move times, and names the bookings a refused move could not make", async () => {
    const shortened: ClosureImpact = {
      reservations: 2,
      covers: 8,
      depositsHeld: 0,
      groups: [
        {
          groupKey: `${DATE}:shortened`,
          date: DATE,
          kind: "shortened",
          covers: 8,
          depositsHeld: 0,
          reservations: [
            {
              id: "m1",
              startTime: `${DATE}T20:00:00Z`,
              endTime: `${DATE}T21:30:00Z`,
              partySize: 4,
              guestName: "Rivera",
              deposit: null,
              runsIntoClosure: false,
              proposedStart: `${DATE}T18:00:00Z`,
            },
            {
              id: "m2",
              startTime: `${DATE}T20:30:00Z`,
              endTime: `${DATE}T22:00:00Z`,
              partySize: 2,
              guestName: "Chen",
              deposit: null,
              runsIntoClosure: false,
              proposedStart: `${DATE}T18:30:00Z`,
            },
          ],
        },
      ],
    };
    setImpact(shortened);
    create.mockRejectedValue(
      apiError(422, "move-unavailable", "Unprocessable Entity", {
        detail: "Some bookings have no open time to move to; choose another outcome.",
        reservationIds: ["m2"],
      })
    );
    await renderDialog();
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
    fireEvent.click(within(dialog).getByRole("radio", { name: /Move to the nearest open time/ }));

    const rows = within(dialog).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent(/Rivera.*moves to 10:00 AM/);
    expect(rows[1]).toHaveTextContent(/Chen.*moves to 10:30 AM/);

    getImpact.mockClear();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close and move 2" }));

    const alert = await within(dialog).findByText(/Couldn't move Chen, Thu, Dec 24 at 12:30 PM/);
    expect(alert.textContent).toContain("Nothing was saved, no guest was told");
    // The proposals are asked for again: what was shown no longer matches what the save does.
    await waitFor(() => expect(getImpact).toHaveBeenCalledTimes(1));
    await settle();
    expect(getImpact).toHaveBeenCalledTimes(1);
    // The choice is void: the Manager must decide again before anything can be sent.
    expect(
      within(dialog).getByRole("radio", { name: /Move to the nearest open time/ })
    ).not.toBeChecked();
    expect(within(dialog).getByTestId("close-primary")).toBeDisabled();
  });

  it("refetches the impact and asks again when the group changed before the save", async () => {
    create.mockRejectedValue(
      apiError(422, "decision-required", "decision-required", {
        detail: "Every affected group needs a choice.",
        groupKeys: [`${DATE}:closed`],
      })
    );
    await renderDialog();
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
    fireEvent.click(within(dialog).getByRole("radio", { name: /Cancel, notify & refund/ }));
    getImpact.mockClear();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close and cancel 14" }));

    expect(
      await within(dialog).findByText(/bookings changed while you were deciding/i)
    ).toBeTruthy();
    await waitFor(() => expect(getImpact).toHaveBeenCalled());
    await settle();
    // The old choice is gone: the Manager decides again on the fresh group.
    expect(within(dialog).getByTestId("close-primary")).toBeDisabled();
  });

  it("asks for the acknowledgement before keeping bookings silent", async () => {
    await renderDialog();
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
    fireEvent.click(within(dialog).getByRole("radio", { name: /Keep, don't tell guests/ }));
    expect(within(dialog).getByRole("checkbox", { name: /14 guests won't be told/ })).toBeTruthy();
    const buttons = within(dialog).getAllByRole("button");
    expect((buttons.at(-1) as HTMLButtonElement).disabled).toBe(true);
  });

  it("saves straight away when nothing is booked, naming the date", async () => {
    setImpact(NO_BOOKINGS);
    create.mockResolvedValue(SAVED);
    const { onClose } = await renderDialog();
    fireEvent.click(screen.getByRole("button", { name: /^Close Thu, Dec 24$/ }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(sent(create)[0]!.body.decisions).toEqual([]);
  });

  it("says online booking is paused, not that the date is closed, after a pause", async () => {
    setImpact(NO_BOOKINGS);
    create.mockResolvedValue(SAVED);
    const { onClose } = await renderDialog({
      initialDate: null,
      startTonight: true,
      pauseOnline: true,
    });
    fireEvent.click(screen.getByRole("button", { name: "Pause online booking" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(await screen.findByText("Online booking paused")).toBeTruthy();
    expect(screen.queryByText(/closed$/)).toBeNull();
  });

  it("names the channels the button pauses, not always online (#7978)", async () => {
    setImpact(NO_BOOKINGS);
    await renderDialog({ initialDate: null, startTonight: true, pauseOnline: true });
    const dialog = screen.getByRole("dialog");
    const primary = () => within(dialog).getByTestId("close-primary").textContent;
    const toggle = async (name: string) => {
      fireEvent.click(within(dialog).getByRole("checkbox", { name }));
      await settle();
    };
    expect(primary()).toBe("Pause online booking");
    openWhat();
    await toggle("Phone");
    expect(primary()).toBe("Pause booking");
    await toggle("Online");
    expect(primary()).toBe("Pause phone booking");
    await toggle("Phone");
    await toggle("Waitlist");
    expect(primary()).toBe("Pause waitlist");
  });

  it("warns that the default pause has no end, and drops the warning once a When is chosen (#8687)", async () => {
    await renderDialog({ initialDate: null, startTonight: true, pauseOnline: true });
    expect(screen.getByText(/stays paused until you turn it back on/)).toBeTruthy();
    await whenIs("Tonight");
    await waitFor(() =>
      expect(screen.queryByText(/stays paused until you turn it back on/)).toBeNull()
    );
  });

  it("does not claim online booking paused when only another channel was paused", async () => {
    setImpact(NO_BOOKINGS);
    create.mockResolvedValue(SAVED);
    const { onClose } = await renderDialog({
      initialDate: null,
      startTonight: true,
      pauseOnline: true,
    });
    const dialog = screen.getByRole("dialog");
    openWhat();
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Phone" }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Online" }));
    await settle();
    fireEvent.click(within(dialog).getByTestId("close-primary"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(
      await screen.findByText("Phone booking paused from Tue, Dec 1 until you reopen")
    ).toBeTruthy();
    expect(screen.queryByText("Online booking paused")).toBeNull();
  });

  it("keeps the dialog open and says why when the save fails", async () => {
    create.mockRejectedValue(new Error("boom"));
    const { onClose } = await renderDialog();
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
    fireEvent.click(within(dialog).getByRole("radio", { name: /Keep them and notify/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Close and keep 14" }));
    expect(await within(dialog).findByText("Couldn't close")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("names the change that won on a version conflict, and refreshes", async () => {
    create.mockRejectedValue(
      apiError(409, "version-conflict", "Conflict", {
        detail: "Availability changed since you loaded it.",
        winningChange: {
          id: "c1",
          actorId: "auth0|ana",
          at: "2026-12-01T20:15:00Z",
          kind: "closure",
          summary: "Closed Thu Dec 24",
        },
      })
    );
    await renderDialog();
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
    fireEvent.click(within(dialog).getByRole("radio", { name: /Keep them and notify/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Close and keep 14" }));
    expect(
      await within(dialog).findByText(/changed first by a teammate: Closed Thu Dec 24/i)
    ).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
  });

  it("locks What and When to the whole venue tonight for a Host, as text", async () => {
    create.mockResolvedValue(SAVED_CANCELLED);
    await renderDialog({ hostLocked: true, initialDate: null, startTonight: true });
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByRole("radio")).toBeNull();
    expect(within(dialog).getByText("Whole venue")).toBeTruthy();
    expect(within(dialog).getByText("Tonight")).toBeTruthy();
    // Step 2 is still required: the Host decides what happens to each booking.
    fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
    fireEvent.click(within(dialog).getByRole("radio", { name: /Cancel, notify & refund/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Close and cancel 14" }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(sent(create)[0]!.body.rule).toMatchObject({
      kind: "closure",
      targetKind: "venue",
      startsOn: "2026-12-01",
      endsOn: "2026-12-01",
    });
  });

  describe("validation moves focus to the first problem (ux.md S6, #7979)", () => {
    const next = () => fireEvent.click(screen.getByTestId("close-primary"));

    it("goes to the channels when none is chosen, and goes back on a second Next", async () => {
      await renderDialog({ pauseOnline: true });
      openWhat();
      fireEvent.click(screen.getByRole("checkbox", { name: "Online" }));
      await settle();
      next();
      expect(screen.getByRole("checkbox", { name: "Online" })).toHaveFocus();
      expect(screen.getByRole("alert")).toHaveTextContent(/at least one/i);
      screen.getByRole("button", { name: /^Cancel/ }).focus();
      next();
      expect(screen.getByRole("checkbox", { name: "Online" })).toHaveFocus();
    });

    it("asks for the weekdays on the primary when a repeat has dates but no day", async () => {
      await renderDialog();
      await whenIs("Repeating");
      await pickTo("2026-12-31");
      // The primary names what is missing and stays off, so there is no Next to press.
      expect(screen.getByTestId("close-primary")).toHaveTextContent(/^Choose days$/);
      expect(screen.getByTestId("close-primary")).toBeDisabled();
    });
  });

  it("has no axe violations on either step", async () => {
    await renderDialog();
    expect((await axe(document.body, AXE_OPTIONS)).violations).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await flushPending();
    expect((await axe(document.body, AXE_OPTIONS)).violations).toEqual([]);
  });
});
