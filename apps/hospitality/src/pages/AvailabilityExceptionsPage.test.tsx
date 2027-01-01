import type { ReactNode } from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { RialtoProvider, ToastProvider } from "@mattbutlerengineering/rialto";
import type { AvailabilityConfigV2State, ClosureImpact } from "@mbe/types";

const useConfigV2 = vi.fn();
const previewImpact = vi.fn();
const createClosure = vi.fn();
const reopenClosure = vi.fn();
const retryRefunds = vi.fn();
const saving = vi.hoisted(() => ({ now: false, previewing: false, reopening: false }));

vi.mock("../hooks/useAvailabilityV2.js", () => ({
  useAvailabilityConfigV2: () => useConfigV2(),
  usePreviewClosureImpactV2: () => ({
    mutateAsync: previewImpact,
    isPending: saving.previewing,
  }),
  useCreateClosureV2: () => ({ mutateAsync: createClosure, isPending: saving.now }),
  useReopenClosureV2: () => ({ mutateAsync: reopenClosure, isPending: saving.reopening }),
}));

const useClosureSummariesMock = vi.fn();

vi.mock("../hooks/useClosures.js", () => ({
  useClosureSummaries: () => useClosureSummariesMock(),
  useRetryClosureRefunds: () => ({ mutateAsync: retryRefunds, isPending: false }),
  useClosureCallList: () => ({ data: [], isLoading: false, error: null, refetch: vi.fn() }),
  useClosureNoticePreview: () => ({ data: null, isLoading: false, error: null }),
}));

const useAvailabilityScopeMock = vi.fn(() => ({
  venueId: "venue-1",
  timezone: "America/New_York",
  today: "2027-07-01",
  isManager: true,
  rolePending: false,
  load: "ready",
  state: null as Record<string, unknown> | null,
  serviceDate: "2027-07-01",
  loadError: null,
  refreshError: null,
  refresh: vi.fn(),
  offerUndo: vi.fn(),
  openClose: vi.fn(),
  openPause: vi.fn(),
}));

vi.mock("../hooks/useAvailabilityScope.js", () => ({
  useAvailabilityScope: () => useAvailabilityScopeMock(),
}));

const upcomingHolidaysMock = vi.fn(
  (_props: {
    onClose: (
      rows: Array<{ date: string; name: string }>,
      title: string,
      request: { afterSaved?: () => Promise<void>; onSettled: () => void }
    ) => void;
    onSpecialHours: (
      row: { date: string; name: string },
      request: { afterSaved?: () => Promise<void>; onSettled: () => void }
    ) => void;
    onReopen: (ruleId: string, then: () => void) => void;
  }) => null as ReactNode
);

vi.mock("../components/availability/UpcomingHolidays.js", () => ({
  UpcomingHolidays: (props: Parameters<typeof upcomingHolidaysMock>[0]) =>
    upcomingHolidaysMock(props),
}));

vi.mock("../hooks/useVenueFormat.js", () => ({
  useVenueFormat: () => ({
    locale: "en-US",
    formatCalendarDate: (d: string, options: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(new Date(d)),
    formatInstant: (d: string) => d,
    formatTime: (d: string) => d,
    formatLocalTime: (d: string) => d,
    formatMoney: (c: number) => `$${(c / 100).toFixed(2)}`,
  }),
}));

vi.mock("../hooks/useFocusAfter.js", () => ({
  useFocusAfter: () => ({ focusAfter: vi.fn() }),
}));

import { AvailabilityExceptionsPage } from "./AvailabilityExceptionsPage.js";

async function chooseTime(label: string, time: string) {
  fireEvent.click(screen.getByLabelText(label));
  fireEvent.click(await screen.findByRole("option", { name: time }));
  await waitFor(() => expect(screen.queryByRole("option", { name: time })).toBeNull());
}

const BASE_V2: AvailabilityConfigV2State = {
  version: 5,
  source: "rows",
  config: {
    venueServices: [{ id: "svc-dinner", name: "Dinner", position: 0 }],
    weeklySchedules: [
      { id: "ws-default", name: "Regular", isDefault: true },
      { id: "ws-summer", name: "Summer", isDefault: false },
    ],
    weeklyScheduleServices: [],
    dateExceptions: [
      {
        id: "ex-jul4",
        kind: "closed",
        startsOn: "2027-07-04",
        endsOn: "2027-07-06",
        source: "manual",
        guestMessage: "Holiday break",
      },
    ],
    availabilityBlocks: [],
    availabilityBlockTables: [],
  },
};

function renderPage(address = "/availability/exceptions") {
  return render(
    <RialtoProvider>
      <ToastProvider>
        <MemoryRouter initialEntries={[address]}>
          <AvailabilityExceptionsPage />
        </MemoryRouter>
      </ToastProvider>
    </RialtoProvider>
  );
}

describe("AvailabilityExceptionsPage", () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    saving.now = false;
    saving.previewing = false;
    saving.reopening = false;
    useConfigV2.mockReturnValue({ data: BASE_V2, isLoading: false, error: null, refetch: vi.fn() });
    useClosureSummariesMock.mockReturnValue({ data: [], isLoading: false, error: null });
    useAvailabilityScopeMock.mockReturnValue({
      venueId: "venue-1",
      timezone: "America/New_York",
      today: "2027-07-01",
      isManager: true,
      rolePending: false,
      load: "ready",
      state: null,
      serviceDate: "2027-07-01",
      loadError: null,
      refreshError: null,
      refresh: vi.fn(),
      offerUndo: vi.fn(),
      openClose: vi.fn(),
      openPause: vi.fn(),
    });
    upcomingHolidaysMock.mockReset().mockReturnValue(null);
    previewImpact.mockReset().mockResolvedValue({
      reservations: 0,
      covers: 0,
      depositsHeld: 0,
      groups: [],
    } satisfies ClosureImpact);
    createClosure.mockReset().mockResolvedValue({ ruleId: "ex-new", outcomes: [] });
    reopenClosure.mockReset().mockResolvedValue({ ruleId: "ex-jul4", cancelled: 0 });
    retryRefunds.mockReset().mockResolvedValue({ enqueued: 0 });
  });

  // A save first asks which bookings it affects, then saves.
  it.each(["previewing", "now"] as const)("stays open while its save runs (%s)", (step) => {
    saving[step] = true;
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Add date exception" }));
    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(cancel).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(cancel);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("lists date exceptions and opens single-date reopen for bounded closed ranges", async () => {
    renderPage();
    expect(screen.getByText("Sun, Jul 4, 2027 to Tue, Jul 6, 2027")).toBeInTheDocument();
    expect(screen.getByText("Holiday break")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reopen one date" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() =>
      expect(reopenClosure).toHaveBeenCalledWith(
        expect.objectContaining({ ruleId: "ex-jul4", date: "2027-07-04" })
      )
    );
  });

  it("lists what is still to come first, and what is over under Past, newest first (#15103)", () => {
    const closed = (id: string, startsOn: string, endsOn: string) => ({
      ...BASE_V2.config.dateExceptions[0]!,
      id,
      startsOn,
      endsOn,
      guestMessage: id,
    });
    useAvailabilityScopeMock.mockReturnValue({
      ...useAvailabilityScopeMock(),
      // Half past midnight: the night of June 30 is still running.
      today: "2027-07-01",
      serviceDate: "2027-06-30",
    });
    useConfigV2.mockReturnValue({
      data: {
        ...BASE_V2,
        config: {
          ...BASE_V2.config,
          dateExceptions: [
            closed("new year", "2027-01-01", "2027-01-01"),
            closed("tonight", "2027-06-30", "2027-06-30"),
            closed("easter", "2027-03-28", "2027-03-29"),
            closed("labor day", "2027-09-06", "2027-09-06"),
          ],
        },
      },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();

    const messages = screen.getAllByText(/^(new year|tonight|easter|labor day)$/);
    expect(messages.map((el) => el.textContent)).toEqual([
      "tonight",
      "labor day",
      "easter",
      "new year",
    ]);
    const past = screen.getByRole("list", { name: "Past" });
    expect(within(past).getAllByRole("listitem")).toHaveLength(2);
  });

  it("shows ADR-044 conflict recovery with Replace existing on exception_conflict", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Add date exception" }));
    fireEvent.change(screen.getByLabelText("Starts on"), { target: { value: "2027-07-04" } });
    fireEvent.change(screen.getByLabelText("Ends on"), { target: { value: "2027-07-06" } });
    fireEvent.click(screen.getByRole("button", { name: "Save exception" }));

    expect(await screen.findByText("Date exception conflict")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Replace existing" }));
    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(1));
    expect(createClosure.mock.calls[0]?.[0]?.body.alongside.removeExceptions).toEqual(["ex-jul4"]);
  });

  describe('opened from "Apply this seating" (#14943)', () => {
    const ADDRESS = "/availability/exceptions?seatingDate=2027-07-09&seatingTime=21:30";
    // 2027-07-09 is a Friday.
    const friday = {
      id: "wss-fri",
      weeklyScheduleId: "ws-default",
      venueServiceId: "svc-dinner",
      weekday: 5,
      opensAt: 1020,
      lastSeatingAt: 1260,
      closesAt: 1320,
      seating: { version: 1 as const, interval: 60 },
      bookingTypes: ["online" as const],
    };
    const withFriday = (dateExceptions: unknown[] = []) =>
      useConfigV2.mockReturnValue({
        data: {
          ...BASE_V2,
          config: { ...BASE_V2.config, weeklyScheduleServices: [friday], dateExceptions },
        },
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });

    it("fills special hours in with the seating, ready to save", async () => {
      withFriday();
      renderPage(ADDRESS);

      expect(await screen.findByLabelText("Starts on")).toHaveValue("2027-07-09");
      expect(screen.getByLabelText("Ends on")).toHaveValue("2027-07-09");
      expect(screen.getByText("Adds a seating at 21:30.")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Save exception" }));

      await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(1));
      expect(createClosure.mock.calls[0]?.[0]?.body.target.exception).toMatchObject({
        kind: "different_hours",
        startsOn: "2027-07-09",
        endsOn: "2027-07-09",
        services: {
          services: [
            {
              venueServiceId: "svc-dinner",
              opensAt: 1020,
              lastSeatingAt: 1290,
              closesAt: 1350,
              seating: { version: 1, fixed: [1020, 1080, 1140, 1200, 1260, 1290] },
            },
          ],
        },
      });
    });

    it("adds it to the special hours that night already has", async () => {
      withFriday([
        {
          id: "ex-fri",
          kind: "different_hours",
          startsOn: "2027-07-09",
          endsOn: "2027-07-09",
          source: "manual",
          guestMessage: "Late jazz",
          services: {
            version: 1,
            services: [
              {
                venueServiceId: "svc-dinner",
                opensAt: 1080,
                lastSeatingAt: 1200,
                closesAt: 1290,
                seating: { version: 1, fixed: [1080, 1200] },
                bookingTypes: ["online"],
              },
            ],
          },
        },
      ]);
      renderPage(ADDRESS);

      expect(await screen.findByDisplayValue("Late jazz")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Save exception" }));

      await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(1));
      const body = createClosure.mock.calls[0]?.[0]?.body;
      expect(body.target.exception.services.services[0].seating.fixed).toEqual([1080, 1200, 1290]);
      expect(body.alongside.removeExceptions).toEqual(["ex-fri"]);
    });

    it("opens once: closing the form does not bring it back", async () => {
      withFriday();
      renderPage(ADDRESS);

      await screen.findByLabelText("Starts on");
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByLabelText("Starts on")).toBeNull());
    });

    it("opens nothing for a Host", () => {
      withFriday();
      useAvailabilityScopeMock.mockReturnValue({
        ...useAvailabilityScopeMock(),
        isManager: false,
      });
      renderPage(ADDRESS);

      expect(screen.queryByLabelText("Starts on")).toBeNull();
    });
  });

  it("moves the end along when the start passes it (#14502)", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Add date exception" }));
    const starts = screen.getByLabelText("Starts on");
    const ends = screen.getByLabelText("Ends on");
    fireEvent.change(starts, { target: { value: "2027-08-02" } });
    expect(ends).toHaveValue("2027-08-02");
    fireEvent.change(ends, { target: { value: "2027-08-05" } });
    fireEvent.change(starts, { target: { value: "2027-08-03" } });
    expect(ends).toHaveValue("2027-08-05");
    fireEvent.change(starts, { target: { value: "" } });
    expect(ends).toHaveValue("2027-08-05");
  });

  it("opens CloseStepTwo when affected future reservations are returned", async () => {
    previewImpact.mockResolvedValue({
      reservations: 1,
      covers: 2,
      depositsHeld: 0,
      groups: [
        {
          groupKey: "2027-07-10:closed",
          date: "2027-07-10",
          kind: "closed",
          covers: 2,
          depositsHeld: 0,
          reservations: [
            {
              id: "res-1",
              startTime: "2027-07-10T23:00:00Z",
              endTime: "2027-07-11T00:30:00Z",
              partySize: 2,
              guestName: "Ada",
              deposit: null,
              runsIntoClosure: false,
            },
          ],
        },
      ],
    } satisfies ClosureImpact);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Add date exception" }));
    fireEvent.change(screen.getByLabelText("Starts on"), { target: { value: "2027-07-10" } });
    fireEvent.change(screen.getByLabelText("Ends on"), { target: { value: "2027-07-10" } });
    fireEvent.click(screen.getByRole("button", { name: "Save exception" }));

    expect(await screen.findByText(/Ada/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();

    fireEvent.click(screen.getByRole("radio", { name: /Keep, don't tell guests/i }));
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(1));
    expect(createClosure.mock.calls[0]?.[0]?.body.decisions).toEqual([
      {
        groupKey: "2027-07-10:closed",
        action: "keep_silent",
        acknowledged: true,
        reservationIds: ["res-1"],
      },
    ]);
  });

  it("opens Step 2 with GivenBackChoice when groups is empty but givenBack is present", async () => {
    previewImpact.mockResolvedValue({
      reservations: 0,
      covers: 0,
      depositsHeld: 0,
      groups: [],
      givenBack: { guests: 3 },
    } satisfies ClosureImpact);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Ends on"), { target: { value: "2027-07-05" } });
    fireEvent.click(screen.getByRole("button", { name: "Save exception" }));

    expect(await screen.findByRole("checkbox", { name: /3/ })).toBeInTheDocument();
  });

  it("saves an edit as a new exception that replaces the one it was opened from (#14259)", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Ends on"), { target: { value: "2027-07-05" } });
    fireEvent.click(screen.getByRole("button", { name: "Save exception" }));

    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(1));
    const replacing = {
      upsertExceptions: [],
      removeExceptions: ["ex-jul4"],
      upsertBlocks: [],
      removeBlocks: [],
      replaces: { kind: "exception", exception: BASE_V2.config.dateExceptions[0] },
    };
    expect(previewImpact.mock.calls[0]?.[0]?.alongside).toEqual(replacing);
    const { body } = createClosure.mock.calls[0]![0];
    expect(body.alongside).toEqual(replacing);
    expect(body.target.exception).toMatchObject({ endsOn: "2027-07-05" });
    // The server refuses an id it already holds.
    expect(body.target.exception.id).not.toBe("ex-jul4");
  });

  it("applies to every date when a change made for tonight is extended (#14834)", async () => {
    const tonight = {
      id: "ex-tonight",
      kind: "different_hours" as const,
      startsOn: "2027-07-01",
      endsOn: "2027-07-01",
      services: {
        version: 1 as const,
        services: [
          {
            venueServiceId: "svc-dinner",
            opensAt: 1020,
            lastSeatingAt: 1200,
            closesAt: 1290,
            seating: { version: 1 as const, interval: 30 },
            bookingTypes: ["online" as const],
          },
        ],
      },
      source: "tonight" as const,
      expiresAt: "2027-07-02T03:00:00.000Z",
    };
    useConfigV2.mockReturnValue({
      data: { ...BASE_V2, config: { ...BASE_V2.config, dateExceptions: [tonight] } },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Ends on"), { target: { value: "2027-07-03" } });
    fireEvent.click(screen.getByRole("button", { name: "Save exception" }));

    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(1));
    const { exception } = createClosure.mock.calls[0]![0].body.target;
    expect(exception).toMatchObject({ endsOn: "2027-07-03", source: "manual" });
    expect(exception.expiresAt).toBeUndefined();
  });

  it("does not offer to replace another exception while editing one (#14259)", async () => {
    // Replacing it here would reopen its dates without asking about the guests it cancelled.
    const second = {
      ...BASE_V2.config.dateExceptions[0]!,
      id: "ex-aug",
      startsOn: "2027-08-01",
      endsOn: "2027-08-03",
      guestMessage: "August",
    };
    useConfigV2.mockReturnValue({
      data: {
        ...BASE_V2,
        config: { ...BASE_V2.config, dateExceptions: [...BASE_V2.config.dateExceptions, second] },
      },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    fireEvent.click(screen.getAllByRole("button", { name: "Edit" })[0]!);
    fireEvent.change(screen.getByLabelText("Ends on"), { target: { value: "2027-08-02" } });
    fireEvent.click(screen.getByRole("button", { name: "Save exception" }));

    expect(await screen.findByRole("button", { name: "Adjust dates" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Replace existing" })).toBeNull();
    expect(screen.queryByRole("button", { name: /trim/i })).toBeNull();
  });

  it("keeps the booking release time and holiday of an edited exception (#14259)", async () => {
    const kept = { bookingOpensAt: "2027-06-01T14:00:00.000Z", holidayKey: "us:july-4" };
    useConfigV2.mockReturnValue({
      data: {
        ...BASE_V2,
        config: {
          ...BASE_V2.config,
          dateExceptions: [
            {
              id: "ex-summer",
              kind: "use_schedule",
              startsOn: "2027-07-10",
              endsOn: "2027-07-12",
              scheduleId: "ws-summer",
              source: "manual",
              ...kept,
            },
          ],
        },
      },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Save exception" }));
    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(1));
    expect(createClosure.mock.calls[0]![0].body.target.exception).toMatchObject(kept);
  });

  it("offers to tell cancelled guests on Reopen, on by default (#14260)", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Reopen" }));
    expect(screen.getByRole("checkbox")).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() =>
      expect(reopenClosure).toHaveBeenCalledWith(
        expect.objectContaining({ tellCancelledGuests: true })
      )
    );
  });

  describe("special hours (#14262)", () => {
    // 2027-07-12 is a Monday, 2027-07-13 a Tuesday the venue is normally closed.
    beforeEach(() => {
      useConfigV2.mockReturnValue({
        data: {
          ...BASE_V2,
          config: {
            ...BASE_V2.config,
            weeklyScheduleServices: [
              {
                id: "wss-ws-default-1",
                weeklyScheduleId: "ws-default",
                venueServiceId: "svc-dinner",
                weekday: 1,
                opensAt: 1020,
                lastSeatingAt: 1260,
                closesAt: 1380,
                seating: { version: 1, interval: 15 },
                bookingTypes: ["online", "phone"],
              },
            ],
          },
        },
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
    });

    const openDraft = async (date: string) => {
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Add date exception" }));
      fireEvent.change(screen.getByLabelText("Starts on"), { target: { value: date } });
      fireEvent.change(screen.getByLabelText("Ends on"), { target: { value: date } });
      fireEvent.click(screen.getByRole("combobox", { name: "Exception type" }));
      fireEvent.click(await screen.findByRole("option", { name: "Different hours" }));
    };
    const save = () => fireEvent.click(screen.getByRole("button", { name: "Save exception" }));
    const savedException = async () => {
      await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(1));
      return createClosure.mock.calls[0]![0].body.target.exception;
    };

    it("starts from that day's regular hours and saves the edited ones", async () => {
      await openDraft("2027-07-12");
      expect(screen.getByLabelText("Opens")).toHaveValue("5:00 PM");
      await chooseTime("Closes", "1:00 AM");
      save();
      expect((await savedException()).services).toEqual({
        version: 1,
        services: [
          {
            venueServiceId: "svc-dinner",
            opensAt: 1020,
            lastSeatingAt: 1260,
            closesAt: 1500,
            seating: { version: 1, interval: 15 },
            bookingTypes: ["online", "phone"],
          },
        ],
      });
    });

    it("offers hours on a day the venue is normally closed", async () => {
      await openDraft("2027-07-13");
      expect(screen.getByLabelText("Opens")).toHaveValue("5:00 PM");
      save();
      expect((await savedException()).services.services).toHaveLength(1);
    });

    it("keeps following the regular hours when only the pacing cap is set", async () => {
      await openDraft("2027-07-12");
      fireEvent.change(screen.getByLabelText(/pacing/i), { target: { value: "12" } });
      save();
      expect(await savedException()).toMatchObject({ pacingCap: 12, services: null });
    });

    it("saves the shown hours with a pacing cap on a day that has none to follow", async () => {
      await openDraft("2027-07-13");
      fireEvent.change(screen.getByLabelText(/pacing/i), { target: { value: "12" } });
      save();
      const exception = await savedException();
      expect(exception.pacingCap).toBe(12);
      expect(exception.services.services).toHaveLength(1);
    });

    it("says why it can't save when there is no service to open", async () => {
      await openDraft("2027-07-12");
      fireEvent.change(screen.getByLabelText("Starts on"), { target: { value: "" } });
      expect(screen.getByRole("button", { name: "Save exception" })).toBeDisabled();
      expect(screen.getByText(/no services to give hours to/i)).toBeInTheDocument();
    });

    it("does not open a closed day when only the note of its exception is edited", async () => {
      const state = useConfigV2.getMockImplementation()!();
      const capOnly = {
        id: "ex-cap",
        kind: "different_hours",
        startsOn: "2027-07-13",
        endsOn: "2027-07-13",
        services: null,
        pacingCap: 20,
        source: "manual",
      };
      useConfigV2.mockReturnValue({
        ...state,
        data: { ...state.data, config: { ...state.data.config, dateExceptions: [capOnly] } },
      });
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Edit" }));
      expect(screen.queryByLabelText("Opens")).toBeNull();
      expect(screen.getByText(/no service runs on this date/i)).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText(/staff note/i), { target: { value: "Call first" } });
      save();
      expect(await savedException()).toMatchObject({ services: null, staffNote: "Call first" });
    });

    it("opens a normally closed day for one service only", async () => {
      const state = useConfigV2.getMockImplementation()!();
      const dinner = state.data.config.weeklyScheduleServices[0];
      useConfigV2.mockReturnValue({
        ...state,
        data: {
          ...state.data,
          config: {
            ...state.data.config,
            venueServices: [
              { id: "svc-dinner", name: "Dinner", position: 0 },
              { id: "svc-brunch", name: "Brunch", position: 1 },
            ],
            weeklyScheduleServices: [
              dinner,
              {
                ...dinner,
                id: "wss-brunch",
                venueServiceId: "svc-brunch",
                weekday: 0,
                opensAt: 600,
                lastSeatingAt: 840,
                closesAt: 900,
              },
            ],
          },
        },
      });
      await openDraft("2027-07-13");
      fireEvent.click(screen.getByRole("button", { name: "Remove Brunch" }));
      expect(screen.queryByRole("button", { name: /^Remove / })).toBeNull();
      expect(screen.getByRole("group", { name: "Service overrides" })).toHaveFocus();
      save();
      const { services } = (await savedException()).services;
      expect(services.map((s: { venueServiceId: string }) => s.venueServiceId)).toEqual([
        "svc-dinner",
      ]);
    });

    it("does not save a last seating after closing", async () => {
      await openDraft("2027-07-12");
      await chooseTime("Last seating", "11:30 PM");
      expect(screen.getByText("Last seating must be before closing.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Save exception" })).toBeDisabled();
    });
  });

  it("keeps the open form when a refresh fails (#14947)", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Add date exception" }));
    fireEvent.change(screen.getByLabelText(/staff note/i), { target: { value: "Call first" } });
    useConfigV2.mockReturnValue({
      data: BASE_V2,
      isLoading: false,
      error: { category: "badRequest", problemDetails: { detail: "Backend unavailable." } },
      refetch: vi.fn(),
    });
    // Any render picks the failed read up.
    fireEvent.change(screen.getByLabelText(/guest message/i), { target: { value: "Back soon" } });

    expect(screen.getByLabelText(/staff note/i)).toHaveValue("Call first");
    expect(screen.getByText("Couldn't refresh")).toBeInTheDocument();
  });

  it("renders ErrorRetryBanner on load error and calls refetch when retrying", () => {
    const refetch = vi.fn();
    useConfigV2.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: { category: "badRequest", problemDetails: { detail: "Cannot reach service." } },
      refetch,
    });
    renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Could not load availability configuration."
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Cannot reach service.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("keeps date input mounted and disables Confirm when clearing single-date reopen", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Reopen one date" }));
    const dateInput = screen.getByLabelText("Date to reopen");
    fireEvent.change(dateInput, { target: { value: "" } });
    expect(screen.getByLabelText("Date to reopen")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(reopenClosure).not.toHaveBeenCalled();
  });

  it("keeps the reopen dialog open, and sends nothing twice, while it runs", () => {
    saving.reopening = true;
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Reopen one date" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.getByLabelText("Date to reopen")).toBeInTheDocument();
    expect(reopenClosure).not.toHaveBeenCalled();
  });

  it("shows reopen errors inside the open reopen Dialog", async () => {
    reopenClosure.mockRejectedValue({
      category: "badRequest",
      problemDetails: { detail: "Could not reopen this date." },
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Reopen one date" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    const dialog = screen.getByRole("dialog");
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("Could not reopen this date.");
    expect(alert).toHaveTextContent("Couldn't save");
  });

  it("says to close and open Reopen again when a colleague changed the date (#15123)", async () => {
    reopenClosure.mockRejectedValue({ problemDetails: { code: "version-conflict" } });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Reopen one date" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    expect(await within(screen.getByRole("dialog")).findByRole("alert")).toHaveTextContent(
      /close this and open it again/
    );
  });

  it("writes a clash the server finds in words (#14451)", async () => {
    createClosure.mockRejectedValue({
      problemDetails: {
        status: 422,
        code: "invalid-config",
        issues: [
          {
            code: "exception_conflict",
            message: "Overlaps another date exception starting 2027-07-04.",
            exceptionIds: ["ex-jul4", "ex-new"],
          },
        ],
      },
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Add date exception" }));
    fireEvent.change(screen.getByLabelText("Starts on"), { target: { value: "2027-08-01" } });
    fireEvent.change(screen.getByLabelText("Ends on"), { target: { value: "2027-08-02" } });
    fireEvent.click(screen.getByRole("button", { name: "Save exception" }));

    expect(
      await screen.findByText("Overlaps Sun, Jul 4, 2027 to Tue, Jul 6, 2027.")
    ).toBeInTheDocument();
  });

  it("shows conflictRefresh and a Reload button on server-side 422 exception_conflict with unknown id", async () => {
    const refetch = vi.fn();
    useConfigV2.mockReturnValue({ data: BASE_V2, isLoading: false, error: null, refetch });
    createClosure.mockRejectedValue({
      problemDetails: {
        status: 422,
        code: "invalid-config",
        issues: [
          {
            code: "exception_conflict",
            message: "Overlaps a newer exception.",
            exceptionIds: ["ex-new", "ex-remote-unknown"],
          },
        ],
      },
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Add date exception" }));
    fireEvent.change(screen.getByLabelText("Starts on"), { target: { value: "2027-08-01" } });
    fireEvent.change(screen.getByLabelText("Ends on"), { target: { value: "2027-08-02" } });
    fireEvent.click(screen.getByRole("button", { name: "Save exception" }));

    expect(
      await screen.findByText(
        "Another change conflicts with these dates. Refresh to review and resolve it."
      )
    ).toBeInTheDocument();
    expect(screen.getByText("Date exception conflict")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("uses a non-conflict title for non-422 drawer errors", async () => {
    createClosure.mockRejectedValue({
      category: "badRequest",
      problemDetails: { detail: "Unexpected server error." },
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Add date exception" }));
    fireEvent.change(screen.getByLabelText("Starts on"), { target: { value: "2027-08-01" } });
    fireEvent.change(screen.getByLabelText("Ends on"), { target: { value: "2027-08-02" } });
    fireEvent.click(screen.getByRole("button", { name: "Save exception" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't save");
    expect(alert).toHaveTextContent("Unexpected server error.");
    expect(alert).not.toHaveTextContent("Date exception conflict");
  });

  it("catches retryRefunds rejections and surfaces an error alert", async () => {
    useClosureSummariesMock.mockReturnValue({
      data: [{ ruleId: "ex-jul4", unreachable: 0, refundPending: 1, refundFailed: 0 }],
      isLoading: false,
      error: null,
    });
    retryRefunds.mockRejectedValue({
      category: "badRequest",
      problemDetails: { detail: "Refund queue unavailable." },
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Retry refunds" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't save");
    expect(alert).toHaveTextContent("Refund queue unavailable.");
  });

  it("defers holiday onReopen callback until reopen confirmation succeeds", async () => {
    useAvailabilityScopeMock.mockReturnValue({
      ...useAvailabilityScopeMock(),
      state: { version: 1, source: "rows", config: {} },
    });
    let capturedReopen: ((ruleId: string, then: () => void) => void) | undefined;
    upcomingHolidaysMock.mockImplementation((props) => {
      capturedReopen = props.onReopen;
      return <button onClick={() => capturedReopen?.("ex-jul4", thenFn)}>Trigger reopen</button>;
    });
    const thenFn = vi.fn();
    reopenClosure.mockResolvedValue({ ruleId: "ex-jul4", cancelled: 0 });
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Trigger reopen" }));
    expect(thenFn).not.toHaveBeenCalled();

    // Cancelling the dialog must not invoke `then`.
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(thenFn).not.toHaveBeenCalled();

    // Confirming after reopening invokes `then` once saved.
    fireEvent.click(screen.getByRole("button", { name: "Trigger reopen" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(reopenClosure).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(thenFn).toHaveBeenCalledTimes(1));
  });

  it("runs holiday afterSaved and onSettled only after save, and only onSettled on cancel", async () => {
    useAvailabilityScopeMock.mockReturnValue({
      ...useAvailabilityScopeMock(),
      state: { version: 1, source: "rows", config: {} },
    });
    const afterSaved = vi.fn().mockResolvedValue(undefined);
    const onSettled = vi.fn();
    upcomingHolidaysMock.mockImplementation((props) => (
      <button
        onClick={() =>
          props.onClose([{ date: "2027-08-01", name: "Holiday" }], "Close", {
            afterSaved,
            onSettled,
          })
        }
      >
        Trigger close
      </button>
    ));
    createClosure.mockResolvedValue({ ruleId: "ex-new", outcomes: [] });
    renderPage();

    // Cancel path: settles without running afterSaved.
    fireEvent.click(screen.getByRole("button", { name: "Trigger close" }));
    expect(onSettled).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(afterSaved).not.toHaveBeenCalled();

    // Save path: runs afterSaved then onSettled.
    onSettled.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Trigger close" }));
    fireEvent.click(screen.getByRole("button", { name: "Save exception" }));
    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(afterSaved).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
  });

  it("closes every holiday it was asked to, one save at a time", async () => {
    useAvailabilityScopeMock.mockReturnValue({
      ...useAvailabilityScopeMock(),
      state: { version: 1, source: "rows", config: {} },
    });
    const onSettled = vi.fn();
    upcomingHolidaysMock.mockImplementation((props) => (
      <button
        onClick={() =>
          props.onClose(
            [
              { date: "2027-08-01", name: "One" },
              { date: "2027-09-06", name: "Two" },
            ],
            "Close 2 dates",
            { onSettled }
          )
        }
      >
        Trigger close
      </button>
    ));
    createClosure.mockResolvedValue({ ruleId: "ex-new", outcomes: [] });
    renderPage();
    const closedOn = (call: number) =>
      createClosure.mock.calls[call]![0].body.target.exception.startsOn;

    fireEvent.click(screen.getByRole("button", { name: "Trigger close" }));
    fireEvent.click(screen.getByRole("button", { name: "Save exception" }));
    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(1));
    expect(closedOn(0)).toBe("2027-08-01");

    await waitFor(() => expect(screen.getByLabelText("Starts on")).toHaveValue("2027-09-06"));
    expect(onSettled).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save exception" }));
    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(2));
    expect(closedOn(1)).toBe("2027-09-06");
    await waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
  });

  it("opens the next holiday with nothing to lose, so Escape closes it at once (ADR-100)", async () => {
    useAvailabilityScopeMock.mockReturnValue({
      ...useAvailabilityScopeMock(),
      state: { version: 1, source: "rows", config: {} },
    });
    const onSettled = vi.fn();
    const rows = ["2027-08-01", "2027-09-06"].map((date) => ({ date, name: date }));
    upcomingHolidaysMock.mockImplementation((props) => (
      <button onClick={() => props.onClose(rows, "Close 2 dates", { onSettled })}>
        Trigger close
      </button>
    ));
    createClosure.mockResolvedValue({ ruleId: "ex-new", outcomes: [] });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Trigger close" }));
    fireEvent.click(screen.getByRole("button", { name: "Save exception" }));
    await waitFor(() => expect(screen.getByLabelText("Starts on")).toHaveValue("2027-09-06"));

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
  });

  it("stops at the date being saved when the rest are cancelled, on its own version", async () => {
    useAvailabilityScopeMock.mockReturnValue({
      ...useAvailabilityScopeMock(),
      state: { version: 1, source: "rows", config: {} },
    });
    const onSettled = vi.fn();
    const rows = ["2027-08-01", "2027-09-06", "2027-11-25"].map((date) => ({ date, name: date }));
    upcomingHolidaysMock.mockImplementation((props) => (
      <button onClick={() => props.onClose(rows, "Close 3 dates", { onSettled })}>
        Trigger close
      </button>
    ));
    renderPage();
    const save = () => fireEvent.click(screen.getByRole("button", { name: "Save exception" }));

    createClosure.mockResolvedValueOnce({ ruleId: "ex-1", version: 41, outcomes: [] });
    fireEvent.click(screen.getByRole("button", { name: "Trigger close" }));
    save();
    await waitFor(() => expect(screen.getByLabelText("Starts on")).toHaveValue("2027-09-06"));

    let finish!: (result: unknown) => void;
    createClosure.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    save();
    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(2));
    // The first save's version, even though the config has not reloaded yet.
    expect(createClosure.mock.calls[1]![0].body.expectedVersion).toBe(41);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await act(async () => finish({ ruleId: "ex-2", version: 42, outcomes: [] }));

    expect(onSettled).toHaveBeenCalled();
    expect(screen.queryByLabelText("Starts on")).toBeNull();
    expect(createClosure).toHaveBeenCalledTimes(2);
  });

  it("reuses the same idempotencyKey when retrying the same exception save", async () => {
    createClosure
      .mockRejectedValueOnce({ category: "badRequest", problemDetails: { detail: "Network blip" } })
      .mockResolvedValueOnce({ ruleId: "ex-new", outcomes: [] });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Add date exception" }));
    fireEvent.change(screen.getByLabelText("Starts on"), { target: { value: "2027-08-01" } });
    fireEvent.change(screen.getByLabelText("Ends on"), { target: { value: "2027-08-02" } });
    fireEvent.click(screen.getByRole("button", { name: "Save exception" }));
    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: "Save exception" }));
    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(2));

    const firstKey = createClosure.mock.calls[0]![0].idempotencyKey;
    const secondKey = createClosure.mock.calls[1]![0].idempotencyKey;
    expect(firstKey).toBeTruthy();
    expect(secondKey).toBe(firstKey);
  });

  it("mints a new idempotencyKey when the draft payload changes after a failure", async () => {
    createClosure
      .mockRejectedValueOnce({ category: "badRequest", problemDetails: { detail: "Network blip" } })
      .mockResolvedValueOnce({ ruleId: "ex-new", outcomes: [] });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Add date exception" }));
    fireEvent.change(screen.getByLabelText("Starts on"), { target: { value: "2027-08-01" } });
    fireEvent.change(screen.getByLabelText("Ends on"), { target: { value: "2027-08-02" } });
    fireEvent.click(screen.getByRole("button", { name: "Save exception" }));
    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(1));

    fireEvent.change(screen.getByLabelText("Ends on"), { target: { value: "2027-08-03" } });
    fireEvent.click(screen.getByRole("button", { name: "Save exception" }));
    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(2));

    const firstKey = createClosure.mock.calls[0]![0].idempotencyKey;
    const secondKey = createClosure.mock.calls[1]![0].idempotencyKey;
    expect(firstKey).toBeTruthy();
    expect(secondKey).not.toBe(firstKey);
  });

  it("refetches config and alerts when holiday onReopen targets a missing exception", async () => {
    const refetch = vi.fn().mockResolvedValue(undefined);
    useConfigV2.mockReturnValue({
      data: BASE_V2,
      isLoading: false,
      error: null,
      refetch,
    });
    useAvailabilityScopeMock.mockReturnValue({
      ...useAvailabilityScopeMock(),
      state: { version: 1, source: "rows", config: {} },
    });
    const thenFn = vi.fn();
    upcomingHolidaysMock.mockImplementation((props) => (
      <button onClick={() => props.onReopen("ex-missing", thenFn)}>Reopen stale</button>
    ));
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Reopen stale" }));
    await waitFor(() => expect(refetch).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/couldn't reopen/i)).toBeInTheDocument();
    expect(thenFn).not.toHaveBeenCalled();
    expect(reopenClosure).not.toHaveBeenCalled();
  });

  it("clears drawer error when closing the drawer", async () => {
    createClosure.mockRejectedValue({
      category: "badRequest",
      problemDetails: { detail: "Unexpected server error." },
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Add date exception" }));
    fireEvent.change(screen.getByLabelText("Starts on"), { target: { value: "2027-08-01" } });
    fireEvent.change(screen.getByLabelText("Ends on"), { target: { value: "2027-08-02" } });
    fireEvent.click(screen.getByRole("button", { name: "Save exception" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Unexpected server error.");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("edits and clears per-service partyRange and durationRules on different_hours exceptions (#12842)", async () => {
    const withDifferentHours: AvailabilityConfigV2State = {
      ...BASE_V2,
      config: {
        ...BASE_V2.config,
        dateExceptions: [
          {
            id: "ex-vday",
            kind: "different_hours",
            startsOn: "2027-02-14",
            endsOn: "2027-02-14",
            services: {
              version: 1,
              services: [
                {
                  venueServiceId: "svc-dinner",
                  opensAt: 1020,
                  lastSeatingAt: 1260,
                  closesAt: 1380,
                  seating: { version: 1, interval: 15 },
                  bookingTypes: ["online", "phone"],
                  rules: {
                    version: 1,
                    partyRange: { min: 2, max: 4 },
                    durationRules: [{ minPartySize: 1, maxPartySize: 4, durationMinutes: 120 }],
                  },
                },
              ],
            },
            source: "manual",
          },
        ],
      },
    };
    useConfigV2.mockReturnValue({
      data: withDifferentHours,
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();

    // Edit existing values
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Max party size"), { target: { value: "6" } });
    fireEvent.change(screen.getByLabelText("Minutes"), { target: { value: "135" } });
    fireEvent.click(screen.getByRole("button", { name: "Save exception" }));

    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(1));
    expect(
      createClosure.mock.calls[0]?.[0]?.body.target.exception.services.services[0].rules
    ).toEqual({
      version: 1,
      partyRange: { min: 2, max: 6 },
      durationRules: [{ minPartySize: 1, maxPartySize: 4, durationMinutes: 135 }],
    });

    // Clear both fields
    createClosure.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Min party size"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Max party size"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Clear turn time rules" }));
    fireEvent.click(screen.getByRole("button", { name: "Save exception" }));

    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(1));
    expect(
      createClosure.mock.calls[0]?.[0]?.body.target.exception.services.services[0].rules
    ).toBeUndefined();
  });
});
