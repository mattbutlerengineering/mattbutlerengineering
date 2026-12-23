import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import type { AvailabilityBlock, AvailabilityConfigV2State, ClosureImpact } from "@mbe/types";

vi.mock("../../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("./closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});
vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ user: { id: "auth0|me" } }) }));

import { CloseDialog } from "./CloseDialog.js";
import { guestMessageField } from "./close-dialog-test-helpers.js";
import { fixtureConfigV2 } from "./test-fixture-v2.js";
import { apiWrapper, fakeApi, resetFakeApi } from "./closure-api-test-helpers.js";

/** Dec 24 to 26, whole venue, with a message: the closure being edited. */
const RANGE: AvailabilityBlock = {
  id: "range-1",
  targetKind: "venue",
  startsOn: "2026-12-24",
  endsOn: "2026-12-26",
  repeatWeekdays: [],
  excludedDates: [],
  source: "manual",
  guestMessage: "Closed for the holidays",
};

const NONE: ClosureImpact = { reservations: 0, covers: 0, depositsHeld: 0, groups: [] };
const NEW_DATE: ClosureImpact = {
  reservations: 1,
  covers: 2,
  depositsHeld: 0,
  groups: [
    {
      groupKey: "2026-12-27:closed",
      date: "2026-12-27",
      kind: "closed",
      covers: 2,
      depositsHeld: 0,
      reservations: [
        {
          id: "r1",
          startTime: "2026-12-27T17:30:00Z",
          endTime: "2026-12-27T19:00:00Z",
          partySize: 2,
          guestName: "Guest 1",
          deposit: null,
          runsIntoClosure: false,
        },
      ],
    },
  ],
};

const saved = (cancel: number) => ({
  ruleId: "new",
  version: 8,
  changeId: "chg-1",
  outcomes: { cancel, move: 0, keep_notify: 0, keep_silent: 0 },
});

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
let queries = client();

/** Waits for every read to answer, and for the screen to take the answers. */
async function settle() {
  await waitFor(() => expect(queries.isFetching()).toBe(0));
  await act(() => new Promise<void>((resolve) => setTimeout(resolve)));
}

async function renderEdit(
  opts: { live?: AvailabilityBlock | null; onSavedQuietly?: () => void } = {}
) {
  const live = opts.live === undefined ? RANGE : opts.live;
  const state: AvailabilityConfigV2State = {
    config: fixtureConfigV2({ availabilityBlocks: live ? [live] : [] }),
    version: 7,
    source: "rows",
  };
  const onClose = vi.fn();
  const onSavedQuietly = opts.onSavedQuietly ?? vi.fn();
  render(
    <ToastProvider>
      <main>
        <CloseDialog
          venueId="venue-1"
          state={state}
          timezone="America/Los_Angeles"
          today="2026-12-01"
          initialDate={RANGE.startsOn}
          editing={RANGE}
          onSavedQuietly={onSavedQuietly}
          onClose={onClose}
        />
      </main>
    </ToastProvider>,
    { wrapper: apiWrapper(queries) }
  );
  await settle();
  return { onClose, onSavedQuietly };
}

describe("CloseDialog editing a saved closure (#7984)", () => {
  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    resetFakeApi();
    queries = client();
    fakeApi.floorPlanSections.list.mockResolvedValue([{ id: "sec-bar", name: "Bar" }]);
  });

  it("opens on the closure as saved, and asks about it replacing the saved one", async () => {
    await renderEdit();
    const dialog = screen.getByRole("dialog", { name: "Edit closure" });

    expect(within(dialog).getByRole("combobox", { name: "When" })).toHaveTextContent("Date range");
    expect(guestMessageField()).toHaveValue("Closed for the holidays");
    await waitFor(() => expect(fakeApi.availability.getClosureImpactV2).toHaveBeenCalled());
    const [, target, alongside] = fakeApi.availability.getClosureImpactV2.mock.calls.at(-1)!;
    expect(alongside).toEqual({
      upsertExceptions: [],
      removeExceptions: [],
      upsertBlocks: [],
      removeBlocks: ["range-1"],
      replaces: { kind: "block", block: RANGE },
    });
    expect(target.kind).toBe("block");
    expect(target.block).toMatchObject({
      startsOn: "2026-12-24",
      endsOn: "2026-12-26",
    });
    expect(target.block.id).not.toBe("range-1");
  });

  it("offers One date, Date range and Until I reopen, never Tonight, Several dates or Repeating", async () => {
    await renderEdit();
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("combobox", { name: "When" }));
    const offered = screen.getAllByRole("option").map((o) => o.textContent);
    expect(offered).toEqual(["One date", "Date range", "Until I reopen"]);
  });

  it("saves with nothing to decide, replacing the saved closure, and hands the change over for Undo", async () => {
    fakeApi.availability.createClosureV2.mockResolvedValue(saved(0));
    const { onClose, onSavedQuietly } = await renderEdit();

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const { body } = { body: fakeApi.availability.createClosureV2.mock.calls[0]![1] };
    expect(body).toMatchObject({
      expectedVersion: 7,
      alongside: {
        upsertExceptions: [],
        removeExceptions: [],
        upsertBlocks: [],
        removeBlocks: ["range-1"],
        replaces: { kind: "block", block: RANGE },
      },
      decisions: [],
    });
    expect(body.target.block.id).not.toBe("range-1");
    expect(onSavedQuietly).toHaveBeenCalledWith(saved(0), expect.any(String));
  });

  it("decides only on the bookings the new dates close, in Step 2, and offers no Undo once a guest is told", async () => {
    fakeApi.availability.getClosureImpactV2.mockResolvedValue(NEW_DATE);
    fakeApi.availability.createClosureV2.mockResolvedValue(saved(1));
    const { onClose, onSavedQuietly } = await renderEdit();
    const dialog = screen.getByRole("dialog");

    fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
    expect(within(dialog).getByText(/closed · 1 booking/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("radio", { name: /Cancel, notify & refund/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Close and cancel 1" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(
      { body: fakeApi.availability.createClosureV2.mock.calls[0]![1] }.body.decisions
    ).toHaveLength(1);
    expect(onSavedQuietly).not.toHaveBeenCalled();
  });

  describe("an edit that gives dates back to cancelled guests (#8413)", () => {
    const GIVES_BACK: ClosureImpact = { ...NONE, givenBack: { guests: 2 } };

    it("asks about them in Step 2, told by default, and sends the choice with the save", async () => {
      fakeApi.availability.getClosureImpactV2.mockResolvedValue(GIVES_BACK);
      fakeApi.availability.createClosureV2.mockResolvedValue(saved(0));
      const { onClose } = await renderEdit();
      const dialog = screen.getByRole("dialog");

      fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
      const tell = within(dialog).getByRole("checkbox", { name: /Tell the 2 guests we cancelled/ });
      expect(tell).toBeChecked();
      expect(within(dialog).getByText(/Guests are told right away/)).toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));

      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect({ body: fakeApi.availability.createClosureV2.mock.calls[0]![1] }.body).toMatchObject({
        tellGivenBackGuests: true,
      });
    });

    it("tells no one, and still offers Undo, when the Manager unticks it", async () => {
      fakeApi.availability.getClosureImpactV2.mockResolvedValue(GIVES_BACK);
      fakeApi.availability.createClosureV2.mockResolvedValue(saved(0));
      const { onClose, onSavedQuietly } = await renderEdit();
      const dialog = screen.getByRole("dialog");

      fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
      fireEvent.click(within(dialog).getByRole("checkbox", { name: /Tell the 2 guests/ }));
      expect(within(dialog).queryByText(/Guests are told right away/)).toBeNull();
      fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));

      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect({ body: fakeApi.availability.createClosureV2.mock.calls[0]![1] }.body).toMatchObject({
        tellGivenBackGuests: false,
      });
      expect(onSavedQuietly).toHaveBeenCalledWith(saved(0), expect.any(String));
    });

    it("describes the primary button by the note only while the note is shown", async () => {
      fakeApi.availability.getClosureImpactV2.mockResolvedValue(GIVES_BACK);
      await renderEdit();
      const dialog = screen.getByRole("dialog");

      fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
      const save = within(dialog).getByRole("button", { name: "Save changes" });
      expect(save).toHaveAttribute("aria-describedby", "close-step-two-note");
      expect(document.getElementById("close-step-two-note")).not.toBeNull();

      fireEvent.click(within(dialog).getByRole("checkbox", { name: /Tell the 2 guests/ }));
      expect(save).not.toHaveAttribute("aria-describedby");
      expect(document.getElementById("close-step-two-note")).toBeNull();
    });

    it("offers no Undo once the save told a given-back guest", async () => {
      fakeApi.availability.getClosureImpactV2.mockResolvedValue(GIVES_BACK);
      fakeApi.availability.createClosureV2.mockResolvedValue({ ...saved(0), givenBackNotified: 2 });
      const { onClose, onSavedQuietly } = await renderEdit();
      const dialog = screen.getByRole("dialog");

      fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));

      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(onSavedQuietly).not.toHaveBeenCalled();
    });

    it("decides the new dates' bookings and the given-back guests in the same Step 2", async () => {
      fakeApi.availability.getClosureImpactV2.mockResolvedValue({
        ...NEW_DATE,
        givenBack: { guests: 1 },
      });
      fakeApi.availability.createClosureV2.mockResolvedValue(saved(1));
      const { onClose } = await renderEdit();
      const dialog = screen.getByRole("dialog");

      fireEvent.click(within(dialog).getByRole("button", { name: "Next" }));
      expect(within(dialog).getByText(/closed · 1 booking/)).toBeInTheDocument();
      expect(
        within(dialog).getByRole("checkbox", { name: /Tell the 1 guest we cancelled/ })
      ).toBeChecked();
      fireEvent.click(within(dialog).getByRole("radio", { name: /Cancel, notify & refund/ }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Close and cancel 1" }));

      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect({ body: fakeApi.availability.createClosureV2.mock.calls[0]![1] }.body).toMatchObject({
        tellGivenBackGuests: true,
      });
    });

    it("asks nothing when the edit gives back no told guest", async () => {
      fakeApi.availability.getClosureImpactV2.mockResolvedValue(NONE);
      fakeApi.availability.createClosureV2.mockResolvedValue(saved(0));
      const { onClose } = await renderEdit();

      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(
        { body: fakeApi.availability.createClosureV2.mock.calls[0]![1] }.body
      ).not.toHaveProperty("tellGivenBackGuests");
    });
  });

  it("will not save over a closure a teammate changed while it was open", async () => {
    await renderEdit({ live: { ...RANGE, endsOn: "2026-12-30" } });
    expect(screen.getByText(/Someone changed this closure/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  });

  it("will not save when the closure was removed while it was open", async () => {
    await renderEdit({ live: null });
    expect(screen.getByText(/This closure was removed/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  });
});
