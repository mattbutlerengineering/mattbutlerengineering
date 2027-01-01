import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { RialtoLocaleProvider, ToastProvider } from "@mattbutlerengineering/rialto";
import { CommandPalette, parseQuickCommand } from "./CommandPalette.js";

const mockApi = {
  reservations: { list: vi.fn() },
  tables: { list: vi.fn(), changeStatus: vi.fn(), stepStatusBack: vi.fn() },
  waitlist: { list: vi.fn() },
  availability: { getConfigV2: vi.fn(), setTonight: vi.fn() },
  menus: { list: vi.fn(), getById: vi.fn(), updateItem: vi.fn() },
};

const mockVenue = {
  id: "v1",
  name: "Test Bistro",
  ianaTimezone: "America/New_York",
};

vi.mock("../hooks/useApiClient.js", () => ({
  useApiClient: () => mockApi,
}));

vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenue: mockVenue }),
}));

function renderPalette() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onOpenChange = vi.fn();
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <RialtoLocaleProvider locale="en-US">
        <ToastProvider>
          <MemoryRouter>
            <CommandPalette
              open
              onOpenChange={onOpenChange}
              items={[{ id: "nav-dashboard", label: "Dashboard", group: "Navigation" }]}
              groups={["Actions", "Navigation"]}
            />
          </MemoryRouter>
        </ToastProvider>
      </RialtoLocaleProvider>
    </QueryClientProvider>
  );
  return { ...utils, queryClient, onOpenChange };
}

describe("parseQuickCommand (#12945)", () => {
  it("parses tonight, pause online <mins>, clean <tableName>, and 86 <item>", () => {
    expect(parseQuickCommand("tonight")).toEqual({ kind: "tonight" });
    expect(parseQuickCommand(" /TONIGHT ")).toEqual({ kind: "tonight" });

    expect(parseQuickCommand("pause online 30")).toEqual({ kind: "pauseOnline", minutes: 30 });
    expect(parseQuickCommand("pause online 45m")).toEqual({ kind: "pauseOnline", minutes: 45 });
    expect(parseQuickCommand("/pause online 15 mins")).toEqual({
      kind: "pauseOnline",
      minutes: 15,
    });
    expect(parseQuickCommand("pause online 60 minutes")).toEqual({
      kind: "pauseOnline",
      minutes: 60,
    });

    expect(parseQuickCommand("clean T4")).toEqual({ kind: "cleanTable", tableRef: "T4" });
    expect(parseQuickCommand("/clean Booth 2")).toEqual({
      kind: "cleanTable",
      tableRef: "Booth 2",
    });

    expect(parseQuickCommand("86 ribeye")).toEqual({ kind: "eightySixItem", itemRef: "ribeye" });
    expect(parseQuickCommand("/86 Caesar Salad")).toEqual({
      kind: "eightySixItem",
      itemRef: "Caesar Salad",
    });
  });

  it("rejects out-of-range durations, empty arguments, and free-text queries", () => {
    expect(parseQuickCommand("pause online 0")).toBeNull();
    expect(parseQuickCommand("pause online 9999")).toBeNull();
    expect(parseQuickCommand("pause online soon")).toBeNull();
    expect(parseQuickCommand("clean")).toBeNull();
    expect(parseQuickCommand("clean   ")).toBeNull();
    expect(parseQuickCommand("86")).toBeNull();
    expect(parseQuickCommand("how is tonight going?")).toBeNull();
  });
});

describe("CommandPalette deterministic Tier 0 quick commands (#12945)", () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    Element.prototype.scrollIntoView = vi.fn();
    fetchSpy = vi.spyOn(globalThis, "fetch");
    mockApi.reservations.list.mockResolvedValue({
      data: [
        { id: "r1", partySize: 4, status: "CONFIRMED", startTime: "2026-12-20T23:00:00Z" },
        { id: "r2", partySize: 2, status: "PENDING", startTime: "2026-12-20T23:30:00Z" },
      ],
    });
    mockApi.tables.list.mockResolvedValue({
      data: [
        { id: "t1", name: "T1", tableNumber: "1", status: "AVAILABLE", capacity: 4 },
        { id: "t4", name: "T4", tableNumber: "4", status: "DIRTY", capacity: 4 },
      ],
    });
    mockApi.tables.changeStatus.mockResolvedValue({
      table: { id: "t4", name: "T4", status: "READY" },
    });
    mockApi.waitlist.list.mockResolvedValue([
      { id: "w1", guestName: "Grace", partySize: 3, status: "waiting", position: 1 },
    ]);
    mockApi.availability.getConfigV2.mockResolvedValue({
      version: 7,
      config: {
        venueServices: [],
        weeklySchedules: [],
        weeklyScheduleServices: [],
        dateExceptions: [],
        availabilityBlocks: [],
        availabilityBlockTables: [],
      },
    });
    mockApi.availability.setTonight.mockResolvedValue({ serviceDate: "2026-12-20" });
    mockApi.menus.list.mockResolvedValue([{ id: "m1", name: "Dinner", status: "ACTIVE" }]);
    mockApi.menus.getById.mockResolvedValue({
      id: "m1",
      name: "Dinner",
      status: "ACTIVE",
      sections: [
        {
          id: "s1",
          name: "Mains",
          items: [
            { id: "i1", name: "Ribeye", status: "AVAILABLE", priceCents: 4800 },
            { id: "i2", name: "Secret Soup", status: "HIDDEN", priceCents: 1200 },
          ],
        },
      ],
    });
    mockApi.menus.updateItem.mockResolvedValue({ id: "i1", name: "Ribeye", status: "SOLD_OUT" });
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it("executes 'tonight' locally without calling /api/gen/agent and displays the overview card", async () => {
    const user = userEvent.setup();
    renderPalette();

    const input = screen.getByRole("combobox");
    await user.type(input, "tonight");
    const option = await screen.findByRole("option", { name: /tonight/i });
    await user.click(option);

    // No `waitFor`: a local command is a chain of promises, so its call has landed when the click
    // resolves, and any delay fails here. A wall-clock budget measured the runner's load (#13823).
    expect(mockApi.reservations.list).toHaveBeenCalledTimes(1);
    expect(mockApi.tables.list).toHaveBeenCalledTimes(1);
    expect(mockApi.waitlist.list).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Renders tonight's key metrics (6 covers, 2 bookings, 1 open table, 1 waiting)
    const summaryDialog = await screen.findByRole("dialog", { name: /tonight's service/i });
    expect(summaryDialog).toHaveTextContent(/6/);
    expect(summaryDialog).toHaveTextContent(/2/);
  });

  it("keeps finished parties in tonight's covers and bookings (#15274)", async () => {
    const row = (id: string, partySize: number, status: string) => ({
      id,
      partySize,
      status,
      startTime: "2026-12-20T23:00:00Z",
    });
    mockApi.reservations.list
      .mockResolvedValueOnce({
        data: [row("r1", 8, "COMPLETED"), row("r2", 5, "CANCELLED")],
        pagination: { hasNext: true },
      })
      .mockResolvedValueOnce({
        data: [row("r3", 3, "CONFIRMED"), row("r4", 7, "NO_SHOW")],
      });
    const user = userEvent.setup();
    renderPalette();

    await user.type(screen.getByRole("combobox"), "tonight");
    await user.click(await screen.findByRole("option", { name: /tonight/i }));

    const dialog = await screen.findByRole("dialog", { name: /tonight's service/i });
    expect(dialog).toHaveTextContent(/Covers\s*11/);
    expect(dialog).toHaveTextContent(/Bookings\s*2/);
  });

  it("does not count a table staff have blocked as open", async () => {
    mockApi.tables.list.mockResolvedValue({
      data: ["t1", "t2", "t3"].map((id) => ({ id, name: id, status: "AVAILABLE", capacity: 4 })),
    });
    mockApi.availability.getConfigV2.mockResolvedValue({
      version: 7,
      config: {
        venueServices: [],
        weeklySchedules: [],
        weeklyScheduleServices: [],
        dateExceptions: [],
        availabilityBlocks: [
          {
            id: "blk-1",
            targetKind: "table",
            tableIds: ["t2"],
            startsOn: "2020-01-01",
            endsOn: null,
            repeatWeekdays: [],
            excludedDates: [],
            window: null,
            source: "manual",
          },
        ],
        availabilityBlockTables: [],
      },
    });
    const user = userEvent.setup();
    renderPalette();

    await user.type(screen.getByRole("combobox"), "tonight");
    await user.click(await screen.findByRole("option", { name: /tonight/i }));

    const dialog = await screen.findByRole("dialog", { name: /tonight's service/i });
    expect(dialog).toHaveTextContent("Open tables2");
  });

  it("shows an unknown figure, never 0, for a read that failed (#14460)", async () => {
    mockApi.reservations.list.mockRejectedValue(new Error("offline"));
    const user = userEvent.setup();
    renderPalette();

    await user.type(screen.getByRole("combobox"), "tonight");
    await user.click(await screen.findByRole("option", { name: /tonight/i }));

    const dialog = await screen.findByRole("dialog", { name: /tonight's service/i });
    expect(within(dialog).getByLabelText("Covers, unavailable")).toHaveTextContent("—");
    expect(within(dialog).getByLabelText("Bookings, unavailable")).toHaveTextContent("—");
    // The reads that worked still show their figure.
    expect(dialog).toHaveTextContent("Open tables1");
    expect(dialog).toHaveTextContent("Waiting1");
  });

  it("executes 'clean T4' locally with no delay and without calling /api/gen/agent and confirms via toast", async () => {
    const user = userEvent.setup();
    renderPalette();

    await user.type(screen.getByRole("combobox"), "clean T4");
    const option = await screen.findByRole("option", { name: /clean T4/i });
    await user.click(option);

    expect(mockApi.tables.changeStatus).toHaveBeenCalledWith("t4", "READY");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await screen.findByText(/Table T4 marked ready/i)).toBeInTheDocument();
  });

  async function cleanT4(user: ReturnType<typeof userEvent.setup>) {
    await user.type(screen.getByRole("combobox"), "clean T4");
    await user.click(await screen.findByRole("option", { name: /clean T4/i }));
  }

  const tableT4 = (status: string) => ({
    data: [{ id: "t4", name: "T4", tableNumber: "4", status, capacity: 4 }],
  });

  it("takes a dirty table through READY to AVAILABLE", async () => {
    const user = userEvent.setup();
    renderPalette();

    await cleanT4(user);

    expect(await screen.findByText(/Table T4 marked ready/i)).toBeInTheDocument();
    expect(mockApi.tables.changeStatus.mock.calls).toEqual([
      ["t4", "READY"],
      ["t4", "AVAILABLE"],
    ]);
  });

  it("offers to take the change back (ADR-099)", async () => {
    mockApi.tables.changeStatus.mockResolvedValue({
      table: { id: "t4", status: "AVAILABLE" },
      stepBack: { status: "READY", forMs: 300_000 },
    });
    const user = userEvent.setup();
    renderPalette();

    await cleanT4(user);
    expect(await screen.findByText(/Table T4 marked ready/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo" }));

    await waitFor(() => expect(mockApi.tables.stepStatusBack).toHaveBeenCalledWith("t4", "READY"));
  });

  it("finishes the AVAILABLE write on a retry after it failed", async () => {
    mockApi.tables.changeStatus
      .mockResolvedValueOnce({ table: { id: "t4", status: "READY" } })
      .mockRejectedValueOnce(new Error("boom"));
    const user = userEvent.setup();
    renderPalette();

    await cleanT4(user);
    expect(await screen.findByText(/something went wrong/i)).toBeInTheDocument();
    expect(screen.queryByText(/Table T4 marked ready/i)).not.toBeInTheDocument();

    // The first write landed, so the retry finds the table READY.
    mockApi.tables.list.mockResolvedValue(tableT4("READY"));
    mockApi.tables.changeStatus.mockClear();
    await user.clear(screen.getByRole("combobox"));
    await cleanT4(user);

    expect(await screen.findByText(/Table T4 marked ready/i)).toBeInTheDocument();
    expect(mockApi.tables.changeStatus.mock.calls).toEqual([["t4", "AVAILABLE"]]);
  });

  it("reads the tables again when the change fails (#14731)", async () => {
    mockApi.tables.changeStatus.mockRejectedValueOnce(new Error("boom"));
    const user = userEvent.setup();
    const { queryClient } = renderPalette();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    await cleanT4(user);
    expect(await screen.findByText(/something went wrong/i)).toBeInTheDocument();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["tables"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["reservations"] });
  });

  it("writes nothing when the table is already available", async () => {
    mockApi.tables.list.mockResolvedValue(tableT4("AVAILABLE"));
    const user = userEvent.setup();
    renderPalette();

    await cleanT4(user);

    expect(await screen.findByText(/Table T4 marked ready/i)).toBeInTheDocument();
    expect(mockApi.tables.changeStatus).not.toHaveBeenCalled();
  });

  it("tells the host what to do when the table to clean is occupied (ADR-044)", async () => {
    mockApi.tables.list.mockResolvedValue({
      data: [{ id: "t4", name: "T4", tableNumber: "4", status: "OCCUPIED", capacity: 4 }],
    });
    const user = userEvent.setup();
    renderPalette();

    await user.type(screen.getByRole("combobox"), "clean T4");
    await user.click(await screen.findByRole("option", { name: /clean T4/i }));

    expect(await screen.findByText(/T4 is occupied.*Mark needs bussing/i)).toBeInTheDocument();
    expect(mockApi.tables.changeStatus).not.toHaveBeenCalled();
  });

  it("matches a lettered table number case-insensitively, the same as a table name", async () => {
    mockApi.tables.list.mockResolvedValue({
      data: [{ id: "tb1", name: "Patio B1", tableNumber: "B1", status: "DIRTY", capacity: 2 }],
    });
    const user = userEvent.setup();
    renderPalette();

    await user.type(screen.getByRole("combobox"), "clean b1");
    await user.click(await screen.findByRole("option", { name: /clean b1/i }));

    expect(mockApi.tables.changeStatus).toHaveBeenCalledWith("tb1", "READY");
  });

  it("fails closed when 'clean Unknown' does not match a venue table with actionable next step", async () => {
    const user = userEvent.setup();
    renderPalette();

    await user.type(screen.getByRole("combobox"), "clean Patio99");
    await user.click(await screen.findByRole("option", { name: /clean Patio99/i }));

    expect(await screen.findByText(/Check Floor plans/i)).toBeInTheDocument();
    expect(mockApi.tables.changeStatus).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("executes '86 ribeye' locally with no delay and confirms via toast", async () => {
    const user = userEvent.setup();
    renderPalette();

    await user.type(screen.getByRole("combobox"), "86 ribeye");
    const option = await screen.findByRole("option", { name: /86 ribeye/i });
    await user.click(option);

    expect(mockApi.menus.updateItem).toHaveBeenCalledWith("v1", "m1", "s1", "i1", {
      status: "SOLD_OUT",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await screen.findByText(/Marked Ribeye sold out/i)).toBeInTheDocument();
  });

  it("finds a dish typed without its accents (#14666)", async () => {
    const user = userEvent.setup();
    const items = [{ id: "i9", name: "Crème brûlée", status: "AVAILABLE", priceCents: 900 }];
    mockApi.menus.getById.mockResolvedValue({
      id: "m1",
      name: "Dinner",
      status: "ACTIVE",
      sections: [{ id: "s1", name: "Desserts", items }],
    });
    renderPalette();

    await user.type(screen.getByRole("combobox"), "86 creme brulee");
    await user.click(await screen.findByRole("option", { name: /86 creme brulee/i }));

    await waitFor(() =>
      expect(mockApi.menus.updateItem).toHaveBeenCalledWith("v1", "m1", "s1", "i9", {
        status: "SOLD_OUT",
      })
    );
  });

  it("takes the dish typed exactly when another differs only by accents (#14666)", async () => {
    const user = userEvent.setup();
    const items = [
      { id: "i1", name: "Rose", status: "AVAILABLE", priceCents: 900 },
      { id: "i2", name: "Rosé", status: "AVAILABLE", priceCents: 1200 },
    ];
    mockApi.menus.getById.mockResolvedValue({
      id: "m1",
      name: "Dinner",
      status: "ACTIVE",
      sections: [{ id: "s1", name: "Drinks", items }],
    });
    renderPalette();

    await user.type(screen.getByRole("combobox"), "86 rosé");
    await user.click(await screen.findByRole("option", { name: /86 rosé/i }));

    await waitFor(() =>
      expect(mockApi.menus.updateItem).toHaveBeenCalledWith("v1", "m1", "s1", "i2", {
        status: "SOLD_OUT",
      })
    );
  });

  it("finds a table typed without its accents (#14666)", async () => {
    const user = userEvent.setup();
    mockApi.tables.list.mockResolvedValue({
      data: [{ id: "t9", name: "Balcón", tableNumber: null, status: "READY" }],
    });
    renderPalette();

    await user.type(screen.getByRole("combobox"), "clean balcon");
    await user.click(await screen.findByRole("option", { name: /clean balcon/i }));

    await waitFor(() =>
      expect(mockApi.tables.changeStatus).toHaveBeenCalledWith("t9", "AVAILABLE")
    );
  });

  describe("a dish on more than one menu (#14732)", () => {
    const ribeye = (id: string, status = "AVAILABLE") => ({
      id,
      name: "Ribeye",
      status,
      priceCents: 4800,
    });
    const serve = (menus: Record<string, ReturnType<typeof ribeye>[]>) => {
      const statusOf = (id: string) => (id === "draft" ? "DRAFT" : "ACTIVE");
      mockApi.menus.list.mockResolvedValue(
        Object.keys(menus).map((id) => ({ id, name: id, status: statusOf(id) }))
      );
      mockApi.menus.getById.mockImplementation(async (_venue: string, id: string) => ({
        id,
        name: id,
        status: statusOf(id),
        sections: [{ id: `${id}-mains`, name: "Mains", items: menus[id] }],
      }));
    };
    const run = async () => {
      const user = userEvent.setup();
      const utils = renderPalette();
      await user.type(screen.getByRole("combobox"), "86 ribeye");
      await user.click(await screen.findByRole("option", { name: /86 ribeye/i }));
      return utils;
    };
    const SOLD_OUT = { status: "SOLD_OUT" };

    it("marks it sold out on every menu that shows it", async () => {
      serve({
        lunch: [ribeye("i1")],
        dinner: [ribeye("i2")],
        archive: [ribeye("i3", "HIDDEN")],
      });
      await run();

      expect(await screen.findByText("Marked Ribeye sold out on 2 menus.")).toBeInTheDocument();
      expect(mockApi.menus.updateItem.mock.calls).toEqual([
        ["v1", "lunch", "lunch-mains", "i1", SOLD_OUT],
        ["v1", "dinner", "dinner-mains", "i2", SOLD_OUT],
      ]);
    });

    it("leaves a draft menu alone when a live menu has the dish", async () => {
      serve({ draft: [ribeye("i1"), ribeye("i2")], dinner: [ribeye("i3")] });
      await run();

      expect(await screen.findByText("Marked Ribeye sold out.")).toBeInTheDocument();
      expect(mockApi.menus.updateItem.mock.calls).toEqual([
        ["v1", "dinner", "dinner-mains", "i3", SOLD_OUT],
      ]);
    });

    it("takes the live dish spelled with accents over a draft typed exactly (#14744)", async () => {
      serve({
        draft: [{ ...ribeye("i1"), name: "Ribeye" }],
        dinner: [{ ...ribeye("i2"), name: "Ribéye" }],
      });
      await run();

      expect(await screen.findByText("Marked Ribéye sold out.")).toBeInTheDocument();
      expect(mockApi.menus.updateItem.mock.calls).toEqual([
        ["v1", "dinner", "dinner-mains", "i2", SOLD_OUT],
      ]);
    });

    it("still asks when one menu has two dishes of that name", async () => {
      serve({ lunch: [ribeye("i1")], dinner: [ribeye("i2"), ribeye("i3")] });
      await run();

      expect(await screen.findByText(/More than one menu item matches/)).toBeInTheDocument();
      expect(mockApi.menus.updateItem).not.toHaveBeenCalled();
    });

    it("reads the menus again when only the first menu could be changed", async () => {
      serve({ lunch: [ribeye("i1")], dinner: [ribeye("i2")] });
      mockApi.menus.updateItem
        .mockResolvedValueOnce(ribeye("i1", "SOLD_OUT"))
        .mockRejectedValueOnce(new Error("boom"));
      const { queryClient } = renderPalette();
      const invalidate = vi.spyOn(queryClient, "invalidateQueries");
      const user = userEvent.setup();
      await user.type(screen.getByRole("combobox"), "86 ribeye");
      await user.click(await screen.findByRole("option", { name: /86 ribeye/i }));

      expect(await screen.findByText(/something went wrong/i)).toBeInTheDocument();
      expect(screen.queryByText(/Marked Ribeye/)).not.toBeInTheDocument();
      expect(invalidate).toHaveBeenCalled();
    });
  });

  it("refuses hidden menu items when running '86 Secret Soup' without mutating and names next step", async () => {
    const user = userEvent.setup();
    renderPalette();

    await user.type(screen.getByRole("combobox"), "86 Secret Soup");
    await user.click(await screen.findByRole("option", { name: /86 Secret Soup/i }));

    expect(await screen.findByText(/Unhide it on Menus/i)).toBeInTheDocument();
    expect(mockApi.menus.updateItem).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("opens a ready-to-confirm card for 'pause online 30' and sends an online-only pause_online change", async () => {
    const user = userEvent.setup();
    renderPalette();

    await user.type(screen.getByRole("combobox"), "pause online 30");
    await user.click(await screen.findByRole("option", { name: /pause online 30/i }));

    const confirmBtn = await screen.findByRole("button", { name: /confirm/i });
    expect(mockApi.availability.setTonight).not.toHaveBeenCalled();

    await user.click(confirmBtn);

    expect(mockApi.availability.setTonight).toHaveBeenCalledWith(
      "v1",
      expect.objectContaining({
        expectedVersion: 7,
        change: expect.objectContaining({ type: "pause_online" }),
      })
    );
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await screen.findByText(/Online booking paused for 30 min/i)).toBeInTheDocument();
  });

  it("computes ADR-029 service-day minutes (+1440) past midnight during a late-night service", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      // 2026-12-21 00:30 America/New_York (EST, UTC-5) -> 05:30 UTC
      vi.setSystemTime(new Date("2026-12-21T05:30:00.000Z"));
      mockApi.availability.getConfigV2.mockResolvedValue({
        version: 7,
        config: {
          venueServices: [{ id: "svc-dinner", name: "Dinner", position: 0 }],
          weeklySchedules: [{ id: "sch-1", name: "Regular", isDefault: true }],
          weeklyScheduleServices: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
            id: `ss-${weekday}`,
            weeklyScheduleId: "sch-1",
            venueServiceId: "svc-dinner",
            weekday,
            opensAt: 1020,
            lastSeatingAt: 1500,
            closesAt: 1560, // 02:00 next day
            seating: { version: 1, interval: 15 },
            bookingTypes: ["online", "phone"],
          })),
          dateExceptions: [],
          availabilityBlocks: [],
          availabilityBlockTables: [],
        },
      });

      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderPalette();

      await user.type(screen.getByRole("combobox"), "pause online 30");
      await user.click(await screen.findByRole("option", { name: /pause online 30/i }));
      await user.click(await screen.findByRole("button", { name: /confirm/i }));

      await waitFor(() => {
        expect(mockApi.availability.setTonight).toHaveBeenCalledWith(
          "v1",
          expect.objectContaining({
            change: { type: "pause_online", from: 1470, to: 1500 },
          })
        );
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["/tonight", /tonight/i],
    ["pause online 45m", /pause online 45 min/i],
    ["/pause online 15 mins", /pause online 15 min/i],
    ["pause online 60 minutes", /pause online 60 min/i],
    ["/clean T4", /clean T4/i],
    ["/86 ribeye", /86 ribeye/i],
    ["clean  T4", /clean T4/i],
  ])(
    "surfaces and executes quick command '%s' without being filtered out",
    async (typed, label) => {
      const user = userEvent.setup();
      renderPalette();

      const input = screen.getByRole("combobox");
      await user.type(input, typed);

      expect(screen.queryByText(/no results/i)).not.toBeInTheDocument();
      const option = await screen.findByRole("option", { name: label });
      expect(option).toHaveAttribute("data-active", "true");

      await user.keyboard("{Enter}");

      if (typed.includes("tonight")) {
        await waitFor(() => expect(mockApi.reservations.list).toHaveBeenCalledTimes(1));
      } else if (typed.includes("pause")) {
        expect(await screen.findByRole("button", { name: /confirm/i })).toBeInTheDocument();
      } else if (typed.includes("clean")) {
        await waitFor(() =>
          expect(mockApi.tables.changeStatus).toHaveBeenCalledWith("t4", "READY")
        );
      } else if (typed.includes("86")) {
        await waitFor(() =>
          expect(mockApi.menus.updateItem).toHaveBeenCalledWith("v1", "m1", "s1", "i1", {
            status: "SOLD_OUT",
          })
        );
      }
    }
  );

  it("ignores Escape while pause confirmation is in flight and shows an assertive Alert on failure (ADR-057)", async () => {
    let rejectSave!: (err: Error) => void;
    mockApi.availability.setTonight.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectSave = reject;
        })
    );
    const user = userEvent.setup();
    renderPalette();

    await user.type(screen.getByRole("combobox"), "pause online 30");
    await user.click(await screen.findByRole("option", { name: /pause online 30/i }));
    await user.click(await screen.findByRole("button", { name: /confirm/i }));

    // While in flight, Escape must NOT dismiss the dialog.
    await waitFor(() => expect(mockApi.availability.setTonight).toHaveBeenCalledTimes(1));
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: /pause online bookings/i })).toBeInTheDocument();

    // When the mutation fails, dialog stays open and shows an assertive role="alert".
    rejectSave(new Error("boom"));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/something went wrong/i);
    expect(screen.getByRole("dialog", { name: /pause online bookings/i })).toBeInTheDocument();
  });
});
