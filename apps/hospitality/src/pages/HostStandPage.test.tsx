import { afterEach, describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { ApiClientError } from "@mbe/api-client";
import type { FloorPlan, Table } from "@mbe/types";
import { useLiveAvailability } from "../hooks/useLiveAvailability.js";
import { HostStandPage } from "./HostStandPage.js";
import { DINNER_CONFIG } from "../utils/dinner-config.fixture.js";
import { useChatFocus } from "../hooks/useChatFocus.js";
import type * as PausedTables from "../hooks/usePausedTableIds.js";

const h = vi.hoisted(() => ({
  floorPlans: vi.fn(),
  floorPlanSections: vi.fn(),
  tables: vi.fn(),
  updateTableStatus: vi.fn(),
  stepTableStatusBack: vi.fn(),
  waitlist: vi.fn(),
  reservations: vi.fn(),
  serviceDate: { current: null as string | null },
  tonight: { current: {} as object },
  statuses: vi.fn(),
  sse: vi.fn(),
  presence: vi.fn(),
  setFocus: vi.fn(),
  toast: vi.fn(),
  seat: vi.fn(),
  notify: vi.fn(),
  seatReservation: vi.fn(),
  onSeating: { current: null as null | ((m: unknown, tableId: string) => void) },
  combinations: { current: [] as unknown[] },
  paused: { current: null as ReadonlySet<string> | null },
}));

vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useToast: () => ({ toast: h.toast }),
}));
vi.mock("../hooks/usePresence.js", () => ({
  usePresence: (options: { onSeating?: (m: unknown, tableId: string) => void }) => {
    h.onSeating.current = options.onSeating ?? null;
    return h.presence();
  },
}));

const venue = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenueId: "v1", selectedVenue: venue.current }),
}));
const role = vi.hoisted(() => ({ isManager: true }));
vi.mock("../hooks/useIsManager.js", () => ({ useIsHost: () => !role.isManager }));
vi.mock("../hooks/useSeatWaitlistEntry.js", () => ({
  useSeatWaitlistEntry: () => ({ seat: h.seat }),
}));
vi.mock("../hooks/useSeatReservation.js", () => ({
  useSeatReservation: () => ({ seat: h.seatReservation }),
}));
vi.mock("../hooks/useFloorPlans.js", () => ({
  useFloorPlans: h.floorPlans,
  useFloorPlanSections: h.floorPlanSections,
}));
vi.mock("../hooks/usePausedTableIds.js", async (importOriginal) => {
  const actual = await importOriginal<typeof PausedTables>();
  return {
    usePausedTableIds: (...args: Parameters<typeof actual.usePausedTableIds>) => {
      const real = actual.usePausedTableIds(...args);
      return h.paused.current ?? real;
    },
  };
});
vi.mock("../hooks/useTableCombinations.js", () => ({
  useTableCombinations: () => ({ data: h.combinations.current }),
}));
vi.mock("../hooks/useTables.js", () => ({
  useTables: h.tables,
  useUpdateTableStatus: () => ({ mutateAsync: h.updateTableStatus, isPending: false }),
  useStepTableStatusBack: () => ({ mutateAsync: h.stepTableStatusBack }),
}));
vi.mock("../hooks/useWaitlist.js", () => ({
  useWaitlist: h.waitlist,
  useNotifyWaitlistEntry: () => ({ mutateAsync: h.notify }),
}));
vi.mock("../hooks/useReservations.js", () => ({
  useReservations: h.reservations,
  RESERVATIONS_QUERY_KEY: "reservations",
}));
vi.mock("../components/crm/GuestAllergies.js", () => ({
  GuestAllergies: ({ guestId }: { guestId: string }) => <p>allergies of {guestId}</p>,
}));
vi.mock("../hooks/useTimeUpgrades.js", () => ({
  useVenueTimeUpgradeChanges: () => ({ data: [] }),
  useAcknowledgeTimeUpgradeFollowUp: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("../hooks/useLiveAvailability.js", () => ({ useLiveAvailability: vi.fn() }));
vi.mock("../hooks/useStaffTonight.js", () => ({
  useStaffTonight: () => ({
    serviceDate: h.serviceDate.current,
    config: null,
    ...h.tonight.current,
  }),
}));
vi.mock("../hooks/useSSESync.js", () => ({
  useTableStatuses: h.statuses,
  useSSEStatus: h.sse,
}));
const viewport = vi.hoisted(() => {
  let current = "desktop";
  return { get: () => current, set: (next: string) => (current = next) };
});
vi.mock("../hooks/useViewport.js", () => ({ useViewport: () => viewport.get() }));
vi.mock("../hooks/useVenueFormat.js", () => ({
  useVenueFormat: () => ({
    timeZone: "UTC",
    formatTime: (iso: string) => iso.slice(11, 16),
    formatInstant: () => "6:00 PM",
  }),
}));
vi.mock("../components/floor-plan", () => ({
  FloorPlanCanvas: ({
    isStale,
    readOnly,
    presence,
    onTableFocus,
    onTableSelect,
    selectedTableId,
    sections,
    dragCandidateTableIds,
    onTableDrop,
    tableStatuses,
    focusTableId,
    onCandidateKey,
    suggestedTables,
  }: {
    focusTableId?: string | null;
    onCandidateKey?: (action: "next" | "prev" | "place" | "cancel") => void;
    dragCandidateTableIds?: ReadonlySet<string>;
    onTableDrop?: (id: string | null) => void;
    onTableSelect?: (id: string | null) => void;
    selectedTableId?: string | null;
    sections?: readonly { id: string; name: string; color: string }[];
    tableStatuses?: ReadonlyMap<string, string>;
    isStale?: boolean;
    readOnly?: boolean;
    presence?: ReadonlyMap<string, unknown>;
    onTableFocus?: (id: string | null) => void;
    suggestedTables?: readonly { tableId: string; rank: number; reason: string }[];
  }) => (
    <div
      data-testid="canvas"
      data-stale={String(!!isStale)}
      data-readonly={String(!!readOnly)}
      data-presence={presence ? String(presence.size) : "none"}
      data-selected-table={selectedTableId ?? "none"}
      data-sections={sections ? sections.map((s) => `${s.name}:${s.color}`).join(",") : "none"}
      data-candidates={dragCandidateTableIds ? [...dragCandidateTableIds].join(",") : "none"}
      data-suggested={
        suggestedTables && suggestedTables.length > 0
          ? suggestedTables.map((s) => `${s.rank}:${s.tableId}`).join(",")
          : "none"
      }
      data-t1-status={tableStatuses?.get("t1") ?? "none"}
      data-focus={focusTableId ?? "none"}
      data-keys={onCandidateKey ? "on" : "off"}
    >
      <button type="button" onClick={() => onTableSelect?.("t1")}>
        select-t1
      </button>
      <button type="button" onClick={() => onCandidateKey?.("next")}>
        key-next
      </button>
      <button type="button" onClick={() => onCandidateKey?.("place")}>
        key-place
      </button>
      <button type="button" onClick={() => onCandidateKey?.("cancel")}>
        key-cancel
      </button>
      <button type="button" onClick={() => onTableDrop?.("t1")}>
        drop-t1
      </button>
      <button type="button" onClick={() => onTableDrop?.(null)}>
        drop-floor
      </button>
      <button type="button" onClick={() => onTableFocus?.("t1")}>
        focus-t1
      </button>
      <button type="button" onClick={() => onTableFocus?.(null)}>
        blur
      </button>
    </div>
  ),
}));

const plan = {
  id: "fp1",
  venueId: "v1",
  name: "Main",
  isActive: true,
  layoutJson: { walls: [] },
} as unknown as FloorPlan;
const table = {
  id: "t1",
  floorPlanId: "fp1",
  isActive: true,
  tableNumber: "T12",
  status: "AVAILABLE",
  capacity: 4,
  minCovers: 1,
  maxCovers: 4,
} as Table;
const maya = {
  id: "w1",
  guestName: "Maya",
  guestPhone: "",
  partySize: 4,
  position: 1,
  status: "waiting",
  estimatedWaitMinutes: 5,
};

// jsdom does not implement scrollIntoView (rialto Select)
window.HTMLElement.prototype.scrollIntoView = vi.fn();

const ok = <T,>(data: T) => ({ data, isLoading: false, error: null, refetch: vi.fn() });

beforeEach(() => {
  h.floorPlans.mockReturnValue(ok([plan]));
  h.floorPlanSections.mockReturnValue(ok([]));
  h.tables.mockReturnValue(ok([table]));
  h.updateTableStatus.mockReset();
  h.updateTableStatus.mockResolvedValue({ ...table, status: "DIRTY" });
  h.waitlist.mockReturnValue(ok([]));
  h.reservations.mockReturnValue({ ...ok([]), isFromCache: false, lastSyncedAt: undefined });
  h.statuses.mockReturnValue({ statuses: new Map(), isStale: false });
  h.sse.mockReturnValue({ isConnected: true, error: null });
  h.presence.mockReturnValue({ presence: new Map(), setFocus: h.setFocus });
  h.setFocus.mockReset();
  h.toast.mockReset();
  h.notify.mockReset();
  h.seat.mockReset();
  h.combinations.current = [];
  h.paused.current = null;
});

const renderPage = () =>
  render(
    <MemoryRouter>
      <HostStandPage />
    </MemoryRouter>
  );

const ShownSearch = () => <p>{useLocation().search}</p>;

describe("HostStandPage", () => {
  it("keeps availability live while the page stays open (#14959)", () => {
    vi.mocked(useLiveAvailability).mockClear();
    renderPage();
    expect(useLiveAvailability).toHaveBeenCalled();
  });

  it("renders the read-only live plan, the clock and both lists", () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Host stand" })).toBeTruthy();
    expect(screen.getByTestId("canvas").dataset.readonly).toBe("true");
    expect(screen.getByTestId("host-stand-clock").textContent).toBe("6:00 PM");
    expect(screen.getByTestId("host-stand-waitlist")).toBeTruthy();
    expect(screen.getByTestId("host-stand-arrivals")).toBeTruthy();
    expect(screen.queryByTestId("offline-banner")).toBeNull();
  });

  it.each([
    ["OCCUPIED", "seated"],
    ["DIRTY", "needs-bussing"],
  ])("keeps a %s table over a live 'available'", (status, shown) => {
    h.tables.mockReturnValue(ok([{ ...table, status }]));
    h.statuses.mockReturnValue({ statuses: new Map([["t1", "available"]]), isStale: false });
    renderPage();
    expect(screen.getByTestId("canvas").dataset.t1Status).toBe(shown);
  });

  describe("colours follow the table, its bookings and the clock (#14362)", () => {
    const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
    const shown = (from: number, to: number, over: Record<string, unknown> = {}) => {
      h.statuses.mockReturnValue({ statuses: new Map([["t1", "seated"]]), isStale: false });
      h.reservations.mockReturnValue(
        ok([
          {
            id: "r1",
            tableId: "t1",
            status: "CONFIRMED",
            startTime: at(from),
            endTime: at(to),
            ...over,
          },
        ])
      );
      renderPage();
      return screen.getByTestId("canvas").dataset.t1Status;
    };

    it("shows a cleared table free, whatever the feed last said", () => {
      expect(shown(-60, 30, { leftTableIds: ["t1"] })).toBe("available");
    });

    it("keeps a joined party's other tables reserved when one is cleared", () => {
      const joined = { tableId: "t0", combinedTableIds: ["t0", "t1"], leftTableIds: ["t0"] };
      expect(shown(-60, 30, joined)).toBe("reserved-soon");
    });

    it("shows a late guest's empty table as reserved, not seated", () => {
      expect(shown(-10, 80)).toBe("reserved-soon");
    });

    it("shows a table as reserved from half an hour before", () => {
      expect(shown(29, 120)).toBe("reserved-soon");
    });

    it("shows it free before that", () => {
      expect(shown(45, 120)).toBe("available");
    });

    it("counts a booking that joins it to another table", () => {
      expect(shown(20, 120, { tableId: "t0", combinedTableIds: ["t0", "t1"] })).toBe(
        "reserved-soon"
      );
    });

    it("frees it when the booking is cancelled", () => {
      expect(shown(20, 120, { status: "CANCELLED" })).toBe("available");
    });
  });

  it("starts a walk-in from the stand", async () => {
    render(
      <MemoryRouter initialEntries={["/host"]}>
        <Routes>
          <Route path="/host" element={<HostStandPage />} />
          <Route path="/timeline" element={<ShownSearch />} />
        </Routes>
      </MemoryRouter>
    );
    await userEvent.click(screen.getByRole("button", { name: "Walk-in" }));
    expect(screen.getByText("?walkin=true")).toBeInTheDocument();
  });

  describe("tables as a list on a phone (#15385)", () => {
    afterEach(() => viewport.set("desktop"));

    it("opens the table panel from a list of tables with their status", async () => {
      viewport.set("phone");
      h.tables.mockReturnValue(
        ok([
          { ...table, id: "t10", tableNumber: "10", status: "OCCUPIED" },
          { ...table, id: "t2", tableNumber: "2" },
        ])
      );
      renderPage();
      const toggle = screen.getByRole("button", { name: "Tables as a list" });
      expect(toggle).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByRole("list", { name: "Tables" })).toBeVisible();
      await userEvent.click(toggle);
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("list", { name: "Tables" })).toBeNull();

      await userEvent.click(toggle);
      const rows = within(screen.getByRole("list", { name: "Tables" })).getAllByRole("button");
      expect(rows.map((row) => row.textContent)).toEqual(["2 Available", "10 Seated"]);
      await userEvent.click(rows[1]!);
      expect(rows[1]).toHaveAccessibleName("Table 10, Seated");
      expect(screen.getByRole("dialog")).toHaveAccessibleName(/Table 10/);
    });

    it("puts the keep-awake switch beside the list button, so the header stays on one line", () => {
      vi.stubGlobal("navigator", { ...navigator, wakeLock: { request: vi.fn() } });
      viewport.set("phone");
      renderPage();
      const beside = screen.getByRole("button", { name: "Tables as a list" }).parentElement!;
      expect(within(beside).getByRole("switch", { name: "Keep screen awake" })).toBeVisible();
      expect(screen.getAllByRole("switch", { name: "Keep screen awake" })).toHaveLength(1);
      vi.unstubAllGlobals();
    });

    it("keeps the keep-awake switch in the header when there is no table list", () => {
      vi.stubGlobal("navigator", { ...navigator, wakeLock: { request: vi.fn() } });
      viewport.set("phone");
      h.tables.mockReturnValue(ok([]));
      renderPage();
      expect(screen.queryByRole("button", { name: "Tables as a list" })).toBeNull();
      expect(screen.getByRole("switch", { name: "Keep screen awake" })).toBeVisible();
      vi.unstubAllGlobals();
    });

    it("is not offered where the plan is large enough to tap", () => {
      renderPage();
      expect(screen.queryByRole("button", { name: "Tables as a list" })).toBeNull();
    });
  });

  it("keeps the last-known colours while offline (#4216)", () => {
    // The feed counts a booking as seated until its planned end; the lists know the table is free.
    h.statuses.mockReturnValue({ statuses: new Map([["t1", "seated"]]), isStale: true });
    renderPage();
    expect(screen.getByTestId("canvas").dataset.t1Status).toBe("available");
  });

  it("shows what the feed says of a free table until the bookings are known", () => {
    h.statuses.mockReturnValue({ statuses: new Map([["t1", "reserved"]]), isStale: false });
    h.reservations.mockReturnValue({ ...ok([]), data: undefined });
    renderPage();
    expect(screen.getByTestId("canvas").dataset.t1Status).toBe("reserved");
  });

  it("passes stale to the canvas and shows the offline banner when SSE is down", () => {
    h.statuses.mockReturnValue({ statuses: new Map(), isStale: true });
    h.sse.mockReturnValue({ isConnected: false, error: null });
    renderPage();
    expect(screen.getByTestId("canvas").dataset.stale).toBe("true");
    expect(screen.getByTestId("offline-banner")).toBeTruthy();
  });

  it("links to floor plans when the venue has no active plan", () => {
    h.floorPlans.mockReturnValue(ok([]));
    renderPage();
    expect(screen.queryByTestId("canvas")).toBeNull();
    expect(screen.getByRole("link", { name: "Go to floor plans" }).getAttribute("href")).toBe(
      "/floor-plans"
    );
  });

  it("tells a host to ask a manager instead of linking to the managers' page (#14937)", () => {
    h.floorPlans.mockReturnValue(ok([]));
    role.isManager = false;
    try {
      renderPage();
    } finally {
      role.isManager = true;
    }
    expect(screen.queryByRole("link", { name: "Go to floor plans" })).toBeNull();
    expect(screen.getByText("Ask a manager to set up a floor plan with tables.")).toBeTruthy();
  });

  it("links to floor plans when the active plan has no tables", () => {
    h.tables.mockReturnValue(ok([]));
    renderPage();
    expect(screen.queryByTestId("canvas")).toBeNull();
    expect(screen.getByRole("link", { name: "Go to floor plans" })).toBeTruthy();
  });

  it("shows a retry banner when a query fails", () => {
    const refetch = vi.fn();
    h.waitlist.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error("boom"),
      refetch,
    });
    renderPage();
    expect(screen.getByRole("button", { name: /retry/i })).toBeTruthy();
  });

  it("does not call a list that failed to load empty (#14665)", () => {
    const failed = {
      data: undefined,
      isLoading: false,
      error: new Error("boom"),
      refetch: vi.fn(),
    };
    h.waitlist.mockReturnValue(failed);
    h.reservations.mockReturnValue(failed);
    renderPage();
    expect(screen.getByRole("button", { name: /retry/i })).toBeTruthy();
    expect(screen.queryByText("Nobody waiting")).toBeNull();
    expect(screen.queryByText("No arrivals in the next 90 minutes")).toBeNull();
    expect(screen.getByText("Couldn't load the waitlist.")).toBeTruthy();
    expect(screen.getByText("Couldn't load reservations.")).toBeTruthy();
  });

  it.each(["floorPlans", "tables"] as const)(
    "does not say no table fits a party when the %s read failed (#14665)",
    (read) => {
      h[read].mockReturnValue({
        data: undefined,
        isLoading: false,
        error: new Error("boom"),
        refetch: vi.fn(),
      });
      h.waitlist.mockReturnValue(ok([maya]));
      renderPage();
      expect(screen.getByText("Maya")).toBeTruthy();
      // Space on her row would answer "No table fits", so the row does not offer it.
      expect(screen.queryByRole("group", { name: /Press Space/ })).toBeNull();
      fireEvent.pointerDown(screen.getByText("Maya"), { clientX: 5, clientY: 5, button: 0 });
      act(() => {
        window.dispatchEvent(new MouseEvent("pointermove", { clientX: 60, clientY: 5 }));
      });
      expect(h.toast).not.toHaveBeenCalled();
      expect(screen.queryByText(/No table fits/)).toBeNull();
    }
  );

  it.each(["floorPlans", "tables"] as const)(
    "does not say to set up a floor plan when the %s read failed (#14665)",
    (read) => {
      h[read].mockReturnValue({
        data: undefined,
        isLoading: false,
        error: new Error("boom"),
        refetch: vi.fn(),
      });
      renderPage();
      expect(screen.getByRole("button", { name: /retry/i })).toBeTruthy();
      expect(screen.queryByRole("link", { name: "Go to floor plans" })).toBeNull();
    }
  );

  it("shows skeletons while loading", () => {
    h.floorPlans.mockReturnValue({
      data: undefined,
      isLoading: true,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.queryByTestId("canvas")).toBeNull();
    expect(screen.getByTestId("host-stand-loading")).toBeTruthy();
  });

  it("passes the presence map to the canvas", () => {
    h.presence.mockReturnValue({
      presence: new Map([["t1", []]]),
      setFocus: h.setFocus,
    });
    renderPage();
    expect(screen.getByTestId("canvas").dataset.presence).toBe("1");
  });

  it("sets table focus on hover or focus and clears it on leave", () => {
    renderPage();
    act(() => screen.getByRole("button", { name: "focus-t1" }).click());
    expect(h.setFocus).toHaveBeenLastCalledWith({ kind: "table", id: "t1" }, "viewing");
    act(() => screen.getByRole("button", { name: "blur" }).click());
    expect(h.setFocus).toHaveBeenLastCalledWith(null, "viewing");
  });

  describe("seating presence", () => {
    const arrival = {
      id: "r1",
      date: "2026-12-15",
      startTime: new Date(Date.now() + 10 * 60_000).toISOString(),
      endTime: new Date(Date.now() + 90 * 60_000).toISOString(),
      partySize: 2,
      status: "PENDING",
      guestName: "Grace",
      tableId: "t1",
    };

    it("sends seating presence while waitlist SeatDialog is open, ignores blur, and clears on cancel", async () => {
      h.waitlist.mockReturnValue(ok([maya]));
      renderPage();
      await userEvent.click(screen.getByRole("combobox", { name: /seat maya/i }));
      await userEvent.click(screen.getByRole("option", { name: "T12 (seats 4)" }));
      expect(h.setFocus).toHaveBeenLastCalledWith({ kind: "table", id: "t1" }, "seating");

      const callsBeforeBlur = h.setFocus.mock.calls.length;
      act(() => screen.getByRole("button", { name: "blur" }).click());
      expect(h.setFocus).toHaveBeenCalledTimes(callsBeforeBlur);

      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(h.setFocus).toHaveBeenLastCalledWith(null, "viewing");
    });

    it("clears seating presence when waitlist seating completes", async () => {
      h.seat.mockResolvedValue({ kind: "seated", reservation: { id: "r1" } });
      h.waitlist.mockReturnValue(ok([maya]));
      renderPage();
      await userEvent.click(screen.getByRole("combobox", { name: /seat maya/i }));
      await userEvent.click(screen.getByRole("option", { name: "T12 (seats 4)" }));
      expect(h.setFocus).toHaveBeenLastCalledWith({ kind: "table", id: "t1" }, "seating");

      await userEvent.click(screen.getByRole("button", { name: "Seat now" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(h.setFocus).toHaveBeenLastCalledWith(null, "viewing");
    });

    it("sends seating presence while arrival SeatDialog is open and reverts on close", async () => {
      h.reservations.mockReturnValue({
        ...ok([arrival]),
        isFromCache: false,
        lastSyncedAt: undefined,
      });
      renderPage();
      act(() => screen.getByRole("button", { name: "focus-t1" }).click());
      expect(h.setFocus).toHaveBeenLastCalledWith({ kind: "table", id: "t1" }, "viewing");

      await userEvent.click(screen.getByRole("button", { name: "Seat Grace, party of 2" }));
      expect(h.setFocus).toHaveBeenLastCalledWith({ kind: "table", id: "t1" }, "seating");

      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(h.setFocus).toHaveBeenLastCalledWith({ kind: "table", id: "t1" }, "viewing");
    });
  });

  describe("seating notices", () => {
    const maya = { userId: "u1", name: "Maya", colorIndex: 0, focus: null, action: "seating" };

    it("announces once through the live region and shows a toast", () => {
      renderPage();
      act(() => h.onSeating.current?.(maya, "t1"));
      expect(screen.getByRole("status").textContent).toBe("Maya is seating T12");
      expect(h.toast).toHaveBeenCalledTimes(1);
    });

    it("uses the translated fallback when the coworker has no name", () => {
      renderPage();
      act(() => h.onSeating.current?.({ ...maya, name: null }, "t1"));
      expect(screen.getByRole("status").textContent).toBe("A coworker is seating T12");
    });

    it("toasts at most once per person per table per 10 s but still announces", () => {
      vi.useFakeTimers();
      try {
        renderPage();
        act(() => h.onSeating.current?.(maya, "t1"));
        act(() => {
          vi.advanceTimersByTime(5_000);
        });
        act(() => h.onSeating.current?.(maya, "t1"));
        expect(h.toast).toHaveBeenCalledTimes(1);
        act(() => {
          vi.advanceTimersByTime(6_000);
        });
        act(() => h.onSeating.current?.(maya, "t1"));
        expect(h.toast).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it("ignores a table id that is not on the plan", () => {
      renderPage();
      act(() => h.onSeating.current?.(maya, "gone"));
      expect(h.toast).not.toHaveBeenCalled();
    });
  });

  it("stays on tonight's service after midnight", () => {
    h.serviceDate.current = "2026-05-08";
    try {
      renderPage();
      expect(h.reservations).toHaveBeenLastCalledWith(
        expect.objectContaining({ date: "2026-05-08" })
      );
    } finally {
      h.serviceDate.current = null;
    }
  });

  describe("seat by drag", () => {
    function startDrag(entry: typeof maya = maya) {
      h.waitlist.mockReturnValue(ok([entry]));
      renderPage();
      fireEvent.pointerDown(screen.getByText("Maya"), { clientX: 5, clientY: 5, button: 0 });
      act(() => {
        window.dispatchEvent(new MouseEvent("pointermove", { clientX: 60, clientY: 5 }));
      });
    }

    it("a tap on a waiting row neither drags nor toasts", () => {
      h.waitlist.mockReturnValue(ok([maya]));
      renderPage();
      fireEvent.pointerDown(screen.getByText("Maya"), { clientX: 5, clientY: 5, button: 0 });
      act(() => {
        window.dispatchEvent(new MouseEvent("pointerup", { clientX: 5, clientY: 5 }));
      });
      expect(screen.getByTestId("canvas").dataset.candidates).toBe("none");
      expect(h.toast).not.toHaveBeenCalled();
    });

    it("highlights only fitting tables while dragging", () => {
      startDrag();
      expect(screen.getByTestId("canvas").dataset.candidates).toBe("t1");
    });

    it("opens the confirm dialog on a fitting drop and seats on Seat now", async () => {
      h.seat.mockResolvedValue({ kind: "seated", reservation: { id: "r1" } });
      startDrag();
      fireEvent.click(screen.getByText("drop-t1"));
      expect(screen.getByRole("dialog", { name: "Seat Maya, party of 4, at T12" })).toBeTruthy();
      await userEvent.click(screen.getByRole("button", { name: "Seat now" }));
      expect(h.seat).toHaveBeenCalledWith({
        entryId: "w1",
        guestName: "Maya",
        partySize: 4,
        tableId: "t1",
        venueId: "v1",
      });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(screen.getByTestId("canvas").dataset.t1Status).toBe("seated");
    });

    it("rolls back and says why when the table was just taken", async () => {
      h.seat.mockResolvedValue({ kind: "table-unavailable", error: new Error("409") });
      startDrag();
      fireEvent.click(screen.getByText("drop-t1"));
      await userEvent.click(screen.getByRole("button", { name: "Seat now" }));
      await waitFor(() =>
        expect(h.toast).toHaveBeenCalledWith(
          expect.objectContaining({ title: "T12 was just taken. Pick another table." })
        )
      );
      expect(screen.getByTestId("canvas").dataset.t1Status).toBe("available");
      expect(screen.getAllByText("T12 was just taken. Pick another table.").length).toBeGreaterThan(
        0
      );
    });

    it("says the party was already seated on another device", async () => {
      h.seat.mockResolvedValue({ kind: "already-seated", error: new Error("409") });
      startDrag();
      fireEvent.click(screen.getByText("drop-t1"));
      await userEvent.click(screen.getByRole("button", { name: "Seat now" }));
      await waitFor(() =>
        expect(h.toast).toHaveBeenCalledWith(
          expect.objectContaining({ title: "Maya was already seated on another device." })
        )
      );
    });

    it("texts the party first only after the confirm step, then closes", async () => {
      const withPhone = { ...maya, guestPhone: "5551234567" };
      h.notify.mockResolvedValue({ ...withPhone, status: "notified" });
      startDrag(withPhone);
      fireEvent.click(screen.getByText("drop-t1"));
      await userEvent.click(screen.getByRole("button", { name: "Text them first" }));
      expect(h.notify).not.toHaveBeenCalled();
      await userEvent.click(screen.getByRole("button", { name: "Send text" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(h.notify).toHaveBeenCalledTimes(1);
      expect(h.notify).toHaveBeenCalledWith("w1");
      expect(h.seat).not.toHaveBeenCalled();
      expect(h.toast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Texted Maya that a table is ready." })
      );
    });

    it("keeps the dialog open and says so when the text fails", async () => {
      const withPhone = { ...maya, guestPhone: "5551234567" };
      h.notify.mockRejectedValue(new TypeError("Failed to fetch"));
      startDrag(withPhone);
      fireEvent.click(screen.getByText("drop-t1"));
      await userEvent.click(screen.getByRole("button", { name: "Text them first" }));
      await userEvent.click(screen.getByRole("button", { name: "Send text" }));
      await waitFor(() =>
        expect(h.toast).toHaveBeenCalledWith(
          expect.objectContaining({ title: "Maya was not texted. Try again." })
        )
      );
      expect(screen.getByRole("dialog")).toBeTruthy();
      expect(h.seat).not.toHaveBeenCalled();
    });

    it("surfaces sms-not-configured honestly and never toasts sent on 503 (#12989)", async () => {
      const withPhone = { ...maya, guestPhone: "5551234567" };
      h.notify.mockRejectedValue(
        new ApiClientError(
          {
            type: "about:blank",
            title: "Service Unavailable",
            status: 503,
            detail:
              "SMS notifications are not configured for this environment; the guest was not texted.",
            code: "sms-not-configured",
          },
          "PUT",
          "/api/v1/waitlist/w1/notify"
        )
      );
      startDrag(withPhone);
      fireEvent.click(screen.getByText("drop-t1"));
      await userEvent.click(screen.getByRole("button", { name: "Text them first" }));
      await userEvent.click(screen.getByRole("button", { name: "Send text" }));
      await waitFor(() =>
        expect(h.toast).toHaveBeenCalledWith(
          expect.objectContaining({
            title:
              "Maya was not texted. Not delivered — call the guest. Messaging is not set up right now.",
          })
        )
      );
      expect(h.toast).not.toHaveBeenCalledWith(
        expect.objectContaining({ title: expect.stringMatching(/^Texted /) })
      );
      const dialog = screen.getByRole("dialog");
      expect(
        within(dialog).getByText(
          "Maya was not texted. Not delivered — call the guest. Messaging is not set up right now."
        )
      ).toBeVisible();
      expect(h.seat).not.toHaveBeenCalled();
    });

    it("surfaces sms-delivery-failed honestly and never toasts sent on 502 (#12989)", async () => {
      const withPhone = { ...maya, guestPhone: "5551234567" };
      h.notify.mockRejectedValue(
        new ApiClientError(
          {
            type: "about:blank",
            title: "Bad Gateway",
            status: 502,
            detail: "Could not deliver the table-ready SMS; the guest was not texted.",
            code: "sms-delivery-failed",
          },
          "PUT",
          "/api/v1/waitlist/w1/notify"
        )
      );
      startDrag(withPhone);
      fireEvent.click(screen.getByText("drop-t1"));
      await userEvent.click(screen.getByRole("button", { name: "Text them first" }));
      await userEvent.click(screen.getByRole("button", { name: "Send text" }));
      await waitFor(() =>
        expect(h.toast).toHaveBeenCalledWith(
          expect.objectContaining({
            title:
              "Maya was not texted. Not delivered — call the guest. The message could not be sent.",
          })
        )
      );
      expect(h.toast).not.toHaveBeenCalledWith(
        expect.objectContaining({ title: expect.stringMatching(/^Texted /) })
      );
      const dialog = screen.getByRole("dialog");
      expect(
        within(dialog).getByText(
          "Maya was not texted. Not delivered — call the guest. The message could not be sent."
        )
      ).toBeVisible();
      expect(h.seat).not.toHaveBeenCalled();
    });

    it("cancels with an explanation and no dialog when dropped on empty floor", () => {
      startDrag();
      fireEvent.click(screen.getByText("drop-floor"));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(h.toast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Drop Maya on a highlighted table to seat them." })
      );
    });

    it("warns in the dialog when live updates are paused", () => {
      h.statuses.mockReturnValue({ statuses: new Map(), isStale: true });
      startDrag();
      fireEvent.click(screen.getByText("drop-t1"));
      expect(screen.getByText(/may be out of date/)).toBeTruthy();
    });
  });

  describe("seat by keyboard", () => {
    const row = () => screen.getByTestId("waitlist-row-w1");

    it("Seat at... opens the same dialog and runs the same mutation", async () => {
      h.seat.mockResolvedValue({ kind: "seated", reservation: { id: "r1" } });
      h.waitlist.mockReturnValue(ok([maya]));
      renderPage();
      await userEvent.click(screen.getByRole("combobox", { name: /seat maya/i }));
      await userEvent.click(screen.getByRole("option", { name: "T12 (seats 4)" }));
      expect(screen.getByRole("dialog", { name: "Seat Maya, party of 4, at T12" })).toBeTruthy();
      await userEvent.click(screen.getByRole("button", { name: "Seat now" }));
      expect(h.seat).toHaveBeenCalledWith({
        entryId: "w1",
        guestName: "Maya",
        partySize: 4,
        tableId: "t1",
        venueId: "v1",
      });
    });

    it("Space picks up, announces once in the page live region, and focuses a candidate", () => {
      h.waitlist.mockReturnValue(ok([maya]));
      renderPage();
      fireEvent.keyDown(row(), { key: " " });
      expect(
        screen.getAllByText(
          "Maya, party of 4, picked up. Choose a table with the arrow keys, Enter to seat, Escape to cancel."
        )
      ).toHaveLength(1);
      const canvas = screen.getByTestId("canvas");
      expect(canvas.dataset.candidates).toBe("t1");
      expect(canvas.dataset.focus).toBe("t1");
      expect(canvas.dataset.keys).toBe("on");
      expect(h.toast).not.toHaveBeenCalled();
    });

    it("Enter on a candidate opens the dialog; Escape cancels and returns focus to the row", async () => {
      h.waitlist.mockReturnValue(ok([maya]));
      renderPage();
      fireEvent.keyDown(row(), { key: " " });
      fireEvent.click(screen.getByText("key-place"));
      expect(screen.getByRole("dialog", { name: "Seat Maya, party of 4, at T12" })).toBeTruthy();
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(document.activeElement).toBe(row()));
    });

    it("Escape while picked up says it was put down and focuses the row", async () => {
      h.waitlist.mockReturnValue(ok([maya]));
      renderPage();
      fireEvent.keyDown(row(), { key: " " });
      fireEvent.click(screen.getByText("key-cancel"));
      expect(screen.getAllByText("Maya put down. Nobody was seated.")).toHaveLength(1);
      expect(screen.getByTestId("canvas").dataset.keys).toBe("off");
      await waitFor(() => expect(document.activeElement).toBe(row()));
    });

    it("ends the pick-up when another host seats the party", () => {
      h.waitlist.mockReturnValue(ok([maya]));
      const { rerender } = renderPage();
      fireEvent.keyDown(row(), { key: " " });
      h.waitlist.mockReturnValue(ok([]));
      rerender(
        <MemoryRouter>
          <HostStandPage />
        </MemoryRouter>
      );
      expect(
        screen.getAllByText("Maya was already seated on another device.").length
      ).toBeGreaterThan(0);
      expect(screen.getByTestId("canvas").dataset.keys).toBe("off");
    });
  });

  describe("joined tables (#15279)", () => {
    const second = { ...table, id: "t2", tableNumber: "T14" } as Table;
    const party = { ...maya, partySize: 8 };
    const join = {
      id: "join-1",
      name: "Patio pair",
      tableIds: ["t1", "t2"],
      minSeats: 5,
      maxSeats: 8,
      isActive: true,
    };
    const sent = {
      entryId: "w1",
      guestName: "Maya",
      partySize: 8,
      tableId: "t1",
      combinationId: "join-1",
      venueId: "v1",
    };

    beforeEach(() => {
      h.tables.mockReturnValue(ok([table, second]));
      h.waitlist.mockReturnValue(ok([party]));
      h.combinations.current = [join];
      h.seat.mockResolvedValue({ kind: "seated", reservation: { id: "r1" } });
    });

    const confirm = async () => {
      expect(
        screen.getByRole("dialog", { name: "Seat Maya, party of 8, at Patio pair" })
      ).toBeTruthy();
      await userEvent.click(screen.getByRole("button", { name: "Seat now" }));
    };

    it("Seat at... offers the join and seats the party on it", async () => {
      renderPage();
      await userEvent.click(screen.getByRole("combobox", { name: /seat maya/i }));
      await userEvent.click(screen.getByRole("option", { name: "Patio pair (seats 8)" }));
      await confirm();
      expect(h.seat).toHaveBeenCalledWith(sent);
    });

    it("says to use the arrows on Enter when only a paused join fits", () => {
      h.paused.current = new Set(["t2"]);
      renderPage();
      fireEvent.keyDown(screen.getByTestId("waitlist-row-w1"), { key: " " });
      fireEvent.click(screen.getByText("key-place"));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(
        screen.getAllByText("Nothing is selected. Use the arrow keys, then press Enter.")
      ).toHaveLength(1);
    });

    it("keyboard pick-up highlights every table of the join and places the party on it", async () => {
      renderPage();
      fireEvent.keyDown(screen.getByTestId("waitlist-row-w1"), { key: " " });
      expect(screen.getByTestId("canvas").dataset.candidates).toBe("t1,t2");
      fireEvent.click(screen.getByText("key-place"));
      await confirm();
      expect(h.seat).toHaveBeenCalledWith(sent);
    });
  });

  describe("seat an arrival", () => {
    const arrival = {
      id: "r1",
      date: "2026-12-15",
      startTime: new Date(Date.now() + 10 * 60_000).toISOString(),
      endTime: new Date(Date.now() + 90 * 60_000).toISOString(),
      partySize: 2,
      status: "PENDING",
      guestName: "Grace",
      tableId: "t1",
    };

    it("seats from the row through the dialog", async () => {
      h.seatReservation.mockResolvedValue({ kind: "seated", reservation: arrival });
      h.reservations.mockReturnValue({
        ...ok([arrival]),
        isFromCache: false,
        lastSyncedAt: undefined,
      });
      renderPage();
      await userEvent.click(screen.getByRole("button", { name: "Seat Grace, party of 2" }));
      expect(screen.getByRole("dialog", { name: "Seat Grace, party of 2, at T12" })).toBeTruthy();
      await userEvent.click(screen.getByRole("button", { name: "Seat now" }));
      expect(h.seatReservation).toHaveBeenCalledWith(arrival, table);
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(screen.getAllByText("Seated Grace at T12.").length).toBeGreaterThan(0);
    });

    it("shows allergies, requests and wishes before the Host confirms (#15018)", async () => {
      const booking = {
        ...arrival,
        guestId: "g7",
        notes: "Needs a high chair",
        occasion: "anniversary",
        seatingPreference: "window",
      };
      h.reservations.mockReturnValue(ok([booking]));
      renderPage();
      await userEvent.click(screen.getByRole("button", { name: "Seat Grace, party of 2" }));
      const dialog = within(screen.getByRole("dialog"));
      expect(dialog.getByText("allergies of g7")).toBeTruthy();
      expect(dialog.getByText("Needs a high chair")).toBeTruthy();
      expect(dialog.getByText("Anniversary")).toBeTruthy();
      expect(dialog.getByText("Prefers: Window")).toBeTruthy();
    });

    it("says why when the table was taken, with no second write", async () => {
      h.seatReservation.mockResolvedValue({ kind: "table-unavailable" });
      h.reservations.mockReturnValue({
        ...ok([arrival]),
        isFromCache: false,
        lastSyncedAt: undefined,
      });
      renderPage();
      await userEvent.click(screen.getByRole("button", { name: "Seat Grace, party of 2" }));
      await userEvent.click(screen.getByRole("button", { name: "Seat now" }));
      await waitFor(() =>
        expect(h.toast).toHaveBeenCalledWith(
          expect.objectContaining({ title: "T12 was just taken. Pick another table." })
        )
      );
      expect(h.seatReservation).toHaveBeenCalledTimes(1);
    });
  });

  describe("suggested tables", () => {
    const t4 = {
      ...table,
      id: "t4",
      name: "T4",
      tableNumber: "T4",
      capacity: 4,
      minCovers: 1,
      maxCovers: 4,
      sectionId: "sec-quiet",
    } as Table;
    const t6 = {
      ...table,
      id: "t6",
      name: "T6",
      tableNumber: "T6",
      capacity: 6,
      minCovers: 1,
      maxCovers: 6,
      sectionId: "sec-busy",
    } as Table;
    const t2 = {
      ...table,
      id: "t2",
      name: "T2",
      tableNumber: "T2",
      capacity: 2,
      minCovers: 1,
      maxCovers: 2,
      sectionId: "sec-quiet",
    } as Table;

    it("highlights top pick and runner-up on the floor plan with one-line reasons and seats on click", async () => {
      h.tables.mockReturnValue(ok([t6, t4, t2]));
      h.waitlist.mockReturnValue(ok([maya]));
      renderPage();

      expect(screen.getByTestId("canvas").dataset.suggested).toBe("1:t4,2:t6");
      const strip = screen.getByTestId("suggested-tables");
      expect(strip).toHaveTextContent("T4");
      expect(strip).toHaveTextContent("T6");
      expect(strip).toHaveTextContent(/exact fit/i);

      // Clicking the runner-up opens the same SeatDialog (host can pick runner-up or any other table)
      await userEvent.click(screen.getByRole("radio", { name: /T6/ }));
      expect(screen.getByRole("dialog", { name: "Seat Maya, party of 4, at T6" })).toBeTruthy();
    });

    it("calls an arrival's own table booked, not usual (#14780)", async () => {
      h.tables.mockReturnValue(ok([t6, t4, t2]));
      h.reservations.mockReturnValue({
        ...ok([
          {
            id: "r1",
            date: "2026-12-15",
            startTime: new Date(Date.now() + 10 * 60_000).toISOString(),
            endTime: new Date(Date.now() + 90 * 60_000).toISOString(),
            partySize: 4,
            status: "PENDING",
            guestName: "Grace",
            tableId: "t4",
          },
        ]),
        isFromCache: false,
        lastSyncedAt: undefined,
      });
      renderPage();
      await userEvent.click(screen.getByText("Grace"));

      const strip = screen.getByTestId("suggested-tables");
      expect(strip).toHaveTextContent(/T4.*Booked table/);
      expect(strip).not.toHaveTextContent(/usual/i);
    });

    it("does not suggest a table booked again before the venue's stay ends (#15398)", () => {
      // A party of 3 or 4 stays 120 minutes here, and T4 is booked again in 110.
      venue.current = { id: "v1", settings: { defaultReservationDuration: 120 } };
      try {
        h.tables.mockReturnValue(ok([t6, t4, t2]));
        h.waitlist.mockReturnValue(ok([maya]));
        h.reservations.mockReturnValue({
          ...ok([
            {
              id: "r1",
              date: "2026-12-15",
              startTime: new Date(Date.now() + 110 * 60_000).toISOString(),
              endTime: new Date(Date.now() + 200 * 60_000).toISOString(),
              partySize: 4,
              status: "CONFIRMED",
              guestName: "Grace",
              tableId: "t4",
            },
          ]),
          isFromCache: false,
          lastSyncedAt: undefined,
        });
        renderPage();
        expect(screen.getByTestId("canvas").dataset.suggested).toBe("1:t6");
      } finally {
        venue.current = undefined;
      }
    });

    it("does not suggest a table staff paused (#14413)", () => {
      h.serviceDate.current = new Date().toISOString().slice(0, 10);
      h.tonight.current = {
        config: {
          ...DINNER_CONFIG,
          availabilityBlocks: [
            {
              id: "r1",
              targetKind: "table",
              tableIds: ["t4"],
              startsOn: h.serviceDate.current,
              endsOn: h.serviceDate.current,
              repeatWeekdays: [],
              excludedDates: [],
              source: "tonight",
            },
          ],
        },
      };
      try {
        h.tables.mockReturnValue(ok([t6, t4, t2]));
        h.waitlist.mockReturnValue(ok([maya]));
        renderPage();
        expect(screen.getByTestId("canvas").dataset.suggested).toBe("1:t6");
      } finally {
        h.serviceDate.current = null;
        h.tonight.current = {};
      }
    });

    it("updates suggestions when the host selects another waiting party", async () => {
      const couple = { ...maya, id: "w2", guestName: "Sam", partySize: 2, position: 2 };
      h.tables.mockReturnValue(ok([t6, t4, t2]));
      h.waitlist.mockReturnValue(ok([maya, couple]));
      renderPage();

      expect(screen.getByTestId("canvas").dataset.suggested).toBe("1:t4,2:t6");
      await userEvent.click(screen.getByTestId("waitlist-row-w2"));
      expect(screen.getByTestId("canvas").dataset.suggested).toBe("1:t2,2:t4");
    });
  });

  describe("floor sections and interactive table taps (#12874)", () => {
    it("loads real floor-plan sections and passes them to FloorPlanCanvas", () => {
      h.floorPlans.mockReturnValue(
        ok([
          {
            ...plan,
            layoutJson: {
              walls: [],
              sections: [{ id: "sec-patio", x: 0, y: 0, width: 300, height: 200 }],
            },
          } as unknown as FloorPlan,
        ])
      );
      h.floorPlanSections.mockReturnValue(
        ok([{ id: "sec-patio", name: "Patio", color: "#3b82f6", floorMaterial: "tile" }])
      );

      renderPage();
      expect(screen.getByTestId("canvas").dataset.sections).toBe("Patio:#3b82f6");
    });

    it("opens the interactive table drawer on table tap, displays seated guest notes, and cycles status", async () => {
      const occupiedTable = {
        ...table,
        status: "OCCUPIED" as const,
        sectionId: "sec-patio",
      };
      h.tables.mockReturnValue(ok([occupiedTable]));
      h.floorPlanSections.mockReturnValue(
        ok([{ id: "sec-patio", name: "Patio", color: "#3b82f6", floorMaterial: null }])
      );
      h.reservations.mockReturnValue({
        ...ok([
          {
            id: "r1",
            tableId: "t1",
            status: "CONFIRMED",
            guestName: "Elena Rostova",
            partySize: 4,
            date: "2026-06-15",
            startTime: "2026-06-15T18:00:00.000Z",
            endTime: "2026-06-15T20:00:00.000Z",
            notes: "Nut allergy",
          },
        ]),
        isFromCache: false,
        lastSyncedAt: undefined,
      });

      renderPage();
      await userEvent.click(screen.getByRole("button", { name: "select-t1" }));

      expect(screen.getByTestId("canvas").dataset.selectedTable).toBe("t1");
      expect(screen.getByText("Elena Rostova")).toBeInTheDocument();
      expect(screen.getByText(/Nut allergy/)).toBeInTheDocument();
      expect(screen.getByText("Patio")).toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: /mark needs bussing/i }));
      expect(h.updateTableStatus).toHaveBeenCalledWith({ tableId: "t1", status: "DIRTY" });
    });

    it("offers to undo a clear that ends the party's visit (#14683)", async () => {
      h.updateTableStatus.mockResolvedValue({
        table: { ...table, status: "DIRTY" },
        undo: { reservationId: "r1", forMs: 300_000 },
      });
      h.tables.mockReturnValue(ok([{ ...table, status: "OCCUPIED" as const }]));
      renderPage();
      await userEvent.click(screen.getByRole("button", { name: "select-t1" }));
      await userEvent.click(screen.getByRole("button", { name: /mark needs bussing/i }));

      expect(h.toast).toHaveBeenCalledOnce();
      await act(async () => h.toast.mock.calls[0]![0].action.onClick());
      expect(h.updateTableStatus).toHaveBeenLastCalledWith({
        tableId: "t1",
        status: "OCCUPIED",
        reservationId: "r1",
      });
    });

    it("offers to take any other change back (ADR-099)", async () => {
      h.updateTableStatus.mockResolvedValue({
        table: { ...table, status: "READY" },
        stepBack: { status: "DIRTY", forMs: 300_000 },
      });
      h.tables.mockReturnValue(ok([{ ...table, status: "DIRTY" as const }]));
      renderPage();
      await userEvent.click(screen.getByRole("button", { name: "select-t1" }));
      await userEvent.click(screen.getByRole("button", { name: /mark ready/i }));

      expect(h.toast).toHaveBeenCalledOnce();
      await act(async () => h.toast.mock.calls[0]![0].action.onClick());
      expect(h.stepTableStatusBack).toHaveBeenCalledWith({ tableId: "t1", status: "DIRTY" });
    });

    describe("seating the guest it shows (#14365)", () => {
      const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
      const guest = (over: Record<string, unknown> = {}) => ({
        id: "r1",
        tableId: "t1",
        status: "CONFIRMED",
        guestName: "Elena Rostova",
        partySize: 4,
        date: at(0).slice(0, 10),
        startTime: at(-5),
        endTime: at(85),
        ...over,
      });
      const open = async (bookings: object[], tables: Record<string, object> = {}) => {
        h.tables.mockReturnValue(
          ok([
            { ...table, status: "AVAILABLE", ...tables.t1 },
            { ...table, id: "t9", tableNumber: "9", status: "AVAILABLE", ...tables.t9 },
          ])
        );
        h.reservations.mockReturnValue(ok(bookings));
        renderPage();
        await userEvent.click(screen.getByRole("button", { name: "select-t1" }));
      };
      const drawer = () => within(screen.getByRole("dialog"));
      const seatGuest = () =>
        drawer().queryByRole("button", { name: /^Seat Elena Rostova, party/ });
      const confirm = () => userEvent.click(drawer().getByRole("button", { name: "Seat now" }));

      beforeEach(() => {
        h.seatReservation.mockResolvedValue({ kind: "seated", reservation: guest() });
      });

      it("seats the booked guest, and keeps the walk-in choice", async () => {
        await open([guest()]);
        expect(screen.getByRole("button", { name: "Seat walk-in" })).toBeInTheDocument();
        await userEvent.click(seatGuest()!);
        await confirm();
        expect(h.seatReservation).toHaveBeenCalledWith(
          expect.objectContaining({ id: "r1" }),
          expect.objectContaining({ id: "t1" })
        );
      });

      it("keeps a joined party at its own tables", async () => {
        await open([guest({ tableId: "t9", combinedTableIds: ["t9", "t1"] })]);
        await userEvent.click(seatGuest()!);
        await confirm();
        expect(h.seatReservation).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ id: "t9" })
        );
      });

      it("does not offer a guest who is hours away", async () => {
        await open([guest({ startTime: at(180), endTime: at(270) })]);
        expect(drawer().getByText("Elena Rostova")).toBeInTheDocument();
        expect(seatGuest()).toBeNull();
      });

      it("offers no seat while the joined party's own table is not free", async () => {
        const joined = guest({ tableId: "t9", combinedTableIds: ["t9", "t1"] });
        await open([joined], { t9: { status: "DIRTY" } });
        expect(drawer().getByText("Elena Rostova")).toBeInTheDocument();
        expect(seatGuest()).toBeNull();
      });

      it("shows who sits there now, not the party that left before them", async () => {
        const now = { id: "r2", startTime: at(-20), endTime: at(70), guestName: "Walk In" };
        await open([guest({ startTime: at(-60), endTime: at(30) }), guest(now)], {
          t1: { status: "OCCUPIED", updatedAt: at(-20) },
        });
        expect(drawer().getByText("Walk In")).toBeInTheDocument();
      });

      it("shows a guest seated before their time, not the party that left before them", async () => {
        const early = { id: "r2", startTime: at(15), endTime: at(105), guestName: "Early Guest" };
        await open([guest({ startTime: at(-75), endTime: at(75) }), guest(early)], {
          t1: { status: "OCCUPIED", updatedAt: at(-5) },
        });
        expect(drawer().getByText("Early Guest")).toBeInTheDocument();
      });

      it("names nobody whose booking ended before the table was taken (#14367)", async () => {
        await open([guest({ startTime: at(-420), endTime: at(-330) })], {
          t1: { status: "OCCUPIED", updatedAt: at(-5) },
        });
        expect(drawer().queryByText("Elena Rostova")).toBeNull();
      });

      it("shows the late guest who sits there, not the one due after them", async () => {
        const due = { id: "r2", startTime: at(-2), endTime: at(88), guestName: "Due Next" };
        await open([guest({ startTime: at(-60), endTime: at(5) }), guest(due)], {
          t1: { status: "OCCUPIED", updatedAt: at(-40) },
        });
        expect(drawer().getByText("Elena Rostova")).toBeInTheDocument();
      });

      it("shows the party the table history names, however late it was seated (#14828)", async () => {
        const due = { id: "r2", startTime: at(0), endTime: at(90), guestName: "Due Next" };
        const late = guest({ startTime: at(-95), endTime: at(-5), seatedTableIds: ["t1"] });
        await open([late, guest(due)], { t1: { status: "OCCUPIED", updatedAt: at(-3) } });
        expect(drawer().getByText("Elena Rostova")).toBeInTheDocument();
      });

      it("shows the next guest once a party has left or its booking is over", async () => {
        const next = { id: "r2", startTime: at(60), endTime: at(150), guestName: "Next Guest" };
        await open([
          guest({ leftTableIds: ["t1"] }),
          guest({ id: "r0", startTime: at(-100), endTime: at(-10) }),
          guest(next),
        ]);
        expect(drawer().getByText("Next Guest")).toBeInTheDocument();
      });
    });

    it("shows a joined booking on each of its tables (#14289)", async () => {
      h.tables.mockReturnValue(ok([{ ...table, status: "OCCUPIED" as const }]));
      h.reservations.mockReturnValue({
        ...ok([
          {
            id: "r1",
            tableId: "t9",
            combinedTableIds: ["t9", "t1"],
            status: "CONFIRMED",
            guestName: "Elena Rostova",
            partySize: 8,
            date: "2026-06-15",
            startTime: "2026-06-15T18:00:00.000Z",
            endTime: "2026-06-15T20:00:00.000Z",
          },
        ]),
        isFromCache: false,
        lastSyncedAt: undefined,
      });

      renderPage();
      await userEvent.click(screen.getByRole("button", { name: "select-t1" }));

      expect(screen.getByText("Elena Rostova")).toBeInTheDocument();
    });

    it("steps DIRTY -> READY -> AVAILABLE in one tap when Mark available is clicked", async () => {
      const dirtyTable = { ...table, status: "DIRTY" as const };
      h.tables.mockReturnValue(ok([dirtyTable]));

      renderPage();
      await userEvent.click(screen.getByRole("button", { name: "select-t1" }));
      await userEvent.click(screen.getByRole("button", { name: /mark available/i }));

      await waitFor(() => {
        expect(h.updateTableStatus).toHaveBeenNthCalledWith(1, { tableId: "t1", status: "READY" });
        expect(h.updateTableStatus).toHaveBeenNthCalledWith(2, {
          tableId: "t1",
          status: "AVAILABLE",
        });
      });
    });

    it("says the table is ready when only the second step to available fails", async () => {
      const dirtyTable = { ...table, status: "DIRTY" as const };
      h.tables.mockReturnValue(ok([dirtyTable]));
      h.updateTableStatus
        .mockResolvedValueOnce({ ...table, status: "READY" })
        .mockRejectedValueOnce(new Error("offline"));

      renderPage();
      await userEvent.click(screen.getByRole("button", { name: "select-t1" }));
      await userEvent.click(screen.getByRole("button", { name: /mark available/i }));

      expect(
        await screen.findByText(/is marked ready, but it couldn't be marked available/i)
      ).toBeInTheDocument();
    });

    it("syncs FloorPlanCanvas status color from table operational status after Seat walk-in and Mark needs bussing", async () => {
      h.tables.mockReturnValue(ok([{ ...table, status: "AVAILABLE" as const }]));
      const view = renderPage();
      expect(screen.getByTestId("canvas").dataset.t1Status).toBe("available");

      await userEvent.click(screen.getByRole("button", { name: "select-t1" }));
      await userEvent.click(screen.getByRole("button", { name: /seat walk-in/i }));
      expect(h.updateTableStatus).toHaveBeenCalledWith({ tableId: "t1", status: "OCCUPIED" });

      // Simulate useTables refetch returning OCCUPIED
      h.tables.mockReturnValue(ok([{ ...table, status: "OCCUPIED" as const }]));
      view.rerender(
        <MemoryRouter>
          <HostStandPage />
        </MemoryRouter>
      );
      expect(screen.getByTestId("canvas").dataset.t1Status).toBe("seated");

      await userEvent.click(screen.getByRole("button", { name: /mark needs bussing/i }));
      expect(h.updateTableStatus).toHaveBeenCalledWith({ tableId: "t1", status: "DIRTY" });

      // Simulate useTables refetch returning DIRTY
      h.tables.mockReturnValue(ok([{ ...table, status: "DIRTY" as const }]));
      view.rerender(
        <MemoryRouter>
          <HostStandPage />
        </MemoryRouter>
      );
      expect(screen.getByTestId("canvas").dataset.t1Status).toBe("needs-bussing");
    });
  });

  describe("chat focus publishing (#12944)", () => {
    function ChatFocusProbe() {
      const focus = useChatFocus();
      return <div data-testid="chat-focus">{focus ? JSON.stringify(focus) : "none"}</div>;
    }

    it("publishes the selected table and selected waitlist entry to chat focus", async () => {
      h.waitlist.mockReturnValue(ok([maya]));
      render(
        <MemoryRouter>
          <ChatFocusProbe />
          <HostStandPage />
        </MemoryRouter>
      );

      await userEvent.click(screen.getByTestId("waitlist-row-w1"));
      expect(screen.getByTestId("chat-focus").textContent).toBe(
        JSON.stringify({ kind: "waitlistEntry", id: "w1", label: "Maya" })
      );

      await userEvent.click(screen.getByRole("button", { name: "select-t1" }));
      expect(screen.getByTestId("chat-focus").textContent).toBe(
        JSON.stringify({ kind: "table", id: "t1", label: "Table T12" })
      );
    });
  });
});
