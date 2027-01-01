import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { RialtoProvider, ToastProvider } from "@mattbutlerengineering/rialto";
import type { AvailabilityConfigV2State } from "@mbe/types";
import { formatLocalTime } from "../utils/format.js";

const saveMutate = vi.fn();
const offerUndo = vi.hoisted(() => vi.fn());
const previewMutate = vi.fn();
const useConfigV2 = vi.fn();
const scopeVenue = vi.hoisted(() => ({ id: "venue-1" }));
const saving = vi.hoisted(() => ({ now: false }));

vi.mock("../hooks/useAvailabilityV2.js", () => ({
  useAvailabilityConfigV2: () => useConfigV2(),
  useSaveAvailabilityConfigV2: () => ({ mutateAsync: saveMutate, isPending: saving.now }),
  usePreviewAvailabilityV2: () => ({ mutateAsync: previewMutate, isPending: false }),
}));

vi.mock("../hooks/useAvailabilityUndo.js", () => ({ useAvailabilityUndo: () => offerUndo }));

vi.mock("../hooks/useAvailabilityScope.js", () => ({
  useAvailabilityScope: () => ({
    venueId: scopeVenue.id,
    timezone: "America/New_York",
    today: "2027-05-01",
    isManager: true,
    rolePending: false,
    load: "ready",
    state: null,
    serviceDate: "2027-05-01",
    loadError: null,
    refreshError: null,
    refresh: vi.fn(),
    offerUndo: vi.fn(),
    openClose: vi.fn(),
    openPause: vi.fn(),
  }),
}));

vi.mock("../hooks/useVenueFormat.js", () => ({
  useVenueFormat: () => ({
    locale: "en-US",
    formatCalendarDate: (d: string, options: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(new Date(d)),
    formatInstant: (d: string) => d,
    formatTime: (d: string) => d,
    formatLocalTime: (hhmm: string) => formatLocalTime(hhmm, "en-US"),
    formatMoney: (c: number) => `$${(c / 100).toFixed(2)}`,
  }),
}));

import { localeRuntime } from "../i18n/runtime.js";
import esMX from "../i18n/catalogs/es-MX.json";
import { AvailabilitySchedulesPage } from "./AvailabilitySchedulesPage.js";

async function chooseTime(label: string, time: string) {
  fireEvent.click(screen.getByLabelText(label));
  fireEvent.click(await screen.findByRole("option", { name: time }));
  await waitFor(() => expect(screen.queryByRole("option", { name: time })).toBeNull());
}

const BASE_V2: AvailabilityConfigV2State = {
  version: 3,
  source: "rows",
  config: {
    venueServices: [{ id: "svc-dinner", name: "Dinner", position: 0 }],
    weeklySchedules: [
      { id: "ws-default", name: "Regular week", isDefault: true },
      { id: "ws-summer", name: "Summer hours", isDefault: false },
    ],
    weeklyScheduleServices: [
      {
        id: "wss-1",
        weeklyScheduleId: "ws-default",
        venueServiceId: "svc-dinner",
        weekday: 1,
        opensAt: 1020,
        lastSeatingAt: 1290,
        closesAt: 1380,
        seating: { version: 1, interval: 15 },
        bookingTypes: ["online", "phone"],
        rules: { version: 1, pacing: { covers: 20, windowMinutes: 30 }, bufferMinutes: 15 },
      },
      {
        id: "wss-2",
        weeklyScheduleId: "ws-summer",
        venueServiceId: "svc-dinner",
        weekday: 1,
        opensAt: 960,
        lastSeatingAt: 1320,
        closesAt: 1410,
        seating: { version: 1, interval: 15 },
        bookingTypes: ["online"],
      },
    ],
    dateExceptions: [
      {
        id: "ex-summer",
        kind: "use_schedule",
        startsOn: "2027-06-01",
        endsOn: "2027-08-31",
        scheduleId: "ws-summer",
        source: "manual",
      },
    ],
    availabilityBlocks: [],
    availabilityBlockTables: [],
  },
};

const page = (initialEntry = "/availability/schedules") => (
  <RialtoProvider>
    <ToastProvider>
      <MemoryRouter initialEntries={[initialEntry]}>
        <AvailabilitySchedulesPage />
      </MemoryRouter>
    </ToastProvider>
  </RialtoProvider>
);
const renderPage = (initialEntry?: string) => render(page(initialEntry));

function removeDinner() {
  fireEvent.click(screen.getByRole("button", { name: "Edit: Dinner, Monday" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
}

describe("AvailabilitySchedulesPage", () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    scopeVenue.id = "venue-1";
    saving.now = false;
    saveMutate.mockReset().mockResolvedValue({ version: 4, changeId: "chg-1" });
    previewMutate.mockReset().mockResolvedValue({
      focusDate: "2027-05-01",
      days: [],
      stranded: [],
      strandedTotal: 0,
    });
    useConfigV2.mockReturnValue({ data: BASE_V2, isLoading: false, error: null, refetch: vi.fn() });
  });

  it("renders the default 7-day matrix with bufferMinutes and zero precedence/dayHours controls", () => {
    renderPage();
    expect(screen.getByText("Dinner")).toBeInTheDocument();
    expect(screen.getByText("15 min")).toBeInTheDocument();
    expect(screen.queryByText(/precedence/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/dayHours/i)).not.toBeInTheDocument();
  });

  it("writes service hours the way the venue's language does, in both tables (#15098)", () => {
    renderPage();
    expect(screen.getByText("5:00 PM – 11:00 PM")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Compare services" }));
    const compare = screen.getByTestId("compare-services-section");
    expect(within(compare).getByText("5:00 PM – 11:00 PM")).toBeInTheDocument();
    expect(within(compare).getByText("4:00 PM – 11:30 PM")).toBeInTheDocument();
  });

  it("disables Delete for alternate schedules referenced by a live DateException", () => {
    renderPage();
    expect(screen.getByText("In use by 1 date exception")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled();
  });

  it("offers to undo the delete of an alternate schedule (ADR-099)", async () => {
    useConfigV2.mockReturnValue({
      data: { ...BASE_V2, config: { ...BASE_V2.config, dateExceptions: [] } },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    const saved = { version: 8, changeId: "ch-1" };
    saveMutate.mockResolvedValueOnce(saved);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() =>
      expect(offerUndo).toHaveBeenCalledWith({
        venueId: scopeVenue.id,
        title: expect.any(String),
        saved,
      })
    );
  });

  it("switches to Compare services view across schedules", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Compare services" }));
    expect(screen.getByTestId("compare-services-section")).toBeInTheDocument();
    expect(screen.getByText("Summer hours")).toBeInTheDocument();
  });

  it("schedules a future regular-hours transition via saveConfigV2", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Apply starting on a date…" }));
    fireEvent.change(screen.getByLabelText("Schedule name"), { target: { value: "Fall week" } });
    fireEvent.click(screen.getByRole("button", { name: "Schedule change" }));
    await waitFor(() => expect(saveMutate).toHaveBeenCalledTimes(1));
    expect(previewMutate).not.toHaveBeenCalled();
    expect(saveMutate.mock.calls[0]?.[0]?.body.changes.upsert.dateExceptions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "use_schedule", endsOn: null, startsOn: "2027-05-01" }),
      ])
    );
  });

  describe("once a dated change to regular hours has taken over (#14498)", () => {
    const CHANGED: AvailabilityConfigV2State = {
      ...BASE_V2,
      config: {
        ...BASE_V2.config,
        dateExceptions: [
          {
            id: "ex-summer",
            kind: "use_schedule",
            startsOn: "2027-04-01",
            endsOn: null,
            scheduleId: "ws-summer",
            source: "manual",
          },
        ],
      },
    };
    beforeEach(() => {
      useConfigV2.mockReturnValue({
        data: CHANGED,
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
    });
    const savedOpenings = async () => {
      await waitFor(() => expect(saveMutate).toHaveBeenCalledTimes(1));
      const { upsert } = saveMutate.mock.calls[0]![0].body.changes;
      return upsert.weeklyScheduleServices.map((r: { opensAt: number }) => r.opensAt);
    };

    it("opens on the week in force", () => {
      renderPage();
      expect(screen.getByRole("heading", { level: 2, name: "Summer hours" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Back to schedules" })).not.toBeInTheDocument();
    });

    it("starts the next dated change from the week in force", async () => {
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Apply starting on a date…" }));
      fireEvent.change(screen.getByLabelText("Schedule name"), { target: { value: "Autumn" } });
      fireEvent.click(screen.getByRole("button", { name: "Schedule change" }));
      expect(await savedOpenings()).toEqual([960]);
    });

    it("starts a later change from the week running on its start date", async () => {
      useConfigV2.mockReturnValue({
        data: {
          ...CHANGED,
          config: {
            ...CHANGED.config,
            dateExceptions: [{ ...CHANGED.config.dateExceptions[0]!, startsOn: "2027-06-01" }],
          },
        },
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Apply starting on a date…" }));
      fireEvent.change(screen.getByLabelText("Schedule name"), { target: { value: "July" } });
      fireEvent.change(screen.getByLabelText("Starts on"), { target: { value: "2027-07-01" } });
      fireEvent.click(screen.getByRole("button", { name: "Schedule change" }));
      expect(await savedOpenings()).toEqual([960]);
    });

    it("starts a new alternate from the week in force", async () => {
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "New alternate schedule" }));
      fireEvent.change(screen.getByLabelText("Schedule name"), { target: { value: "Patio" } });
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
      expect(await savedOpenings()).toEqual([960]);
    });
  });

  describe("days that share the same hours (#15377)", () => {
    const DINNER = BASE_V2.config.weeklyScheduleServices[0]!;
    const onDays = (weekdays: readonly number[], hours: object = {}) =>
      weekdays.map((weekday) => ({ ...DINNER, id: `wss-d${weekday}`, weekday, ...hours }));
    const withDinner = (rows: AvailabilityConfigV2State["config"]["weeklyScheduleServices"]) =>
      useConfigV2.mockReturnValue({
        data: { ...BASE_V2, config: { ...BASE_V2.config, weeklyScheduleServices: rows } },
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
    const saved = async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
      await waitFor(() => expect(saveMutate).toHaveBeenCalledTimes(1));
      return saveMutate.mock.calls[0]![0].body.changes;
    };

    it("shows them as one row with one Edit, and the days without service once", () => {
      withDinner([...onDays([1, 2, 3, 4, 5]), ...onDays([6], { closesAt: 1410 })]);
      renderPage();

      expect(screen.getByText("Mon – Fri")).toBeInTheDocument();
      expect(screen.getByText("Sat")).toBeInTheDocument();
      expect(screen.getByText("Sun")).toBeInTheDocument();
      expect(screen.getAllByRole("button", { name: /^Edit: Dinner/ })).toHaveLength(2);
      expect(screen.getByRole("button", { name: "Add: Dinner, Sunday" })).toBeInTheDocument();
    });

    it("changes every day in the row", async () => {
      withDinner(onDays([1, 2, 3]));
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Edit: Dinner, Monday – Wednesday" }));
      fireEvent.click(screen.getByLabelText("Phone"));
      fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

      const { upsert } = await saved();
      expect(
        upsert.weeklyScheduleServices.map((row: { id: string; bookingTypes: string[] }) => [
          row.id,
          row.bookingTypes,
        ])
      ).toEqual([
        ["wss-d1", ["online"]],
        ["wss-d2", ["online"]],
        ["wss-d3", ["online"]],
      ]);
    });

    it("leaves an unticked day as it was", async () => {
      withDinner(onDays([1, 2, 3]));
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Edit: Dinner, Monday – Wednesday" }));
      fireEvent.click(screen.getByRole("checkbox", { name: "Tuesday" }));
      fireEvent.click(screen.getByRole("button", { name: "Remove" }));

      expect(screen.getByRole("button", { name: "Edit: Dinner, Tuesday" })).toBeInTheDocument();
      await waitFor(() =>
        expect(screen.getByRole("button", { name: /^Add: Dinner, Monday, Wed/ })).toHaveFocus()
      );
      expect((await saved()).remove).toEqual({ weeklyScheduleServices: ["wss-d1", "wss-d3"] });
    });

    it("adds the service only to the days picked", async () => {
      withDinner(onDays([1, 2, 3]));
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Add: Dinner, Thursday – Sunday" }));
      expect(screen.getByText("Choose at least one day.")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("checkbox", { name: "Thursday" }));
      fireEvent.click(screen.getByRole("checkbox", { name: "Saturday" }));
      fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

      const { upsert } = await saved();
      expect(upsert.weeklyScheduleServices.map((row: { weekday: number }) => row.weekday)).toEqual([
        4, 6,
      ]);
    });

    it("says why two rows with the same hours are apart", () => {
      withDinner([...onDays([1]), ...onDays([2], { bookingTypes: ["phone"] })]);
      renderPage();
      expect(screen.getAllByText("Same hours, different settings")).toHaveLength(2);
    });

    it("needs at least one day", () => {
      withDinner(onDays([1, 2]));
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Edit: Dinner, Monday, Tuesday" }));
      fireEvent.click(screen.getByRole("checkbox", { name: "Monday" }));
      fireEvent.click(screen.getByRole("checkbox", { name: "Tuesday" }));

      expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Remove" })).toBeDisabled();
    });
  });

  describe("while edits are unsaved (#14501)", () => {
    const DINNER = BASE_V2.config.weeklyScheduleServices[0]!;
    const withRows = (rows: readonly object[]) => ({
      ...BASE_V2,
      version: 5,
      config: {
        ...BASE_V2.config,
        weeklyScheduleServices: [...BASE_V2.config.weeklyScheduleServices, ...rows],
      },
    });
    const refetchAs = (data: unknown) =>
      useConfigV2.mockReturnValue({ data, isLoading: false, error: null, refetch: vi.fn() });
    it("saves only the edited service when others were stored meanwhile", async () => {
      renderPage();
      removeDinner();
      refetchAs(withRows([{ ...DINNER, id: "wss-new", weeklyScheduleId: "ws-new" }]));
      fireEvent.click(screen.getByRole("button", { name: "Apply starting on a date…" }));
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
      await waitFor(() => expect(saveMutate).toHaveBeenCalledTimes(1));
      expect(saveMutate.mock.calls[0]![0].body.changes).toEqual({
        upsert: {},
        remove: { weeklyScheduleServices: ["wss-1"] },
      });
    });

    it("writes to the service someone else stored in the same slot", async () => {
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Edit: Dinner, Monday" }));
      fireEvent.click(screen.getByLabelText("Phone"));
      fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
      refetchAs({
        ...BASE_V2,
        config: { ...BASE_V2.config, weeklyScheduleServices: [{ ...DINNER, id: "wss-theirs" }] },
      });
      fireEvent.click(screen.getByRole("button", { name: "Apply starting on a date…" }));
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
      await waitFor(() => expect(saveMutate).toHaveBeenCalledTimes(1));
      expect(saveMutate.mock.calls[0]![0].body.changes).toEqual({
        upsert: {
          weeklyScheduleServices: [
            expect.objectContaining({ id: "wss-theirs", bookingTypes: ["online"] }),
          ],
        },
        remove: {},
      });
    });

    // The save would replace the week they were made on.
    it("takes no changes while a save is running", () => {
      const { rerender } = renderPage();
      saving.now = true;
      rerender(page());
      for (const name of [/^Edit: /, /^Add: /]) {
        const button = screen.getAllByRole("button", { name })[0]!;
        expect(button).toHaveAttribute("aria-disabled", "true");
        fireEvent.click(button);
      }
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.getByRole("button", { name: "Edit: Dinner, Monday" })).toBeInTheDocument();
    });

    it("leaves them behind when the venue is switched", () => {
      renderPage();
      removeDinner();
      expect(screen.getByRole("button", { name: "Save changes" })).toBeInTheDocument();
      scopeVenue.id = "venue-2";
      fireEvent.click(screen.getByRole("button", { name: "Apply starting on a date…" }));
      expect(screen.queryByRole("button", { name: "Save changes" })).not.toBeInTheDocument();
    });

    it("copies the week as shown into the next dated change", async () => {
      refetchAs(withRows([{ ...DINNER, id: "wss-tue", weekday: 2, opensAt: 1050 }]));
      renderPage();
      removeDinner();
      fireEvent.click(screen.getByRole("button", { name: "Apply starting on a date…" }));
      fireEvent.change(screen.getByLabelText("Schedule name"), { target: { value: "Autumn" } });
      fireEvent.click(screen.getByRole("button", { name: "Schedule change" }));
      await waitFor(() => expect(saveMutate).toHaveBeenCalledTimes(1));
      const { upsert } = saveMutate.mock.calls[0]![0].body.changes;
      expect(upsert.weeklyScheduleServices).toEqual([
        expect.objectContaining({ weekday: 2, opensAt: 1050 }),
      ]);
    });
  });

  it("renders ErrorRetryBanner on load error and calls refetch when retrying", () => {
    const refetch = vi.fn();
    useConfigV2.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: { category: "badRequest", problemDetails: { detail: "Backend unavailable." } },
      refetch,
    });
    renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Could not load availability configuration."
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Backend unavailable.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("keeps fixed seating times when another part of the day is edited (#14946)", async () => {
    const seating = { version: 1 as const, fixed: [1050, 1200] };
    const dinner = { ...BASE_V2.config.weeklyScheduleServices[0]!, seating };
    useConfigV2.mockReturnValue({
      data: { ...BASE_V2, config: { ...BASE_V2.config, weeklyScheduleServices: [dinner] } },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Edit: Dinner, Monday" }));
    expect(screen.getByText("Fixed seating times: 5:30 PM and 8:00 PM")).toBeInTheDocument();
    expect(screen.queryByLabelText("Interval (min)")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Phone" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(saveMutate).toHaveBeenCalledTimes(1));
    expect(saveMutate.mock.calls[0]?.[0]?.body.changes.upsert.weeklyScheduleServices).toEqual([
      expect.objectContaining({ seating, bookingTypes: ["online"] }),
    ]);
  });

  it("keeps the open form when a refresh fails (#14947)", () => {
    const refetch = vi.fn();
    const { rerender } = renderPage();
    fireEvent.click(screen.getByRole("button", { name: "New alternate schedule" }));
    fireEvent.change(screen.getByLabelText("Schedule name"), { target: { value: "Patio" } });
    useConfigV2.mockReturnValue({
      data: BASE_V2,
      isLoading: false,
      error: { category: "badRequest", problemDetails: { detail: "Backend unavailable." } },
      refetch,
    });
    rerender(page());

    expect(screen.getByLabelText("Schedule name")).toHaveValue("Patio");
    expect(screen.getByText("Couldn't refresh")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["New alternate schedule", "Save changes"],
    ["Apply starting on a date…", "Schedule change"],
  ])("says inside the form why %s was refused (#14947)", async (open, save) => {
    saveMutate.mockRejectedValue({
      category: "badRequest",
      problemDetails: { detail: "Version mismatch on save." },
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: open }));
    fireEvent.change(screen.getByLabelText("Schedule name"), { target: { value: "Patio" } });
    fireEvent.click(screen.getByRole("button", { name: save }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Version mismatch on save.");
    expect(screen.getByRole("dialog")).toContainElement(alert);
    // A form opened again starts without the old refusal.
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: open }));
    expect(screen.queryByText("Version mismatch on save.")).toBeNull();
  });

  it("does not send a second save while one is running (#14947)", () => {
    const { rerender } = renderPage();
    removeDinner();
    saving.now = true;
    rerender(page());
    const press = (name: string) => {
      const button = screen.getByRole("button", { name });
      expect(button).toHaveAttribute("aria-disabled", "true");
      // Still enabled for the browser, so a keyboard user keeps their place.
      expect(button).toBeEnabled();
      fireEvent.click(button);
    };
    press("Duplicate");
    press("Save changes");
    expect(saveMutate).not.toHaveBeenCalled();
  });

  it.each(["New alternate schedule", "Apply starting on a date…"])(
    "keeps the %s form open while its save runs",
    (open) => {
      saving.now = true;
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: open }));
      const cancel = screen.getByRole("button", { name: "Cancel" });
      expect(cancel).toHaveAttribute("aria-disabled", "true");
      fireEvent.click(cancel);
      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.getByLabelText("Schedule name")).toBeInTheDocument();
    }
  );

  it("names a duplicate in the language staff use (#14947)", async () => {
    localeRuntime.i18n.addResourceBundle("es-MX", "translation", esMX, true, true);
    const { unmount } = renderPage();
    await act(() => localeRuntime.i18n.changeLanguage("es-MX"));
    try {
      fireEvent.click(screen.getByRole("button", { name: "Duplicar" }));
      await waitFor(() => expect(saveMutate).toHaveBeenCalledTimes(1));
      expect(saveMutate.mock.calls[0]?.[0]?.body.changes.upsert.weeklySchedules[0].name).toBe(
        "Summer hours (copia)"
      );
    } finally {
      unmount();
      await localeRuntime.i18n.changeLanguage("en-US");
    }
  });

  it("titles mutation errors as save failures, not load errors", async () => {
    saveMutate.mockRejectedValue({
      category: "badRequest",
      problemDetails: { detail: "Version mismatch on save." },
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't save");
    expect(alert).toHaveTextContent("Version mismatch on save.");
    expect(alert).not.toHaveTextContent("Could not load availability configuration.");
  });

  it("keeps a close after midnight on the next morning when a late service is edited (#14270)", async () => {
    const late = {
      ...BASE_V2.config.weeklyScheduleServices[0]!,
      lastSeatingAt: 1500,
      closesAt: 1560,
    };
    useConfigV2.mockReturnValue({
      data: { ...BASE_V2, config: { ...BASE_V2.config, weeklyScheduleServices: [late] } },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Edit: Dinner, Monday" }));
    fireEvent.change(screen.getByLabelText("Interval (min)"), { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(saveMutate).toHaveBeenCalledTimes(1));
    expect(saveMutate.mock.calls[0]?.[0]?.body.changes.upsert.weeklyScheduleServices).toEqual([
      expect.objectContaining({ opensAt: 1020, lastSeatingAt: 1500, closesAt: 1560 }),
    ]);
  });

  it("says when last seating is after closing instead of saving it (#14270)", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Edit: Dinner, Monday" }));
    await chooseTime("Last seating", "11:30 PM");
    expect(screen.getByText("Last seating must be before closing.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
  });

  it("edits and clears per-service partyRange and durationRules in the cell editor (#12842)", async () => {
    const first = renderPage();
    // Open Monday Dinner cell editor
    fireEvent.click(screen.getByRole("button", { name: "Edit: Dinner, Monday" }));

    // Edit partyRange min/max and add a durationRule
    fireEvent.change(screen.getByLabelText("Min party size"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Max party size"), { target: { value: "6" } });
    fireEvent.click(screen.getByRole("button", { name: "Add turn time rule" }));
    fireEvent.change(screen.getByLabelText("From guests"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("To guests"), { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText("Minutes"), { target: { value: "105" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(saveMutate).toHaveBeenCalledTimes(1));
    expect(saveMutate.mock.calls[0]?.[0]?.body.changes.upsert.weeklyScheduleServices).toHaveLength(
      1
    );
    const firstSaved =
      saveMutate.mock.calls[0]?.[0]?.body.changes.upsert.weeklyScheduleServices.find(
        (r: { id: string }) => r.id === "wss-1"
      );
    expect(firstSaved.rules).toMatchObject({
      partyRange: { min: 2, max: 6 },
      durationRules: [{ minPartySize: 1, maxPartySize: 4, durationMinutes: 105 }],
    });

    // Re-render with those saved rules and clear both fields
    first.unmount();
    useConfigV2.mockReturnValue({
      data: {
        ...BASE_V2,
        config: {
          ...BASE_V2.config,
          weeklyScheduleServices: BASE_V2.config.weeklyScheduleServices.map((r) =>
            r.id === "wss-1" ? firstSaved : r
          ),
        },
      },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    saveMutate.mockClear();
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Edit: Dinner, Monday" }));
    fireEvent.change(screen.getByLabelText("Min party size"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Max party size"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Clear turn time rules" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(saveMutate).toHaveBeenCalledTimes(1));
    const clearedSaved =
      saveMutate.mock.calls[0]?.[0]?.body.changes.upsert.weeklyScheduleServices.find(
        (r: { id: string }) => r.id === "wss-1"
      );
    expect(clearedSaved.rules?.partyRange).toBeUndefined();
    expect(clearedSaved.rules?.durationRules).toBeUndefined();
  });

  it("blocks Confirm and shows inline validation for invalid partyRange or incomplete duration rules (#12842)", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Edit: Dinner, Monday" }));

    // Invalid partyRange: min > max
    fireEvent.change(screen.getByLabelText("Min party size"), { target: { value: "6" } });
    fireEvent.change(screen.getByLabelText("Max party size"), { target: { value: "2" } });
    expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
    expect(screen.getByRole("alert")).toBeInTheDocument();

    // Fix partyRange, then create an incomplete duration rule row
    fireEvent.change(screen.getByLabelText("Max party size"), { target: { value: "8" } });
    expect(screen.getByRole("button", { name: "Confirm" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Add turn time rule" }));
    fireEvent.change(screen.getByLabelText("Minutes"), { target: { value: "" } });
    expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
    expect(screen.getByRole("alert")).toBeInTheDocument();

    // Invalid duration rule order: minPartySize > maxPartySize
    fireEvent.change(screen.getByLabelText("From guests"), { target: { value: "6" } });
    fireEvent.change(screen.getByLabelText("To guests"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Minutes"), { target: { value: "90" } });
    expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
    expect(screen.getByRole("alert")).toBeInTheDocument();

    // Fix duration rule -> Confirm enabled again
    fireEvent.change(screen.getByLabelText("To guests"), { target: { value: "8" } });
    expect(screen.getByRole("button", { name: "Confirm" })).toBeEnabled();
  });

  it("treats empty buffer string as unset rather than 0 in buildServiceRulesPatch (#12842)", async () => {
    const { buildServiceRulesPatch } =
      await import("../components/availability/ServicePartyAndDurationFields.js");
    expect(
      buildServiceRulesPatch({
        pacingCovers: "",
        pacingWindow: 30,
        buffer: "",
        partyRange: { min: "", max: "" },
        durationRules: [],
      })
    ).toBeUndefined();
  });
});
