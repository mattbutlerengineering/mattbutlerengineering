import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { ApiClientError } from "@mbe/api-client";
import type { ManagedReservation, ManagedReservationVenue } from "@mbe/api-client";
import { ChangeBookingDialog } from "./ChangeBookingDialog.js";

const mockCreateForVenue = vi.fn();
const mockReleaseForVenue = vi.fn();
const mockGetSessionId = vi.fn();
const mockModifyManaged = vi.fn();
const mockGetPublicConfig = vi.fn();
const mockGetClosedDates = vi.fn();
const mockGetAvailability = vi.fn();
const mockUseClient = vi.fn((_options: unknown) => api);

vi.mock("@mbe/sentry/react", () => ({ reportApiError: vi.fn() }));
vi.mock("../../hooks/usePublicApiClient.js", () => ({
  usePublicApiClient: (options: unknown) => mockUseClient(options),
}));

const api = {
  availability: {
    getPublicAvailability: mockGetAvailability,
    getClosedDates: mockGetClosedDates,
  },
  venues: { getPublicConfig: mockGetPublicConfig },
  holds: {
    createForVenue: mockCreateForVenue,
    releaseForVenue: mockReleaseForVenue,
    getSessionId: mockGetSessionId,
  },
  reservations: { modifyManaged: mockModifyManaged },
};

const reservation: ManagedReservation = {
  id: "res_1",
  date: "2099-06-16",
  startTime: "2099-06-16T19:00:00.000Z",
  endTime: "2099-06-16T21:00:00.000Z",
  partySize: 4,
  guestName: "Ada",
  guestEmail: "ada@example.com",
  status: "CONFIRMED",
  notes: null,
};

const venue: ManagedReservationVenue = {
  id: "v1",
  name: "Oak",
  slug: "oak",
  ianaTimezone: "UTC",
  maxPartySizeChange: 2,
};

const slot = { time: "2099-06-17T20:00:00.000Z", available: true };

function problem(status: number, code: string) {
  return new ApiClientError({ type: "about:blank", title: "Err", status, detail: "x", code });
}

function setup(props: Partial<React.ComponentProps<typeof ChangeBookingDialog>> = {}) {
  const onChanged = vi.fn();
  const onClose = vi.fn();
  render(
    <ChangeBookingDialog
      token="tok"
      venue={venue}
      reservation={reservation}
      onChanged={onChanged}
      onClose={onClose}
      {...props}
    />
  );
  return { onChanged, onClose };
}

async function settleMount() {
  await waitFor(() => {
    expect(mockGetPublicConfig).toHaveBeenCalled();
    expect(mockGetClosedDates).toHaveBeenCalled();
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function pickSlot() {
  fireEvent.click(screen.getByRole("button", { name: /find available times/i }));
  const option = await screen.findByText(/8:00/);
  fireEvent.click(option);
}

/** The button is there from the start, but a click does nothing until the table is held. */
function readyConfirmButton() {
  return waitFor(() => {
    const button = screen.getByRole<HTMLButtonElement>("button", { name: /confirm change/i });
    expect(button.disabled).toBe(false);
    return button;
  });
}

describe("ChangeBookingDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Reset any unconsumed mockRejectedValueOnce/mockResolvedValueOnce queues
    // so an interrupted test can never leak a queued error into the next test.
    mockGetAvailability.mockReset().mockResolvedValue({ data: [slot] });
    mockCreateForVenue.mockReset().mockResolvedValue({ hold: { id: "h1" }, sessionId: "s1" });
    mockReleaseForVenue.mockReset().mockResolvedValue(undefined);
    mockGetSessionId.mockReset().mockReturnValue("s1");
    mockModifyManaged.mockReset().mockResolvedValue({ ...reservation, partySize: 4 });
    mockGetPublicConfig.mockReset().mockRejectedValue(new Error("no config"));
    mockGetClosedDates.mockReset().mockResolvedValue([]);
  });

  describe("closure reason from the time listing (#11659)", () => {
    // The closures feed is down, so only the listing knows 2099-06-17 is closed.
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2099-06-01T12:00:00.000Z"));
      mockGetClosedDates.mockRejectedValue(new Error("feed down"));
      mockGetAvailability.mockResolvedValue({ data: [], closure: { message: "Private event" } });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    const day = (iso: string) => document.querySelector(`[data-date="${iso}"]`) as HTMLElement;

    async function listClosedDate() {
      setup();
      fireEvent.click(day("2099-06-17"));
      fireEvent.click(screen.getByRole("button", { name: /find available times/i }));
      await screen.findByText("Private event");
    }

    it("lists times with the booking's own manage link, so that booking is not in the way (#14304)", async () => {
      setup();
      await settleMount();
      expect(
        mockUseClient.mock.calls.every(([options]) =>
          expect.objectContaining({ manageToken: "tok" }).asymmetricMatch(options)
        )
      ).toBe(true);
    });

    it("shows the venue's closure message in the time picker", async () => {
      await listClosedDate();
      expect(screen.queryByText(/no available times/i)).toBeNull();
      expect(mockGetAvailability).toHaveBeenCalledWith("oak", {
        date: "2099-06-17",
        partySize: 4,
      });
    });

    it("words a closure the venue left without a message (#14787)", async () => {
      const closure = { message: "Server English.", isDefault: true };
      mockGetAvailability.mockResolvedValue({ data: [], closure });
      setup();
      fireEvent.click(day("2099-06-17"));
      fireEvent.click(screen.getByRole("button", { name: /find available times/i }));
      expect(await screen.findByText("Closed on this date.")).toBeDefined();
      expect(screen.queryByText("Server English.")).toBeNull();
    });

    it("marks the date closed in the dialog's calendar", async () => {
      await listClosedDate();
      fireEvent.click(screen.getByRole("button", { name: /see other dates/i }));
      await settleMount();

      expect(day("2099-06-17").getAttribute("aria-disabled")).toBe("true");
      expect(day("2099-06-17").getAttribute("aria-label")).toMatch(/Private event/);
    });
  });

  it("holds a past-midnight slot on the service date the guest picked (#13767)", async () => {
    const lateSlot = { time: "2099-06-17T00:30:00.000Z", available: true };
    mockGetAvailability.mockResolvedValue({ data: [lateSlot] });
    setup();

    fireEvent.click(screen.getByRole("button", { name: /find available times/i }));
    fireEvent.click(await screen.findByText(/12:30/));

    await waitFor(() =>
      expect(mockCreateForVenue).toHaveBeenCalledWith("oak", {
        date: "2099-06-16",
        startTime: lateSlot.time,
        partySize: 4,
      })
    );
  });

  it("does not say 'other' times when only an experience it can't offer is left (#15169)", async () => {
    mockGetAvailability.mockResolvedValue({
      data: [],
      offers: [{ ...slot, experience: { id: "exp_1", name: "Golden Hour" } }],
    });
    setup();
    fireEvent.click(screen.getByRole("button", { name: /find available times/i }));
    expect(await screen.findByText("No available times")).toBeDefined();
  });

  it("shows the venue's pause notice from the listing, as the booking widget does", async () => {
    mockGetAvailability.mockResolvedValue({
      data: [],
      bookingPaused: { message: "Online booking is paused tonight" },
    });
    setup();
    fireEvent.click(screen.getByRole("button", { name: /find available times/i }));
    expect(await screen.findByText("Online booking is paused tonight")).toBeDefined();
  });

  it("keeps the change-booking message when the time listing fails", async () => {
    mockGetAvailability.mockRejectedValue(new Error("listing down"));
    setup();
    fireEvent.click(screen.getByRole("button", { name: /find available times/i }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/couldn.t load|could not load/i);
  });

  describe("bookable dates (#11643)", () => {
    // Monday 2099-06-01; the 20-day window ends on 2099-06-21.
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2099-06-01T12:00:00.000Z"));
      mockGetPublicConfig.mockResolvedValue({
        ianaTimezone: "UTC",
        currencyCode: "USD",
        settings: { maxAdvanceBooking: 20 },
        operatingHours: { sunday: { open: "09:00", close: "17:00", closed: true } },
        deposit: { amountCents: null },
      });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    const day = (iso: string) => document.querySelector(`[data-date="${iso}"]`) as HTMLElement;
    const isDisabled = (iso: string) => day(iso).getAttribute("aria-disabled") === "true";
    const closed = (date: string) => ({ date, closure: { message: "Private event" } });

    it("disables a closed date and a date past the booking window", async () => {
      mockGetClosedDates.mockResolvedValue([closed("2099-06-10")]);
      setup();

      await waitFor(() => expect(isDisabled("2099-06-10")).toBe(true));
      await waitFor(() => expect(isDisabled("2099-06-22")).toBe(true));
      expect(isDisabled("2099-06-21")).toBe(false);
      expect(mockGetClosedDates).toHaveBeenCalledWith("oak", expect.anything());
    });

    it("keeps the reservation's current date selectable when closed or past the window", async () => {
      mockGetClosedDates.mockResolvedValue([closed("2099-06-25"), closed("2099-06-26")]);
      setup({ reservation: { ...reservation, date: "2099-06-25" } });

      await waitFor(() => expect(isDisabled("2099-06-26")).toBe(true));
      await waitFor(() => expect(isDisabled("2099-06-24")).toBe(true));
      expect(isDisabled("2099-06-25")).toBe(false);
      fireEvent.click(day("2099-06-17"));
      fireEvent.click(day("2099-06-25"));
      expect(day("2099-06-25").getAttribute("aria-selected")).toBe("true");
    });

    it("lets the guest page back from a current date months past the window, and return", async () => {
      setup({ reservation: { ...reservation, date: "2099-09-15" } });
      await waitFor(() => expect(isDisabled("2099-09-16")).toBe(true));

      for (const _month of ["August", "July", "June"]) {
        fireEvent.click(screen.getByRole("button", { name: /previous month/i }));
      }
      fireEvent.click(day("2099-06-17"));
      expect(day("2099-06-17").getAttribute("aria-selected")).toBe("true");

      for (const _month of ["July", "August", "September"]) {
        fireEvent.click(screen.getByRole("button", { name: /next month/i }));
      }
      expect(isDisabled("2099-09-15")).toBe(false);
    });

    it("falls back to the weekly closed days when the closures feed fails", async () => {
      mockGetClosedDates.mockRejectedValue(new Error("feed down"));
      setup();

      await waitFor(() => expect(isDisabled("2099-06-07")).toBe(true));
      expect(isDisabled("2099-06-08")).toBe(false);
    });
  });

  it("labels the dialog with a semantic heading", async () => {
    setup();
    await settleMount();
    const titleId = screen.getByRole("dialog").getAttribute("aria-labelledby");
    const title = document.getElementById(titleId ?? "");
    expect(title?.tagName).toMatch(/^H[1-6]$/);
  });
  it("opens prefilled with the current date and party size", async () => {
    setup();
    await settleMount();
    expect(screen.getByRole("dialog")).toBeDefined();
    expect(screen.getByRole("gridcell", { selected: true }).getAttribute("data-date")).toBe(
      "2099-06-16"
    );
    expect(screen.getByRole("button", { name: "4", pressed: true })).toBeDefined();
  });

  it("limits party-size options by maxPartySizeChange", async () => {
    setup();
    await settleMount();
    expect(screen.queryByRole("button", { name: "7" })).toBeNull();
    expect(screen.getByRole("button", { name: "6" })).toBeDefined();
  });

  // The server's checkGuestModificationPolicy bounds partyDelta on both sides
  // (Math.abs(changes.partySize - reservation.partySize) > guestMaxPartySizeChange), so a
  // decrease that is too large is refused exactly like an increase that is too large. The
  // dialog must block the low end too, or a guest picks an unreachable size, holds a slot,
  // and only learns it was invalid after confirming (#11643-adjacent gap).
  it("disables party-size options below maxPartySizeChange's floor", async () => {
    setup();
    await settleMount();
    expect(screen.getByRole("button", { name: "1" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "2" })).toHaveProperty("disabled", false);
  });

  // The server treats an unset maxPartySizeChange as "no limit" on the change
  // (slot-rules.ts checkGuestModificationPolicy). The dialog must not invent a
  // cap of its own for a reservation already above the fresh-booking default of 8.
  it("does not block changing a reservation above 8 when the venue sets no party-size-change cap", async () => {
    setup({
      venue: { ...venue, maxPartySizeChange: null },
      reservation: { ...reservation, partySize: 10 },
    });
    await settleMount();
    expect(screen.getByRole("button", { name: /find available times/i })).not.toHaveProperty(
      "disabled",
      true
    );
    expect(screen.queryByText(/contact the venue directly/i)).toBeNull();
  });

  it("holds the slot, then confirm calls modifyManaged and onChanged", async () => {
    const { onChanged } = setup();
    await pickSlot();
    await waitFor(() => expect(mockCreateForVenue).toHaveBeenCalled());
    fireEvent.click(await readyConfirmButton());
    await waitFor(() =>
      expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ id: "res_1" }))
    );
    expect(mockModifyManaged).toHaveBeenCalledWith(
      "tok",
      expect.objectContaining({ partySize: 4, startTime: slot.time }),
      { holdId: "h1", sessionId: "s1" }
    );
  });

  it("hides the time slots while a hold request is in flight, so a second tap can't race it", async () => {
    let resolveHold!: (value: { hold: { id: string } }) => void;
    mockCreateForVenue.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveHold = resolve;
        })
    );
    mockGetAvailability.mockResolvedValue({
      data: [slot, { time: "2099-06-17T21:00:00.000Z", available: true }],
    });
    setup();
    fireEvent.click(screen.getByRole("button", { name: /find available times/i }));
    const first = await screen.findByRole("option", { name: /8:00/ });
    fireEvent.click(first);
    await waitFor(() => expect(mockCreateForVenue).toHaveBeenCalledTimes(1));

    // The first hold is still in flight: no slot — including the one just
    // tapped — may be re-clicked, or a second hold could race the first and
    // leave the reservation confirmed against the wrong time.
    expect(screen.queryByRole("option")).toBeNull();

    resolveHold({ hold: { id: "h1" } });
    await screen.findByRole("button", { name: /confirm change/i });
    expect(mockCreateForVenue).toHaveBeenCalledTimes(1);
  });

  it("keeps the hold while the change is being confirmed, and says when it fails (#14973)", async () => {
    let refuse!: (reason: Error) => void;
    mockModifyManaged.mockImplementation(
      () => new Promise((_resolve, reject) => (refuse = reject))
    );
    const { onClose } = setup();
    await pickSlot();
    fireEvent.click(await readyConfirmButton());
    await waitFor(() => expect(mockModifyManaged).toHaveBeenCalledTimes(1));

    const cancel = screen.getByRole("button", { name: /^cancel$/i });
    expect(cancel).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(cancel);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    fireEvent.click(screen.getByRole("option", { name: /8:00/ }));
    fireEvent.click(screen.getByRole("button", { name: /back/i }));
    await act(async () => {});
    expect(mockReleaseForVenue).not.toHaveBeenCalled();
    expect(mockCreateForVenue).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => refuse(problem(409, "SLOT_UNAVAILABLE")));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    await act(async () => void fireEvent.click(cancel));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("releases the hold when closed", async () => {
    const { onClose } = setup();
    await pickSlot();
    await waitFor(() => expect(mockCreateForVenue).toHaveBeenCalled());
    await screen.findByRole("button", { name: /confirm change/i });
    fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));
    await waitFor(() => expect(mockReleaseForVenue).toHaveBeenCalledWith("oak", "h1"));
    expect(onClose).toHaveBeenCalled();
  });

  it("groups the new times by venue service, as the booking widget does", async () => {
    mockGetAvailability.mockResolvedValue({
      data: [
        {
          time: "2099-06-16T19:00:00.000Z",
          available: true,
          service: { id: "s2", name: "Dinner" },
        },
        { time: "2099-06-16T12:00:00.000Z", available: true, service: { id: "s1", name: "Lunch" } },
      ],
    });
    setup();
    fireEvent.click(screen.getByRole("button", { name: /find available times/i }));
    await screen.findByRole("listbox", { name: "Available Lunch times" });
    expect(screen.getByRole("listbox", { name: "Available Dinner times" })).toBeDefined();
    const headings = screen.getAllByRole("heading").map((h) => h.textContent);
    expect(headings).toEqual(expect.arrayContaining(["Lunch", "Dinner"]));
    expect(headings.indexOf("Lunch")).toBeLessThan(headings.indexOf("Dinner"));
  });

  it.each([
    ["SLOT_UNAVAILABLE", /original booking is unchanged/i],
    ["HOLD_EXPIRED", /hold expired/i],
    ["PARTY_SIZE_DEPOSIT_HELD", /deposit/i],
    ["DEPOSIT_WOULD_EXPIRE", /deposit.*(contact|cancel)/i],
    ["MODIFICATION_CUTOFF", /too close/i],
    ["PARTY_SIZE_CHANGE_TOO_LARGE", /too large/i],
  ])("shows a distinct message for %s", async (code, pattern) => {
    mockModifyManaged.mockRejectedValueOnce(problem(409, code));
    setup();
    await pickSlot();
    fireEvent.click(await readyConfirmButton());
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(pattern);
  });

  it.each([
    "PARTY_SIZE_DEPOSIT_HELD",
    "DEPOSIT_WOULD_EXPIRE",
    "PARTY_SIZE_CHANGE_TOO_LARGE",
    "MODIFICATION_CUTOFF",
  ])("offers a tel: link to the venue for %s when the venue has a phone", async (code) => {
    mockModifyManaged.mockRejectedValueOnce(problem(409, code));
    setup({ venue: { ...venue, phone: "+1 555 0100" } });
    await pickSlot();
    fireEvent.click(await readyConfirmButton());
    const alert = await screen.findByRole("alert");
    const link = within(alert).getByRole("link", { name: /\+1 555 0100/ });
    expect(link.getAttribute("href")).toBe("tel:+1 555 0100");
  });

  it("shows no contact link when the venue has no phone", async () => {
    mockModifyManaged.mockRejectedValueOnce(problem(409, "PARTY_SIZE_DEPOSIT_HELD"));
    setup();
    await pickSlot();
    fireEvent.click(await readyConfirmButton());
    const alert = await screen.findByRole("alert");
    expect(within(alert).queryByRole("link")).toBeNull();
  });

  it("shows no contact link for errors that do not ask the guest to call", async () => {
    mockModifyManaged.mockRejectedValueOnce(problem(409, "SLOT_UNAVAILABLE"));
    setup({ venue: { ...venue, phone: "+1 555 0100" } });
    await pickSlot();
    fireEvent.click(await readyConfirmButton());
    const alert = await screen.findByRole("alert");
    expect(within(alert).queryByRole("link")).toBeNull();
  });

  it("titles the error alert so a screen reader hears a short summary before the detail", async () => {
    mockModifyManaged.mockRejectedValueOnce(problem(409, "SLOT_UNAVAILABLE"));
    setup();
    await pickSlot();
    fireEvent.click(await readyConfirmButton());
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("Couldn't change your booking")).toBeDefined();
  });
});
