import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { RialtoLocaleProvider } from "@mattbutlerengineering/rialto";
import { CommandPalette, parseQuickCommand } from "./CommandPalette.js";

const mockApi = {
  briefing: { list: vi.fn() },
  tables: { list: vi.fn(), updateStatus: vi.fn() },
  waitlist: { list: vi.fn() },
  availability: { getConfig: vi.fn(), setTonight: vi.fn() },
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
        <MemoryRouter>
          <CommandPalette
            open
            onOpenChange={onOpenChange}
            items={[{ id: "nav-dashboard", label: "Dashboard", group: "Navigation" }]}
            groups={["Actions", "Navigation"]}
          />
        </MemoryRouter>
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
    mockApi.briefing.list.mockResolvedValue([
      { id: "r1", partySize: 4, status: "CONFIRMED", startTime: "2026-12-20T23:00:00Z" },
      { id: "r2", partySize: 2, status: "PENDING", startTime: "2026-12-20T23:30:00Z" },
    ]);
    mockApi.tables.list.mockResolvedValue({
      data: [
        { id: "t1", name: "T1", tableNumber: "1", status: "AVAILABLE", capacity: 4 },
        { id: "t4", name: "T4", tableNumber: "4", status: "DIRTY", capacity: 4 },
      ],
    });
    mockApi.tables.updateStatus.mockResolvedValue({ id: "t4", name: "T4", status: "READY" });
    mockApi.waitlist.list.mockResolvedValue([
      { id: "w1", guestName: "Grace", partySize: 3, status: "waiting", position: 1 },
    ]);
    mockApi.availability.getConfig.mockResolvedValue({
      version: 7,
      config: {
        schedules: [],
        venueServices: [],
        scheduleServices: [],
        assignments: [],
        dateRules: [],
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
    const start = performance.now();
    await user.click(option);

    await waitFor(() => {
      expect(mockApi.briefing.list).toHaveBeenCalledTimes(1);
      expect(mockApi.tables.list).toHaveBeenCalledTimes(1);
      expect(mockApi.waitlist.list).toHaveBeenCalledTimes(1);
    });
    expect(performance.now() - start).toBeLessThan(300);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Renders tonight's key metrics (6 covers, 2 bookings, 1 open table, 1 waiting)
    const summaryDialog = await screen.findByRole("dialog", { name: /tonight's service/i });
    expect(summaryDialog).toHaveTextContent(/6/);
    expect(summaryDialog).toHaveTextContent(/2/);
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("executes 'clean T4' locally in <300ms without calling /api/gen/agent", async () => {
    const user = userEvent.setup();
    renderPalette();

    await user.type(screen.getByRole("combobox"), "clean T4");
    const option = await screen.findByRole("option", { name: /clean T4/i });
    const start = performance.now();
    await user.click(option);

    await waitFor(() => {
      expect(mockApi.tables.updateStatus).toHaveBeenCalledWith("t4", "READY");
    });
    expect(performance.now() - start).toBeLessThan(300);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent(/T4/i);
  });

  it("fails closed when 'clean Unknown' does not match a venue table", async () => {
    const user = userEvent.setup();
    renderPalette();

    await user.type(screen.getByRole("combobox"), "clean Patio99");
    await user.click(await screen.findByRole("option", { name: /clean Patio99/i }));

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(/not found/i);
    });
    expect(mockApi.tables.updateStatus).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("executes '86 ribeye' locally in <300ms", async () => {
    const user = userEvent.setup();
    renderPalette();

    await user.type(screen.getByRole("combobox"), "86 ribeye");
    const option = await screen.findByRole("option", { name: /86 ribeye/i });
    const start = performance.now();
    await user.click(option);

    await waitFor(() => {
      expect(mockApi.menus.updateItem).toHaveBeenCalledWith("v1", "m1", "s1", "i1", {
        status: "SOLD_OUT",
      });
    });
    expect(performance.now() - start).toBeLessThan(300);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent(/Ribeye/i);
  });

  it("refuses hidden menu items when running '86 Secret Soup' without mutating", async () => {
    const user = userEvent.setup();
    renderPalette();

    await user.type(screen.getByRole("combobox"), "86 Secret Soup");
    await user.click(await screen.findByRole("option", { name: /86 Secret Soup/i }));

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(/hidden/i);
    });
    expect(mockApi.menus.updateItem).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("opens a ready-to-confirm card for 'pause online 30' and executes directly on Confirm without calling /api/gen/agent", async () => {
    const user = userEvent.setup();
    renderPalette();

    await user.type(screen.getByRole("combobox"), "pause online 30");
    await user.click(await screen.findByRole("option", { name: /pause online 30/i }));

    const confirmBtn = await screen.findByRole("button", { name: /confirm/i });
    expect(mockApi.availability.setTonight).not.toHaveBeenCalled();

    const start = performance.now();
    await user.click(confirmBtn);

    await waitFor(() => {
      expect(mockApi.availability.setTonight).toHaveBeenCalledWith(
        "v1",
        expect.objectContaining({
          expectedVersion: 7,
          change: expect.objectContaining({ type: "stop_window" }),
        })
      );
    });
    expect(performance.now() - start).toBeLessThan(300);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent(/30/);
  });
});
