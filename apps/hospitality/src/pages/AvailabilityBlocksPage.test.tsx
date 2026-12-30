import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { RialtoProvider, ToastProvider } from "@mattbutlerengineering/rialto";
import type { AvailabilityConfigV2State, ClosureImpact } from "@mbe/types";

const useConfigV2 = vi.fn();
const saveConfig = vi.fn();
const previewImpact = vi.fn();
const createClosure = vi.fn();
const reopenClosure = vi.fn();
const retryRefunds = vi.fn();
const saving = vi.hoisted(() => ({
  now: false,
  previewing: false,
  reopening: false,
  config: false,
}));
const useClosureSummariesMock = vi.fn();

vi.mock("../hooks/useAvailabilityV2.js", () => ({
  useAvailabilityConfigV2: () => useConfigV2(),
  useSaveAvailabilityConfigV2: () => ({ mutateAsync: saveConfig, isPending: saving.config }),
  usePreviewClosureImpactV2: () => ({
    mutateAsync: previewImpact,
    isPending: saving.previewing,
  }),
  useCreateClosureV2: () => ({ mutateAsync: createClosure, isPending: saving.now }),
  useReopenClosureV2: () => ({ mutateAsync: reopenClosure, isPending: saving.reopening }),
}));

vi.mock("../hooks/useClosures.js", () => ({
  useClosureSummaries: () => useClosureSummariesMock(),
  useReopenClosure: () => ({ mutateAsync: reopenClosure, isPending: false }),
  useRetryClosureRefunds: () => ({ mutateAsync: retryRefunds, isPending: false }),
  useClosureCallList: () => ({ data: [], isLoading: false, error: null, refetch: vi.fn() }),
  useClosureNoticePreview: () => ({ data: null, isLoading: false, error: null }),
}));

vi.mock("../hooks/useFloorPlans.js", () => ({
  useVenueFloorPlanSections: () => ({
    data: [{ id: "sec-patio", name: "Patio" }],
  }),
}));

vi.mock("../hooks/useIsManager.js", () => ({ useIsManager: () => true }));
vi.mock("../hooks/useSectionNames.js", () => ({
  useSectionNames: () => new Map([["sec-patio", "Patio"]]),
}));
vi.mock("../hooks/useAvailabilityUndo.js", () => ({ useAvailabilityUndo: () => vi.fn() }));
vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenue: { ianaTimezone: "America/New_York" } }),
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
    formatCalendarDate: (d: string, options: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(new Date(d)),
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

const page = () => (
  <RialtoProvider>
    <ToastProvider>
      <MemoryRouter initialEntries={["/availability/blocks"]}>
        <AvailabilityBlocksPage />
      </MemoryRouter>
    </ToastProvider>
  </RialtoProvider>
);

function renderPage() {
  return render(page());
}

describe("AvailabilityBlocksPage", () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    saving.now = false;
    saving.previewing = false;
    saving.reopening = false;
    useConfigV2.mockReturnValue({ data: BASE_V2, isLoading: false, error: null, refetch: vi.fn() });
    useClosureSummariesMock.mockReturnValue({ data: [], isLoading: false, error: null });
    saveConfig.mockReset().mockResolvedValue({ version: 8, changeId: "chg-1" });
    retryRefunds.mockReset().mockResolvedValue({ enqueued: 0 });
    previewImpact.mockReset().mockResolvedValue({
      reservations: 0,
      covers: 0,
      depositsHeld: 0,
      groups: [],
    } satisfies ClosureImpact);
    createClosure.mockReset().mockResolvedValue({ ruleId: "blk-new", outcomes: [] });
    reopenClosure.mockReset().mockResolvedValue({ version: 8, changeId: "chg-1" });
  });

  // A save first asks which bookings it affects, then saves.
  it.each(["previewing", "now"] as const)("stays open while its save runs (%s)", (step) => {
    saving[step] = true;
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Add block" }));
    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(cancel).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(cancel);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("keeps a block with no end among the current ones (#15103)", () => {
    const block = BASE_V2.config.availabilityBlocks[0]!;
    useConfigV2.mockReturnValue({
      data: {
        ...BASE_V2,
        config: {
          ...BASE_V2.config,
          availabilityBlocks: [
            { ...block, id: "over", startsOn: "2027-05-01", endsOn: "2027-06-09" },
            { ...block, id: "open", startsOn: "2027-05-01", endsOn: null },
          ],
        },
      },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    const past = screen.getByRole("list", { name: "Past" });
    expect(within(past).getAllByRole("listitem")).toHaveLength(1);
    expect(past).not.toHaveTextContent("Until I reopen it");
  });

  it("writes the dates of a block, its skipped dates and a clash out in words (#14451)", () => {
    renderPage();
    expect(screen.getByText("Tue, Jun 1, 2027 to Wed, Jun 30, 2027 · Mon")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Mon, Jun 14, 2027/ })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/2027-06/);
  });

  it("shows live table count for section blocks and restores inline excludedDates", async () => {
    renderPage();
    expect(screen.getByText("Patio · 2 tables")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Restore Mon, Jun 14, 2027" }));
    await waitFor(() => expect(saveConfig).toHaveBeenCalledTimes(1));
    expect(saveConfig.mock.calls[0]?.[0]?.body.changes.upsert.availabilityBlocks[0]).toMatchObject({
      id: "blk-patio",
      excludedDates: [],
    });
  });

  it("waits for the list to catch up before it takes another inline change (#14967)", async () => {
    const { rerender } = renderPage();
    const restore = () => screen.getByRole("button", { name: "Restore Mon, Jun 14, 2027" });
    fireEvent.click(restore());
    // The save answered, and the list on screen is still the one from before it.
    await waitFor(() => expect(screen.getByText("Block saved")).toBeInTheDocument());
    fireEvent.click(restore());
    expect(saveConfig).toHaveBeenCalledTimes(1);
    expect(restore()).toHaveAttribute("aria-disabled", "true");

    useConfigV2.mockReturnValue({
      data: { ...BASE_V2, version: 8 },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    rerender(page());
    expect(restore()).not.toHaveAttribute("aria-disabled");
    fireEvent.click(restore());
    await waitFor(() => expect(saveConfig).toHaveBeenCalledTimes(2));
    expect(saveConfig.mock.calls[1]?.[0]?.body.expectedVersion).toBe(8);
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

  it("moves the end along when the start passes it (#14502)", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Add block" }));
    fireEvent.change(screen.getByLabelText("Starts on"), { target: { value: "2027-08-02" } });
    expect(screen.getByLabelText("Ends on")).toHaveValue("2027-08-02");
  });

  it("leaves a date skipped when it is skipped again (#14506)", async () => {
    renderPage();
    fireEvent.change(screen.getByLabelText("Skip date"), { target: { value: "2027-06-14" } });
    fireEvent.click(screen.getByRole("button", { name: "Skip date" }));
    await waitFor(() => expect(screen.getByLabelText("Skip date")).toHaveValue(""));
    expect(saveConfig).not.toHaveBeenCalled();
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
    expect(screen.getByText(/Overlaps Tue, Jun 1, 2027 to Wed, Jun 30, 2027/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit existing block" })).toBeInTheDocument();
  });

  it("sends one save when an inline action is tapped again while it runs (#14967)", () => {
    useConfigV2.mockReturnValue({
      data: {
        ...BASE_V2,
        config: {
          ...BASE_V2.config,
          availabilityBlocks: [
            ...BASE_V2.config.availabilityBlocks,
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
    saving.reopening = true;
    saving.config = true;
    try {
      renderPage();
      const resume = screen.getByRole("button", { name: "Resume online" });
      const restore = screen.getByRole("button", { name: "Restore Mon, Jun 14, 2027" });
      fireEvent.change(screen.getByLabelText("Skip date"), { target: { value: "2027-06-21" } });
      const skip = screen.getByRole("button", { name: "Skip date" });
      for (const button of [resume, restore, skip]) {
        expect(button).toHaveAttribute("aria-disabled", "true");
        fireEvent.click(button);
      }
      expect(reopenClosure).not.toHaveBeenCalled();
      expect(saveConfig).not.toHaveBeenCalled();
    } finally {
      saving.reopening = false;
      saving.config = false;
    }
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

  it("saves an edit as a new block that replaces the one it was opened from (#14259)", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Ends on"), { target: { value: "2027-06-20" } });
    fireEvent.click(screen.getByRole("button", { name: "Save block" }));

    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(1));
    const replacing = {
      upsertExceptions: [],
      removeExceptions: [],
      upsertBlocks: [],
      removeBlocks: ["blk-patio"],
      replaces: { kind: "block", block: BASE_V2.config.availabilityBlocks[0] },
    };
    expect(previewImpact.mock.calls[0]?.[0]?.alongside).toEqual(replacing);
    const { body } = createClosure.mock.calls[0]![0];
    expect(body.alongside).toEqual(replacing);
    expect(body.target.block).toMatchObject({ endsOn: "2027-06-20" });
    // The server refuses an id it already holds.
    expect(body.target.block.id).not.toBe("blk-patio");
  });

  it("closes every date when tonight's closure is extended (#14834)", async () => {
    const tonight = {
      id: "blk-tonight",
      targetKind: "venue" as const,
      startsOn: "2027-06-10",
      endsOn: "2027-06-10",
      repeatWeekdays: [],
      excludedDates: [],
      window: { version: 1 as const, from: 1260, to: 2880 },
      source: "tonight" as const,
      expiresAt: "2027-06-11T03:00:00.000Z",
    };
    useConfigV2.mockReturnValue({
      data: { ...BASE_V2, config: { ...BASE_V2.config, availabilityBlocks: [tonight] } },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Ends on"), { target: { value: "2027-06-13" } });
    fireEvent.click(screen.getByRole("button", { name: "Save block" }));

    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(1));
    const { block } = createClosure.mock.calls[0]![0].body.target;
    expect(block).toMatchObject({ endsOn: "2027-06-13", source: "manual" });
    expect(block.expiresAt).toBeUndefined();
  });

  it("edits a closure that runs until close without changing its hours (#14354)", async () => {
    const window = { version: 1 as const, from: 1020, to: 2880 };
    const block = { ...BASE_V2.config.availabilityBlocks[0]!, window };
    useConfigV2.mockReturnValue({
      data: { ...BASE_V2, config: { ...BASE_V2.config, availabilityBlocks: [block] } },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByText("17:00–close")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("checkbox", { name: "Until close" })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Save block" }));

    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(1));
    expect(createClosure.mock.calls[0]![0].body.target.block.window).toEqual(window);
  });

  it("keeps hours that end after midnight, and lets an until-close block end earlier", async () => {
    const block = {
      ...BASE_V2.config.availabilityBlocks[0]!,
      window: { version: 1 as const, from: 1020, to: 1500 },
    };
    useConfigV2.mockReturnValue({
      data: { ...BASE_V2, config: { ...BASE_V2.config, availabilityBlocks: [block] } },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const until = screen.getByRole("checkbox", { name: "Until close" });
    fireEvent.click(until);
    expect(screen.queryByLabelText("To")).not.toBeInTheDocument();
    fireEvent.click(until);
    expect(screen.getByLabelText("To")).toHaveValue("25:00");
    fireEvent.click(screen.getByRole("button", { name: "Save block" }));

    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(1));
    expect(createClosure.mock.calls[0]![0].body.target.block.window.to).toBe(1500);
  });

  it("asks whether to tell the guests of the dates a shorter block gives back (#14259)", async () => {
    previewImpact.mockResolvedValue({
      reservations: 0,
      covers: 0,
      depositsHeld: 0,
      groups: [],
      givenBack: { guests: 3 },
    } satisfies ClosureImpact);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Ends on"), { target: { value: "2027-06-20" } });
    fireEvent.click(screen.getByRole("button", { name: "Save block" }));

    await screen.findByRole("checkbox", { name: /3/ });
    // Step 2 mounts twice as it opens; a click on the first copy goes nowhere.
    await waitFor(() => {
      const box = screen.getByRole("checkbox");
      if (!(box as HTMLInputElement).checked) fireEvent.click(box);
      expect(screen.getByRole("checkbox")).toBeChecked();
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(1));
    expect(createClosure.mock.calls[0]![0].body.tellGivenBackGuests).toBe(true);
  });

  it("previews an edit that turns a block into a channel pause (#14263)", async () => {
    const block = {
      ...BASE_V2.config.availabilityBlocks[0]!,
      targetKind: "channel",
      channels: ["online"],
    };
    useConfigV2.mockReturnValue({
      data: { ...BASE_V2, config: { ...BASE_V2.config, availabilityBlocks: [block] } },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Save block" }));
    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(1));
    expect(previewImpact).toHaveBeenCalledTimes(1);
  });

  it("asks before reopening a block, and tells its cancelled guests by default (#14260)", async () => {
    useClosureSummariesMock.mockReturnValue({
      data: [
        {
          ruleId: "blk-patio",
          cancelled: 2,
          upcomingCancelled: 2,
          unreachable: 0,
          refundPending: 0,
          refundFailed: 0,
        },
      ],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Lift block" }));
    expect(reopenClosure).not.toHaveBeenCalled();

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("checkbox", { name: /2/ })).toBeChecked();
    fireEvent.click(within(dialog).getByRole("button", { name: /reopen/i }));
    await waitFor(() =>
      expect(reopenClosure).toHaveBeenCalledWith(
        expect.objectContaining({ ruleId: "blk-patio", tellCancelledGuests: true })
      )
    );
  });

  it("reuses the same idempotencyKey when retrying the same failed block create and rotates on edit", async () => {
    createClosure
      .mockRejectedValueOnce(new Error("timeout"))
      .mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValueOnce({});
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Add block" }));
    fireEvent.change(screen.getByLabelText("Starts on"), { target: { value: "2027-06-20" } });
    fireEvent.change(screen.getByLabelText("Ends on"), { target: { value: "2027-06-20" } });
    fireEvent.click(screen.getByRole("button", { name: "Save block" }));

    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(1));
    await screen.findByRole("alert");

    fireEvent.click(screen.getByRole("button", { name: "Save block" }));
    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(2));
    const firstKey = createClosure.mock.calls[0]?.[0]?.idempotencyKey;
    expect(typeof firstKey).toBe("string");
    expect(firstKey.length).toBeGreaterThan(0);
    expect(createClosure.mock.calls[1]?.[0]?.idempotencyKey).toBe(firstKey);

    fireEvent.change(screen.getByLabelText("Ends on"), { target: { value: "2027-06-21" } });
    fireEvent.click(screen.getByRole("button", { name: "Save block" }));
    await waitFor(() => expect(createClosure).toHaveBeenCalledTimes(3));
    const rotatedKey = createClosure.mock.calls[2]?.[0]?.idempotencyKey;
    expect(typeof rotatedKey).toBe("string");
    expect(rotatedKey).not.toBe(firstKey);
  });

  it("keeps the open form when a refresh fails (#14947)", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Add block" }));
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
      error: { category: "badRequest", problemDetails: { detail: "Blocks service unavailable." } },
      refetch,
    });
    renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Could not load availability configuration."
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Blocks service unavailable.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "restoring a skipped date",
      () => screen.getByRole("button", { name: /^Restore / }),
      saveConfig,
    ],
    ["saving a block", null, createClosure],
  ] as const)("writes a clash the server finds in words when %s (#14451)", async (_, open, api) => {
    api.mockRejectedValue({
      problemDetails: {
        status: 422,
        code: "invalid-config",
        issues: [
          {
            code: "block_conflict",
            message: "Overlaps another block on the same target starting 2027-06-14.",
            blockIds: open ? ["blk-patio", "blk-late"] : ["blk-late", "blk-new"],
          },
        ],
      },
    });
    const late = {
      ...BASE_V2.config.availabilityBlocks[0]!,
      id: "blk-late",
      startsOn: "2027-07-20",
      endsOn: "2027-07-20",
      repeatWeekdays: [],
      excludedDates: [],
    };
    const availabilityBlocks = [...BASE_V2.config.availabilityBlocks, late];
    useConfigV2.mockReturnValue({
      data: { ...BASE_V2, config: { ...BASE_V2.config, availabilityBlocks } },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    if (open) fireEvent.click(open());
    else {
      fireEvent.click(screen.getByRole("button", { name: "Add block" }));
      fireEvent.change(screen.getByLabelText("Starts on"), { target: { value: "2027-07-10" } });
      fireEvent.change(screen.getByLabelText("Ends on"), { target: { value: "2027-07-12" } });
      fireEvent.click(screen.getByRole("button", { name: "Save block" }));
    }
    expect(await screen.findByText(/^Overlaps Tue, Jul 20, 2027/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("starting 2027-06-14");
  });

  it("shows conflictRefresh and a Reload button on server-side 422 block_conflict with unknown id", async () => {
    const refetch = vi.fn();
    useConfigV2.mockReturnValue({ data: BASE_V2, isLoading: false, error: null, refetch });
    createClosure.mockRejectedValue({
      problemDetails: {
        status: 422,
        code: "invalid-config",
        issues: [
          {
            code: "block_conflict",
            message: "Overlaps a newer block.",
            blockIds: ["blk-new", "blk-remote-unknown"],
          },
        ],
      },
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Add block" }));
    fireEvent.change(screen.getByLabelText("Starts on"), { target: { value: "2027-07-10" } });
    fireEvent.change(screen.getByLabelText("Ends on"), { target: { value: "2027-07-12" } });
    fireEvent.click(screen.getByRole("button", { name: "Save block" }));

    expect(
      await screen.findByText(
        "Another change conflicts with these dates. Refresh to review and resolve it."
      )
    ).toBeInTheDocument();
    expect(screen.getByText("Block conflict")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("uses a non-conflict title for non-422 drawer errors", async () => {
    createClosure.mockRejectedValue({
      category: "badRequest",
      problemDetails: { detail: "Unexpected block save error." },
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Add block" }));
    fireEvent.change(screen.getByLabelText("Starts on"), { target: { value: "2027-07-10" } });
    fireEvent.change(screen.getByLabelText("Ends on"), { target: { value: "2027-07-12" } });
    fireEvent.click(screen.getByRole("button", { name: "Save block" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't save");
    expect(alert).toHaveTextContent("Unexpected block save error.");
    expect(alert).not.toHaveTextContent("Block conflict");
  });

  it("catches retryRefunds rejections and surfaces an error alert", async () => {
    useClosureSummariesMock.mockReturnValue({
      data: [{ ruleId: "blk-patio", unreachable: 0, refundPending: 1, refundFailed: 0 }],
      isLoading: false,
      error: null,
    });
    retryRefunds.mockRejectedValue({
      category: "badRequest",
      problemDetails: { detail: "Refund retry failed." },
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Retry refunds" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't save");
    expect(alert).toHaveTextContent("Refund retry failed.");
  });
});
