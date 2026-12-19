import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import { ApiClientError } from "@mbe/api-client";
import type { AvailabilityConfigState, ClosureImpact } from "@mbe/types";

// The sheet's chat reads the session; signed out, it renders no chat.
vi.mock("@mbe/auth/react", () => ({
  useAuth: () => ({ isAuthenticated: false, accessToken: null }),
}));
vi.mock("../../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("./closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});

import { AddSpecialDatesSheet } from "./AddSpecialDatesSheet.js";
import { fixtureConfig } from "./resolved-day-fixtures.js";
import { apiWrapper, fakeApi, resetFakeApi, flushPending } from "./closure-api-test-helpers.js";

/**
 * `pickDate` (below) closes the date picker's calendar Popover on every call, and that exit is a
 * real spring in jsdom (~0.75 s to unmount) unless the device prefers reduced motion — the one
 * signal `useMotionPreset()` reads to collapse it to a single frame. `pickDate` runs in nearly
 * every test in this file, so reduced motion is the default here; the animation itself still gets
 * exercised once, under normal motion, in "the calendar's close animation" below.
 */
function matchMediaStub(reducedMotion: boolean) {
  return ((query: string) => ({
    matches: query === "(prefers-reduced-motion: reduce)" && reducedMotion,
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

Object.defineProperty(window, "matchMedia", {
  writable: true,
  configurable: true,
  value: matchMediaStub(true),
});

const impact = (
  date: string,
  count: number,
  kind: "closed" | "shortened" = "closed"
): ClosureImpact => ({
  reservations: count,
  covers: count * 2,
  depositsHeld: 0,
  groups:
    count === 0
      ? []
      : [
          {
            groupKey: `${date}:${kind}`,
            date,
            kind,
            covers: count * 2,
            depositsHeld: 0,
            reservations: Array.from({ length: count }, (_, i) => ({
              id: `${date}-${i}`,
              startTime: `${date}T17:30:00Z`,
              endTime: `${date}T19:00:00Z`,
              partySize: 2,
              guestName: `Guest ${date} ${i + 1}`,
              deposit: null,
              runsIntoClosure: false,
            })),
          },
        ],
});

const result = (ruleId: string, cancel: number, keep: number) => ({
  ruleId,
  version: 8,
  changeId: `chg-${ruleId}`,
  outcomes: { cancel, move: 0, keep_notify: keep, keep_silent: 0 },
});

function renderSheet(
  config = fixtureConfig(),
  extra: Partial<ComponentProps<typeof AddSpecialDatesSheet>> = {}
) {
  const onStale = vi.fn();
  const onClose = vi.fn();
  const onEditDay = vi.fn();
  const element = (next: typeof config, version: number) => (
    <ToastProvider>
      <main>
        <AddSpecialDatesSheet
          venueId="venue-1"
          state={{ config: next, version, source: "rows" } as AvailabilityConfigState}
          timezone="America/Los_Angeles"
          today="2026-12-01"
          onStale={onStale}
          onClose={onClose}
          onEditDay={onEditDay}
          {...extra}
        />
      </main>
    </ToastProvider>
  );
  const view = render(element(config, 7), { wrapper: apiWrapper() });
  /** The config reloaded with `next`: what `onStale` brings back. */
  const reload = (next: typeof config, version: number) => view.rerender(element(next, version));
  return { onClose, onEditDay, onStale, reload };
}

/** Picks `iso` in the nth row's date picker (the calendar opens on the mocked December). */
async function pickDate(row: number, iso: string) {
  fireEvent.click(screen.getAllByLabelText("Date")[row]!);
  const cell = await waitFor(() => {
    const el = document.querySelector<HTMLElement>(`[data-date="${iso}"]`);
    if (!el) throw new Error(`no day cell for ${iso}`);
    return el;
  });
  fireEvent.click(cell);
  await waitFor(() => expect(document.querySelector("[role=grid]")).toBeNull());
}

/** The impact lookup's answers, one date after another, as the sheet asks them. */
const lookups = (...impacts: readonly ClosureImpact[]) =>
  impacts.forEach((one) => fakeApi.availability.getClosureImpact.mockResolvedValueOnce(one));
/** What each save sent, as the API got it. */
const saves = () =>
  fakeApi.availability.createClosures.mock.calls.map(([venueId, body, idempotencyKey]) => ({
    venueId,
    body,
    idempotencyKey,
  }));

const addRow = () => fireEvent.click(screen.getByRole("button", { name: "Add another date" }));
const primary = () => screen.getByTestId("add-dates-primary");

describe("AddSpecialDatesSheet", () => {
  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T12:00:00"));
    resetFakeApi();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe("Special hours hands off to the day editor (D5.1)", () => {
    it("renders no inline hours rows and no Same as another day", async () => {
      renderSheet();
      await pickDate(0, "2026-12-25");
      fireEvent.click(screen.getByRole("radio", { name: "Special hours" }));
      expect(screen.queryByRole("button", { name: /^Remove (Lunch|Dinner)/ })).toBeNull();
      expect(screen.queryByRole("radio", { name: "Same as another day" })).toBeNull();
      expect(screen.queryByRole("combobox", { name: "Copy hours from" })).toBeNull();
    });

    it("opens the day editor on the chosen date from Next, without asking about bookings", async () => {
      const { onEditDay } = renderSheet();
      await pickDate(0, "2026-12-25");
      fireEvent.click(screen.getByRole("radio", { name: "Special hours" }));
      fireEvent.click(primary());
      expect(onEditDay).toHaveBeenCalledWith("2026-12-25");
      await flushPending();
      expect(fakeApi.availability.getClosureImpact).not.toHaveBeenCalled();
      expect(fakeApi.availability.createClosures).not.toHaveBeenCalled();
    });

    it("needs a date first, as Closed does", () => {
      const { onEditDay } = renderSheet();
      fireEvent.click(screen.getByRole("radio", { name: "Special hours" }));
      fireEvent.click(primary());
      expect(screen.getByRole("alert").textContent).toBe("Pick a date.");
      expect(onEditDay).not.toHaveBeenCalled();
    });

    it("hands off one date only: with several dates it says so and stays", async () => {
      const { onEditDay } = renderSheet();
      await pickDate(0, "2026-12-25");
      fireEvent.click(screen.getByRole("radio", { name: "Special hours" }));
      addRow();
      await pickDate(1, "2026-12-26");
      fireEvent.click(primary());
      expect(screen.getByRole("alert").textContent).toMatch(/One date at a time/);
      await flushPending();
      expect(onEditDay).not.toHaveBeenCalled();
      expect(fakeApi.availability.getClosureImpact).not.toHaveBeenCalled();
    });
  });

  it("asks one combined Step 2 for two closures and saves every decision in one call", async () => {
    lookups(impact("2026-12-24", 2), impact("2026-12-25", 3));
    fakeApi.availability.createClosures.mockResolvedValue({
      version: 8,
      results: [result("a", 2, 0), result("b", 0, 3)],
    });
    renderSheet();
    await pickDate(0, "2026-12-24");
    addRow();
    await pickDate(1, "2026-12-25");

    fireEvent.click(primary());
    await screen.findByText(/closed · 2 bookings/);
    await flushPending();
    expect(fakeApi.availability.getClosureImpact).toHaveBeenCalledTimes(2);
    expect(fakeApi.availability.getClosureImpact.mock.calls.map(([, r]) => r.startsOn)).toEqual([
      "2026-12-24",
      "2026-12-25",
    ]);
    // One Step 2 holds the groups of both dates, each with its own required choice.
    expect(screen.getAllByRole("radiogroup", { name: /What should happen/ })).toHaveLength(2);
    expect(screen.getByText(/closed · 3 bookings/)).toBeTruthy();
    expect(primary().textContent).toBe("Choose for each group");
    expect(primary()).toHaveProperty("disabled", true);
    expect(primary()).toHaveAccessibleDescription(/each group of bookings/i);

    const groups = screen.getAllByRole("radiogroup", { name: /What should happen/ });
    fireEvent.click(within(groups[0]!).getByRole("radio", { name: /Cancel, notify & refund/ }));
    fireEvent.click(within(groups[1]!).getByRole("radio", { name: /Keep them and notify/ }));
    expect(primary().textContent).toBe("Save 2 dates · cancel 2 · keep 3");

    fireEvent.click(primary());
    await waitFor(() => expect(fakeApi.availability.createClosures).toHaveBeenCalledTimes(1));
    const { body, venueId } = saves()[0]!;
    expect(venueId).toBe("venue-1");
    expect(body.expectedVersion).toBe(7);
    expect(body.items).toHaveLength(2);
    expect(body.items[0]).toMatchObject({
      rule: { kind: "closure", startsOn: "2026-12-24" },
      decisions: [{ groupKey: "2026-12-24:closed", action: "cancel" }],
    });
    expect(body.items[1]).toMatchObject({
      rule: { kind: "closure", startsOn: "2026-12-25" },
      decisions: [{ groupKey: "2026-12-25:closed", action: "keep_notify" }],
    });
    await flushPending();
    expect(fakeApi.availability.saveConfig).not.toHaveBeenCalled();
  });

  it("previews each date's own message when the rows differ (#7983)", async () => {
    lookups(impact("2026-12-24", 2), impact("2026-12-25", 2));
    renderSheet();
    await pickDate(0, "2026-12-24");
    addRow();
    await pickDate(1, "2026-12-25");
    fireEvent.change(screen.getAllByLabelText(/Message for guests/)[0]!, {
      target: { value: "Early close for Christmas Eve" },
    });
    fireEvent.change(screen.getAllByLabelText(/Message for guests/)[1]!, {
      target: { value: "Closed for the holiday" },
    });
    fireEvent.click(primary());
    await screen.findByText("Step 2 of 2");

    for (const radio of screen.getAllByRole("radio", { name: /Cancel, notify & refund/ })) {
      fireEvent.click(radio);
    }
    for (const button of screen.getAllByRole("button", { name: "Preview message" })) {
      fireEvent.click(button);
    }

    await waitFor(() =>
      expect(fakeApi.availability.getClosureNoticePreview).toHaveBeenCalledTimes(2)
    );
    const asked = fakeApi.availability.getClosureNoticePreview.mock.calls.map(
      ([, body]) => [body.closureDate, body.message] as const
    );
    expect(asked).toContainEqual(["2026-12-24", "Early close for Christmas Eve"]);
    expect(asked).toContainEqual(["2026-12-25", "Closed for the holiday"]);
  });

  it("applies one shared message to every closure", async () => {
    lookups(impact("2026-12-24", 0), impact("2026-12-25", 0));
    fakeApi.availability.createClosures.mockResolvedValue({
      version: 9,
      results: [result("a", 0, 0), result("b", 0, 0)],
    });
    renderSheet();
    await pickDate(0, "2026-12-24");
    addRow();
    await pickDate(1, "2026-12-25");
    fireEvent.click(screen.getByRole("checkbox", { name: "Use one message for every date" }));
    fireEvent.change(screen.getByLabelText(/Message for guests \(every date\)/), {
      target: { value: "Closed for the holiday" },
    });
    fireEvent.click(primary());

    await waitFor(() => expect(fakeApi.availability.createClosures).toHaveBeenCalledTimes(1));
    const { items } = saves()[0]!.body;
    expect(items.map((i: { rule: { guestMessage: string } }) => i.rule.guestMessage)).toEqual([
      "Closed for the holiday",
      "Closed for the holiday",
    ]);
  });

  it("reloads the config on a version conflict and asks again before a retry", async () => {
    fakeApi.availability.getClosureImpact.mockResolvedValue(impact("2026-12-24", 0));
    fakeApi.availability.createClosures.mockRejectedValueOnce({
      message: "conflict",
      problemDetails: {
        type: "about:blank",
        title: "Conflict",
        status: 409,
        detail: "Availability changed since you loaded it.",
        code: "version-conflict",
      },
    });
    const { onStale } = renderSheet();
    await pickDate(0, "2026-12-24");
    fireEvent.click(primary());

    await screen.findByText(/No booking was cancelled/);
    expect(onStale).toHaveBeenCalledTimes(1);
    // Back on Step 1 with a fresh preview due, not a retry of the stale save.
    expect(primary().textContent).toBe("Next");
    await flushPending();
    expect(fakeApi.availability.createClosures).toHaveBeenCalledTimes(1);
  });

  const problem = (status: number, code: string, reservationIds?: string[]) => ({
    message: code,
    problemDetails: {
      type: "about:blank",
      title: code,
      status,
      detail: "Refused.",
      code,
      ...(reservationIds ? { reservationIds } : {}),
    },
  });

  it("asks again after a refused move, so the proposals match what the save will do (#7983)", async () => {
    lookups(impact("2026-12-24", 2), impact("2026-12-24", 2));
    fakeApi.availability.createClosures.mockRejectedValueOnce(
      problem(422, "move-unavailable", ["2026-12-24-1"])
    );
    renderSheet();
    await pickDate(0, "2026-12-24");
    fireEvent.click(primary());
    await screen.findByText(/closed · 2 bookings/);
    fireEvent.click(screen.getByRole("radio", { name: /Cancel, notify & refund/ }));
    fireEvent.click(primary());

    expect(await screen.findByText(/Couldn't move Guest 2026-12-24 2/)).toBeTruthy();
    await waitFor(() => expect(fakeApi.availability.getClosureImpact).toHaveBeenCalledTimes(2));
    expect(primary().textContent).toBe("Choose for each group");
  });

  it("asks again on the fresh bookings when a group changed before the save", async () => {
    lookups(impact("2026-12-24", 2), impact("2026-12-24", 3));
    fakeApi.availability.createClosures.mockRejectedValueOnce(problem(422, "decision-required"));
    renderSheet();
    await pickDate(0, "2026-12-24");
    fireEvent.click(primary());
    await screen.findByText(/closed · 2 bookings/);
    fireEvent.click(screen.getByRole("radio", { name: /Cancel, notify & refund/ }));
    fireEvent.click(primary());

    expect(await screen.findByText(/bookings changed while you were deciding/i)).toBeTruthy();
    // The new group replaces the old one, and the old choice is gone.
    await screen.findByText(/closed · 3 bookings/);
    await flushPending();
    expect(fakeApi.availability.getClosureImpact).toHaveBeenCalledTimes(2);
    expect(primary().textContent).toBe("Choose for each group");
    // Deciding again sends the fresh reservation ids, not the first group's.
    fakeApi.availability.createClosures.mockResolvedValue({
      version: 8,
      results: [result("a", 3, 0)],
    });
    fireEvent.click(screen.getByRole("radio", { name: /Cancel, notify & refund/ }));
    fireEvent.click(primary());
    await waitFor(() => expect(fakeApi.availability.createClosures).toHaveBeenCalledTimes(2));
    expect(saves()[1]!.body.items[0].decisions[0].reservationIds).toHaveLength(3);
  });

  it("refreshes and stops when the attempt had already been saved", async () => {
    fakeApi.availability.getClosureImpact.mockResolvedValue(impact("2026-12-24", 2));
    fakeApi.availability.createClosures.mockRejectedValueOnce(problem(409, "closure-exists"));
    const { onStale } = renderSheet();
    await pickDate(0, "2026-12-24");
    fireEvent.click(primary());
    await screen.findByText(/closed · 2 bookings/);
    fireEvent.click(screen.getByRole("radio", { name: /Cancel, notify & refund/ }));
    fireEvent.click(primary());

    expect(await screen.findByText(/already saved/i)).toBeTruthy();
    expect(onStale).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/No booking was cancelled/)).toBeNull();
  });

  describe("a save whose response was lost (#7978)", () => {
    const lost = () => new TypeError("Failed to fetch");
    const conflict = () => problem(409, "version-conflict");
    const saveDec24 = async () => {
      fakeApi.availability.getClosureImpact.mockResolvedValueOnce(impact("2026-12-24", 2));
      await pickDate(0, "2026-12-24");
      fireEvent.click(primary());
      await screen.findByText(/closed · 2 bookings/);
      fireEvent.click(screen.getByRole("radio", { name: /Cancel, notify & refund/ }));
      fireEvent.click(primary());
      await waitFor(() => expect(fakeApi.availability.createClosures).toHaveBeenCalledTimes(1));
    };

    it("does not say nothing was cancelled, since it may have been", async () => {
      fakeApi.availability.createClosures.mockRejectedValueOnce(lost());
      renderSheet();
      await saveDec24();

      const alert = await screen.findByRole("alert");
      expect(alert.textContent).not.toMatch(/No booking was cancelled/);
      expect(alert.textContent).toMatch(/may have gone through/);
    });

    it("still says nothing was cancelled when the server answered with a refusal", async () => {
      fakeApi.availability.createClosures.mockRejectedValueOnce(
        new ApiClientError(
          { type: "about:blank", title: "Invalid", status: 422, detail: "Refused." } as never,
          "POST",
          "closures"
        )
      );
      renderSheet();
      await saveDec24();

      expect((await screen.findByRole("alert")).textContent).toMatch(/No booking was cancelled/);
    });

    it("retries unchanged under the same key and rule ids, which replays the truth", async () => {
      fakeApi.availability.createClosures.mockRejectedValueOnce(lost()).mockResolvedValueOnce({
        version: 8,
        results: [result("a", 2, 0)],
      });
      renderSheet();
      await saveDec24();
      await screen.findByRole("alert");
      fireEvent.click(primary());

      await waitFor(() => expect(fakeApi.availability.createClosures).toHaveBeenCalledTimes(2));
      const [first, second] = saves();
      expect(second!.idempotencyKey).toBe(first!.idempotencyKey);
      expect(second!.body.items[0].rule.id).toBe(first!.body.items[0].rule.id);
    });

    it("sends an edit after the failure as a new attempt, not a replay of the old one", async () => {
      fakeApi.availability.createClosures
        .mockRejectedValueOnce(lost())
        .mockRejectedValueOnce(conflict());
      renderSheet();
      await saveDec24();
      await screen.findByRole("alert");

      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      fakeApi.availability.getClosureImpact.mockResolvedValueOnce(impact("2026-12-26", 1));
      await pickDate(0, "2026-12-26");
      fireEvent.click(primary());
      fireEvent.click(await screen.findByRole("radio", { name: /Cancel, notify & refund/ }));
      fireEvent.click(primary());

      await waitFor(() => expect(fakeApi.availability.createClosures).toHaveBeenCalledTimes(2));
      const [first, second] = saves();
      expect(second!.idempotencyKey).not.toBe(first!.idempotencyKey);
      expect(second!.body.items[0].rule.id).not.toBe(first!.body.items[0].rule.id);
      expect(second!.body.items[0].rule.startsOn).toBe("2026-12-26");
    });

    it("shows what really applied once the reload finds the earlier try saved", async () => {
      fakeApi.availability.createClosures
        .mockRejectedValueOnce(lost())
        .mockRejectedValueOnce(conflict());
      const { reload, onClose, onStale } = renderSheet();
      await saveDec24();
      await screen.findByRole("alert");
      const saved = saves()[0]!.body.items[0].rule;

      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      fakeApi.availability.getClosureImpact.mockResolvedValueOnce(impact("2026-12-26", 1));
      await pickDate(0, "2026-12-26");
      fireEvent.click(primary());
      fireEvent.click(await screen.findByRole("radio", { name: /Cancel, notify & refund/ }));
      fireEvent.click(primary());
      await waitFor(() => expect(fakeApi.availability.createClosures).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(onStale).toHaveBeenCalled());

      reload(fixtureConfig(saved), 8);

      // Named, because the form now shows Dec 26 and this reads as that date otherwise (#7978).
      const notice = await screen.findByText(/An earlier try for Dec 24 was saved: cancel 2/);
      expect(notice).toBeTruthy();
      expect(screen.queryByText(/Dec 26/)).toBeNull();
      expect(screen.queryByTestId("add-dates-primary")).toBeNull();
      expect(screen.queryByText(/No booking was cancelled/)).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Done" }));
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("warns and reloads when the Manager leaves after it", async () => {
      fakeApi.availability.createClosures.mockRejectedValueOnce(lost());
      const { onClose, onStale } = renderSheet();
      await saveDec24();
      await screen.findByRole("alert");
      onStale.mockClear();

      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

      const ask = screen.getByRole("alertdialog", { name: "Leave this closure?" });
      expect(onClose).not.toHaveBeenCalled();
      fireEvent.click(within(ask).getByRole("button", { name: "Leave" }));
      // Reduced motion collapses the alert dialog's exit to one frame, so its state settles on a
      // later microtask than the real spring did: wait for it instead of reading onClose bare.
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
      expect(onStale).toHaveBeenCalledTimes(1);
    });
  });

  it("blocks Next on a missing date", async () => {
    renderSheet();
    fireEvent.click(primary());
    expect(screen.getByRole("alert").textContent).toMatch(/Pick a date/);
    await flushPending();
    expect(fakeApi.availability.getClosureImpact).not.toHaveBeenCalled();
  });

  it("says only 'Pick a date' for an empty date, and moves focus to that field", async () => {
    renderSheet();
    fireEvent.click(primary());
    expect(screen.getByRole("alert").textContent).toBe("Pick a date.");
    await waitFor(() => expect(document.activeElement).toBe(screen.getAllByLabelText("Date")[0]));
  });

  it("marks the invalid date field for assistive tech, not just a sibling alert", () => {
    renderSheet();
    fireEvent.click(primary());
    const dateField = screen.getAllByLabelText("Date")[0]!;
    expect(dateField).toHaveAttribute("aria-invalid", "true");
    expect(dateField.getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
  });

  it("keeps the catch-all message for a date that is set but not allowed", async () => {
    renderSheet();
    await pickDate(0, "2026-12-24");
    addRow();
    await pickDate(1, "2026-12-24");
    fireEvent.click(primary());
    expect(screen.getByRole("alert").textContent).toMatch(/today or later, once/);
  });

  it("moves focus to the new row's date field on Add another date", async () => {
    renderSheet();
    addRow();
    await waitFor(() => expect(document.activeElement).toBe(screen.getAllByLabelText("Date")[1]));
  });

  it("shows the character counter once per message field", () => {
    renderSheet();
    addRow();
    expect(screen.getAllByText("0/200")).toHaveLength(2);
    fireEvent.click(screen.getByRole("checkbox", { name: "Use one message for every date" }));
    // The rows' own message fields go away; the shared one takes their place.
    expect(screen.getAllByText(/^\d+\/200$/)).toHaveLength(1);
  });

  it("offers one message for every date only once there are two dates", () => {
    renderSheet();
    const share = () => screen.queryByRole("checkbox", { name: "Use one message for every date" });
    expect(share()).toBeNull();
    addRow();
    fireEvent.click(share()!);
    // Back to one date with it on: it stays, so the shared message is not hidden with no way back.
    fireEvent.click(screen.getAllByRole("button", { name: /^Remove date/ })[1]!);
    expect(share()).toBeChecked();
    expect(screen.getByLabelText(/Message for guests \(every date\)/)).toBeInTheDocument();
  });

  it("explains an over-limit message on a date row", () => {
    renderSheet();
    fireEvent.change(screen.getByLabelText(/Message for guests/), {
      target: { value: "x".repeat(201) },
    });
    expect(screen.getByText("Keep it to 200 characters.").getAttribute("role")).toBe("alert");
  });

  it("explains an over-limit shared message", () => {
    renderSheet();
    addRow();
    fireEvent.click(screen.getByRole("checkbox", { name: "Use one message for every date" }));
    fireEvent.change(screen.getByLabelText(/Message for guests \(every date\)/), {
      target: { value: "x".repeat(201) },
    });
    expect(screen.getByText("Keep it to 200 characters.").getAttribute("role")).toBe("alert");
  });

  it("clears the shared-message error once the text is back under the limit", async () => {
    renderSheet();
    addRow();
    await pickDate(0, "2026-12-24");
    fireEvent.click(screen.getByRole("checkbox", { name: "Use one message for every date" }));
    const field = screen.getByLabelText(/Message for guests \(every date\)/);
    fireEvent.change(field, { target: { value: "x".repeat(201) } });
    fireEvent.click(primary());
    fireEvent.change(field, { target: { value: "x".repeat(181) } });
    expect(screen.queryByText("Keep it to 200 characters.")).toBeNull();
  });

  it("judges message length trimmed, as Next does", () => {
    renderSheet();
    fireEvent.change(screen.getByLabelText(/Message for guests/), {
      target: { value: `${"x".repeat(199)}  ` },
    });
    expect(screen.queryByText("Keep it to 200 characters.")).toBeNull();
  });

  it("judges the shared message length trimmed, as Next does", () => {
    renderSheet();
    addRow();
    fireEvent.click(screen.getByRole("checkbox", { name: "Use one message for every date" }));
    fireEvent.change(screen.getByLabelText(/Message for guests \(every date\)/), {
      target: { value: `${"x".repeat(199)}  ` },
    });
    expect(screen.queryByText("Keep it to 200 characters.")).toBeNull();
  });

  it("starts the date picker's weeks on Monday", () => {
    renderSheet();
    fireEvent.click(screen.getAllByLabelText("Date")[0]!);
    expect(screen.getAllByRole("columnheader")[0]!.textContent).toMatch(/^Mo/);
  });

  describe("the calendar's close animation, under normal motion", () => {
    beforeEach(() => {
      window.matchMedia = matchMediaStub(false);
    });
    afterEach(() => {
      window.matchMedia = matchMediaStub(true);
    });

    it("still closes the calendar grid on a day pick, with real motion playing", async () => {
      renderSheet();
      fireEvent.click(screen.getAllByLabelText("Date")[0]!);
      const cell = await waitFor(() => {
        const el = document.querySelector<HTMLElement>('[data-date="2026-12-25"]');
        if (!el) throw new Error("no day cell for 2026-12-25");
        return el;
      });
      fireEvent.click(cell);
      await waitFor(() => expect(document.querySelector("[role=grid]")).toBeNull(), {
        timeout: 3000,
      });
    });
  });
});

describe("AddSpecialDatesSheet from a holiday (autoNext, savedTitle, onSaved)", () => {
  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T12:00:00"));
    resetFakeApi();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const christmas = [{ date: "2026-12-25", name: "Christmas Day", kind: "closed" as const }];

  it("saves straight away with no drawer when nothing is affected, and names the holiday in the toast", async () => {
    fakeApi.availability.getClosureImpact.mockResolvedValue(impact("2026-12-25", 0));
    fakeApi.availability.createClosures.mockResolvedValue({
      version: 8,
      results: [result("c", 0, 0)],
    });
    const onSaved = vi.fn();
    const { onClose } = renderSheet(fixtureConfig(), {
      initialRows: christmas,
      autoNext: true,
      savedTitle: "Closed on Christmas Day, Fri, Dec 25",
      onSaved,
    });
    // The drawer is never shown while there is nothing to decide.
    expect(screen.queryByRole("dialog")).toBeNull();

    await waitFor(() => expect(fakeApi.availability.createClosures).toHaveBeenCalledTimes(1));
    expect(saves()[0]!.body.items[0].rule).toMatchObject({
      kind: "closure",
      startsOn: "2026-12-25",
    });
    expect(await screen.findByText("Closed on Christmas Day, Fri, Dec 25")).toBeTruthy();
    expect(screen.queryByText(/special date saved/)).toBeNull();
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers Undo on the toast of a holiday closed in one step, and Undo reverts that save", async () => {
    fakeApi.availability.getClosureImpact.mockResolvedValue(impact("2026-12-25", 0));
    fakeApi.availability.createClosures.mockResolvedValue({
      version: 8,
      results: [result("c", 0, 0)],
    });
    fakeApi.availability.revertChange.mockResolvedValue({ version: 9, changeId: "chg-undo" });
    renderSheet(fixtureConfig(), {
      initialRows: christmas,
      autoNext: true,
      savedTitle: "Closed on Christmas Day, Fri, Dec 25",
    });

    expect(await screen.findByText("Closed on Christmas Day, Fri, Dec 25")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(fakeApi.availability.revertChange).toHaveBeenCalledWith("venue-1", "chg-c", 8)
    );
  });

  it("offers no Undo when something runs after the save, as when Change replaces a decision", async () => {
    fakeApi.availability.getClosureImpact.mockResolvedValue(impact("2026-12-25", 0));
    fakeApi.availability.createClosures.mockResolvedValue({
      version: 8,
      results: [result("c", 0, 0)],
    });
    const onSaved = vi.fn();
    renderSheet(fixtureConfig(), {
      initialRows: christmas,
      autoNext: true,
      savedTitle: "Closed on Christmas Day, Fri, Dec 25",
      onSaved,
    });

    expect(await screen.findByText("Closed on Christmas Day, Fri, Dec 25")).toBeTruthy();
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("offers no Undo when the save told guests, which the server would refuse to revert", async () => {
    fakeApi.availability.getClosureImpact.mockResolvedValue(impact("2026-12-25", 2));
    fakeApi.availability.createClosures.mockResolvedValue({
      version: 8,
      results: [result("c", 2, 0)],
    });
    renderSheet(fixtureConfig(), {
      initialRows: christmas,
      autoNext: true,
      savedTitle: "Closed on Christmas Day, Fri, Dec 25",
    });
    await screen.findByText(/closed · 2 bookings/);
    fireEvent.click(screen.getByRole("radio", { name: /Cancel, notify & refund/ }));
    fireEvent.click(primary());
    await screen.findByText(/2 guests notified/);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("opens the drawer on Step 2 when bookings are affected, and saves with the choice", async () => {
    fakeApi.availability.getClosureImpact.mockResolvedValue(impact("2026-12-25", 2));
    fakeApi.availability.createClosures.mockResolvedValue({
      version: 8,
      results: [result("c", 2, 0)],
    });
    const onSaved = vi.fn();
    renderSheet(fixtureConfig(), {
      initialRows: christmas,
      autoNext: true,
      savedTitle: "Closed on Christmas Day, Fri, Dec 25",
      onSaved,
    });

    await screen.findByText(/closed · 2 bookings/);
    await flushPending();
    expect(fakeApi.availability.createClosures).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("radio", { name: /Cancel, notify & refund/ }));
    fireEvent.click(primary());

    await waitFor(() => expect(fakeApi.availability.createClosures).toHaveBeenCalledTimes(1));
    expect(
      await screen.findByText(/Closed on Christmas Day, Fri, Dec 25 · 2 guests notified/)
    ).toBeTruthy();
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("shows the drawer with the failure when the impact lookup fails, and calls onSaved on no save", async () => {
    fakeApi.availability.getClosureImpact.mockRejectedValue(new Error("down"));
    const onSaved = vi.fn();
    renderSheet(fixtureConfig(), { initialRows: christmas, autoNext: true, onSaved });

    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(screen.getByText(/couldn.t check/i)).toBeTruthy();
    await flushPending();
    expect(fakeApi.availability.createClosures).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("keeps the drawer open while a retry of the failed impact lookup loads", async () => {
    fakeApi.availability.getClosureImpact
      .mockRejectedValueOnce(new Error("down"))
      .mockReturnValue(new Promise(() => undefined));
    renderSheet(fixtureConfig(), { initialRows: christmas, autoNext: true });
    expect(await screen.findByText(/couldn.t check/i)).toBeTruthy();

    fireEvent.click(primary());
    await waitFor(() => expect(fakeApi.availability.getClosureImpact).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("keeps the count toast and the drawer when autoNext is off", async () => {
    fakeApi.availability.getClosureImpact.mockResolvedValue(impact("2026-12-25", 0));
    fakeApi.availability.createClosures.mockResolvedValue({
      version: 8,
      results: [result("c", 0, 0)],
    });
    renderSheet(fixtureConfig(), { initialRows: christmas });
    expect(screen.getByRole("dialog")).toBeTruthy();
    await flushPending();
    expect(fakeApi.availability.getClosureImpact).not.toHaveBeenCalled();
    fireEvent.click(primary());
    expect(await screen.findByText("1 special date saved")).toBeTruthy();
  });
});
