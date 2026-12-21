import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { RialtoProvider, ToastProvider } from "@mattbutlerengineering/rialto";
import type { AvailabilityConfigV2State, ClosureImpact } from "@mbe/types";

const useConfigV2 = vi.fn();
const saveConfig = vi.fn();
const previewImpact = vi.fn();
const createClosure = vi.fn();
const reopenClosure = vi.fn();

vi.mock("../hooks/useAvailabilityV2.js", () => ({
  useAvailabilityConfigV2: () => useConfigV2(),
  useSaveAvailabilityConfigV2: () => ({ mutateAsync: saveConfig, isPending: false }),
  usePreviewClosureImpactV2: () => ({ mutateAsync: previewImpact, isPending: false }),
  useCreateClosureV2: () => ({ mutateAsync: createClosure, isPending: false }),
  useReopenClosureV2: () => ({ mutateAsync: reopenClosure, isPending: false }),
}));

vi.mock("../hooks/useClosures.js", () => ({
  useClosureSummaries: () => ({ data: [], isLoading: false, error: null }),
  useRetryClosureRefunds: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useClosureCallList: () => ({ data: [], isLoading: false, error: null, refetch: vi.fn() }),
  useClosureNoticePreview: () => ({ data: null, isLoading: false, error: null }),
}));

vi.mock("../hooks/useFloorPlans.js", () => ({
  useVenueFloorPlanSections: () => ({
    data: [{ id: "sec-patio", name: "Patio" }],
  }),
}));

vi.mock("../hooks/useTables.js", () => ({
  useTables: () => ({
    data: [
      { id: "t-1", name: "P1", sectionId: "sec-patio", isActive: true },
      { id: "t-2", name: "P2", sectionId: "sec-patio", isActive: true },
    ],
  }),
}));

vi.mock("../hooks/useAvailabilityScope.js", () => ({
  useAvailabilityScope: () => ({
    venueId: "venue-1",
    timezone: "America/New_York",
    today: "2027-06-10",
    isManager: true,
    rolePending: false,
    load: "ready",
    state: null,
    serviceDate: "2027-06-10",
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

import { AvailabilityBlocksPage } from "./AvailabilityBlocksPage.js";

const BASE_V2: AvailabilityConfigV2State = {
  version: 7,
  source: "rows",
  config: {
    venueServices: [{ id: "svc-dinner", name: "Dinner", position: 0 }],
    weeklySchedules: [{ id: "ws-default", name: "Regular", isDefault: true }],
    weeklyScheduleServices: [],
    dateExceptions: [],
    availabilityBlocks: [
      {
        id: "blk-patio",
        targetKind: "section",
        sectionId: "sec-patio",
        startsOn: "2027-06-01",
        endsOn: "2027-06-30",
        repeatWeekdays: [1],
        excludedDates: ["2027-06-14"],
        window: null,
        source: "manual",
      },
    ],
    availabilityBlockTables: [],
  },
};

function renderPage() {
  return render(
    <RialtoProvider>
      <ToastProvider>
        <MemoryRouter initialEntries={["/availability/blocks"]}>
          <AvailabilityBlocksPage />
        </MemoryRouter>
      </ToastProvider>
    </RialtoProvider>
  );
}

describe("AvailabilityBlocksPage", () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    useConfigV2.mockReturnValue({ data: BASE_V2, isLoading: false, error: null, refetch: vi.fn() });
    saveConfig.mockReset().mockResolvedValue({ version: 8, changeId: "chg-1" });
    previewImpact.mockReset().mockResolvedValue({
      reservations: 0,
      covers: 0,
      depositsHeld: 0,
      groups: [],
    } satisfies ClosureImpact);
    createClosure.mockReset().mockResolvedValue({ ruleId: "blk-new", outcomes: [] });
    reopenClosure.mockReset().mockResolvedValue({ ruleId: "blk-patio", cancelled: 0 });
  });

  it("shows live table count for section blocks and restores inline excludedDates", async () => {
    renderPage();
    expect(screen.getByText("Patio · 2 tables")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Restore 2027-06-14" }));
    await waitFor(() => expect(saveConfig).toHaveBeenCalledTimes(1));
    expect(saveConfig.mock.calls[0]?.[0]?.body.changes.upsert.availabilityBlocks[0]).toMatchObject({
      id: "blk-patio",
      excludedDates: [],
    });
  });

  it("adds an excluded date inline on a repeating block", async () => {
    renderPage();
    fireEvent.change(screen.getByLabelText("Skip date"), { target: { value: "2027-06-21" } });
    fireEvent.click(screen.getByRole("button", { name: "Skip date" }));
    await waitFor(() => expect(saveConfig).toHaveBeenCalledTimes(1));
    expect(saveConfig.mock.calls[0]?.[0]?.body.changes.upsert.availabilityBlocks[0]).toMatchObject({
      id: "blk-patio",
      excludedDates: ["2027-06-14", "2027-06-21"],
    });
  });

  it("shows ADR-044 conflict recovery for same-target block_conflict", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Add block" }));
    fireEvent.click(screen.getByRole("combobox", { name: "What to block" }));
    fireEvent.click(screen.getByRole("option", { name: "Section" }));
    fireEvent.change(screen.getByLabelText("Starts on"), { target: { value: "2027-06-10" } });
    fireEvent.change(screen.getByLabelText("Ends on"), { target: { value: "2027-06-28" } });
    fireEvent.click(screen.getByRole("button", { name: "Save block" }));

    expect(await screen.findByText("Block conflict")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit existing block" })).toBeInTheDocument();
  });

  it("shows active pause banner with Resume online when an online channel block is active", () => {
    useConfigV2.mockReturnValue({
      data: {
        ...BASE_V2,
        config: {
          ...BASE_V2.config,
          availabilityBlocks: [
            {
              id: "blk-pause",
              targetKind: "channel",
              channels: ["online"],
              startsOn: "2027-06-01",
              endsOn: null,
              repeatWeekdays: [],
              excludedDates: [],
              window: null,
              source: "pause",
            },
          ],
        },
      },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByText("Online booking paused")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resume online" })).toBeInTheDocument();
  });

  it("sends acknowledged: true when confirming keep_silent in Step 2", async () => {
    previewImpact.mockResolvedValue({
      reservations: 1,
      covers: 2,
      depositsHeld: 0,
      groups: [
        {
          groupKey: "2027-06-15:closed",
          date: "2027-06-15",
          kind: "closed",
          covers: 2,
          depositsHeld: 0,
          reservations: [
            {
              id: "res-2",
              startTime: "2027-06-15T23:00:00Z",
              endTime: "2027-06-16T00:30:00Z",
              partySize: 2,
              guestName: "Grace",
              deposit: null,
              runsIntoClosure: false,
            },
          ],
        },
      ],
    } satisfies ClosureImpact);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Add block" }));
    fireEvent.change(screen.getByLabelText("Starts on"), { target: { value: "2027-06-15" } });
    fireEvent.change(screen.getByLabelText("Ends on"), { target: { value: "2027-06-15" } });
    fireEvent.click(screen.getByRole("button", { name: "Save block" }));

    expect(await screen.findByText(/Grace/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: /Keep, don't tell guests/i }));
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(1));
    expect(createClosure.mock.calls[0]?.[0]?.body.decisions).toEqual([
      {
        groupKey: "2027-06-15:closed",
        action: "keep_silent",
        acknowledged: true,
        reservationIds: ["res-2"],
      },
    ]);
  });
});
