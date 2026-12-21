import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { RialtoProvider, ToastProvider } from "@mattbutlerengineering/rialto";
import type { AvailabilityConfigV2State, ClosureImpact } from "@mbe/types";

const useConfigV2 = vi.fn();
const previewImpact = vi.fn();
const createClosure = vi.fn();
const reopenClosure = vi.fn();
const retryRefunds = vi.fn();

vi.mock("../hooks/useAvailabilityV2.js", () => ({
  useAvailabilityConfigV2: () => useConfigV2(),
  usePreviewClosureImpactV2: () => ({ mutateAsync: previewImpact, isPending: false }),
  useCreateClosureV2: () => ({ mutateAsync: createClosure, isPending: false }),
  useReopenClosureV2: () => ({ mutateAsync: reopenClosure, isPending: false }),
}));

const useClosureSummariesMock = vi.fn();

vi.mock("../hooks/useClosures.js", () => ({
  useClosureSummaries: () => useClosureSummariesMock(),
  useRetryClosureRefunds: () => ({ mutateAsync: retryRefunds, isPending: false }),
  useClosureCallList: () => ({ data: [], isLoading: false, error: null, refetch: vi.fn() }),
  useClosureNoticePreview: () => ({ data: null, isLoading: false, error: null }),
}));

vi.mock("../hooks/useAvailabilityScope.js", () => ({
  useAvailabilityScope: () => ({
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
  }),
}));

vi.mock("../hooks/useVenueFormat.js", () => ({
  useVenueFormat: () => ({
    locale: "en-US",
    formatCalendarDate: (d: string) => d,
    formatInstant: (d: string) => d,
    formatTime: (d: string) => d,
    formatMoney: (c: number) => `$${(c / 100).toFixed(2)}`,
  }),
}));

vi.mock("../hooks/useFocusAfter.js", () => ({
  useFocusAfter: () => ({ focusAfter: vi.fn() }),
}));

import { AvailabilityExceptionsPage } from "./AvailabilityExceptionsPage.js";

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

function renderPage() {
  return render(
    <RialtoProvider>
      <ToastProvider>
        <MemoryRouter initialEntries={["/availability/exceptions"]}>
          <AvailabilityExceptionsPage />
        </MemoryRouter>
      </ToastProvider>
    </RialtoProvider>
  );
}

describe("AvailabilityExceptionsPage", () => {
  beforeEach(() => {
    useConfigV2.mockReturnValue({ data: BASE_V2, isLoading: false, error: null, refetch: vi.fn() });
    useClosureSummariesMock.mockReturnValue({ data: [], isLoading: false, error: null });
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

  it("lists date exceptions and opens single-date reopen for bounded closed ranges", async () => {
    renderPage();
    expect(screen.getByText("2027-07-04 – 2027-07-06")).toBeInTheDocument();
    expect(screen.getByText("Holiday break")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reopen one date" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() =>
      expect(reopenClosure).toHaveBeenCalledWith(
        expect.objectContaining({ ruleId: "ex-jul4", date: "2027-07-04" })
      )
    );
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

  it("renders ErrorRetryBanner on load error and calls refetch when retrying", () => {
    const refetch = vi.fn();
    useConfigV2.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: { problemDetails: { detail: "Cannot reach service." } },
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

  it("shows reopen errors inside the open reopen Dialog", async () => {
    reopenClosure.mockRejectedValue({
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
      problemDetails: { detail: "Refund queue unavailable." },
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Retry refunds" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't save");
    expect(alert).toHaveTextContent("Refund queue unavailable.");
  });
});
