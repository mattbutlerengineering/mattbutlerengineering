import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { useTimelineData } from "./useTimelineData.js";
import { ApiClientError } from "@mbe/api-client";
import { EVENT_HOLD_RELEASE_REASONS, type Reservation, type Table } from "@mbe/types";

/* ── Mocks ──────────────────────────────────────────── */

const mockReservationsList = vi.fn();
const mockTablesList = vi.fn();
const mockReservationsUpdate = vi.fn();
const mockReservationsUpdateWithWarning = vi.fn();
const mockReservationsMarkNoShow = vi.fn();
const mockReservationsCancelWithReason = vi.fn();
const mockReservationsWalkIn = vi.fn();
const mockTablesUpdateStatus = vi.fn();

vi.mock("./useApiClient.js", () => ({
  useApiClient: () => ({
    reservations: {
      list: mockReservationsList,
      update: mockReservationsUpdate,
      updateWithWarning: mockReservationsUpdateWithWarning,
      markNoShow: mockReservationsMarkNoShow,
      cancelWithReason: mockReservationsCancelWithReason,
      walkIn: mockReservationsWalkIn,
    },
    tables: {
      list: mockTablesList,
      updateStatus: mockTablesUpdateStatus,
      changeStatus: mockTablesUpdateStatus,
    },
  }),
}));

/* ── Helpers ────────────────────────────────────────── */

function makeReservation(overrides: Partial<Reservation> = {}): Reservation {
  const todayStr = new Date().toLocaleDateString("en-CA");
  return {
    id: "r1",
    date: todayStr,
    startTime: "2026-05-10T18:00:00",
    endTime: "2026-05-10T20:00:00",
    partySize: 4,
    status: "CONFIRMED",
    notes: null,
    cancellationReason: null,
    cancellationNote: null,
    guestName: "Alice",
    guestEmail: null,
    guestPhone: null,
    guestId: null,
    userId: null,
    occasion: null,
    seatingPreference: null,
    tableId: "t1",
    venueId: "venue-1",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function makeTable(overrides: Partial<Table> = {}): Table {
  return {
    id: "t1",
    name: "Table 1",
    tableNumber: "T1",
    capacity: 4,
    minCovers: 1,
    maxCovers: null,
    location: null,
    isActive: true,
    priority: 1,
    status: "AVAILABLE",
    venueId: "venue-1",
    floorPlanId: null,
    shapeMetadata: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function createWrapper(
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client: queryClient }, children);
  };
}

/* ── Tests ──────────────────────────────────────────── */

describe("useTimelineData", () => {
  const todayStr = new Date().toLocaleDateString("en-CA");

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("query composition", () => {
    it("fetches reservations for the given venueId and date", async () => {
      const reservations = [makeReservation()];
      mockReservationsList.mockResolvedValue({ data: reservations });
      mockTablesList.mockResolvedValue({ data: [] });

      const { result } = renderHook(() => useTimelineData({ venueId: "venue-1", date: todayStr }), {
        wrapper: createWrapper(),
      });

      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(mockReservationsList).toHaveBeenCalledWith(
        expect.objectContaining({ venueId: "venue-1", date: todayStr })
      );
    });

    it("fetches tables for the given venueId", async () => {
      mockReservationsList.mockResolvedValue({ data: [] });
      mockTablesList.mockResolvedValue({ data: [makeTable()] });

      const { result } = renderHook(() => useTimelineData({ venueId: "venue-1", date: todayStr }), {
        wrapper: createWrapper(),
      });

      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(mockTablesList).toHaveBeenCalledWith(expect.objectContaining({ venueId: "venue-1" }));
    });

    it("returns sorted tables by priority desc then name asc", async () => {
      const tables = [
        makeTable({ id: "t3", name: "Charlie", tableNumber: "T3", priority: 1 }),
        makeTable({ id: "t1", name: "Alpha", tableNumber: "T1", priority: 2 }),
        makeTable({ id: "t2", name: "Bravo", tableNumber: "T2", priority: 2 }),
      ];
      mockReservationsList.mockResolvedValue({ data: [] });
      mockTablesList.mockResolvedValue({ data: tables });

      const { result } = renderHook(() => useTimelineData({ venueId: "venue-1", date: todayStr }), {
        wrapper: createWrapper(),
      });

      await waitFor(() => expect(result.current.isLoading).toBe(false));
      const ids = result.current.tables.map((t) => t.id);
      expect(ids).toEqual(["t1", "t2", "t3"]);
    });

    it("puts table 2 before table 10 (#14442)", async () => {
      const tables = ["10", "2"].map((n) => makeTable({ id: n, name: n, tableNumber: n }));
      mockReservationsList.mockResolvedValue({ data: [] });
      mockTablesList.mockResolvedValue({ data: tables });
      const { result } = renderHook(() => useTimelineData({ venueId: "venue-1", date: todayStr }), {
        wrapper: createWrapper(),
      });
      await waitFor(() => expect(result.current.tables.map((t) => t.id)).toEqual(["2", "10"]));
    });

    it("filters reservations to the selected date", async () => {
      const today = todayStr;
      const otherDay = "2026-01-01";
      const reservations = [
        makeReservation({ id: "r1", date: today }),
        makeReservation({ id: "r2", date: otherDay }),
      ];
      mockReservationsList.mockResolvedValue({ data: reservations });
      mockTablesList.mockResolvedValue({ data: [] });

      const { result } = renderHook(() => useTimelineData({ venueId: "venue-1", date: today }), {
        wrapper: createWrapper(),
      });

      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(result.current.reservations.every((r) => r.date === today)).toBe(true);
      expect(result.current.reservations.some((r) => r.id === "r2")).toBe(false);
    });

    it("returns combined loading state", async () => {
      mockReservationsList.mockReturnValue(new Promise(() => {}));
      mockTablesList.mockReturnValue(new Promise(() => {}));

      const { result } = renderHook(() => useTimelineData({ venueId: "venue-1", date: todayStr }), {
        wrapper: createWrapper(),
      });

      expect(result.current.isLoading).toBe(true);
    });

    it("returns combined fetch error (reservations)", async () => {
      mockReservationsList.mockRejectedValue(new Error("Reservations failed"));
      mockTablesList.mockResolvedValue({ data: [] });

      const { result } = renderHook(() => useTimelineData({ venueId: "venue-1", date: todayStr }), {
        wrapper: createWrapper(),
      });

      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(result.current.fetchError?.message).toBe("Reservations failed");
    });

    it("does not fetch when venueId is undefined", () => {
      const { result } = renderHook(() => useTimelineData({ venueId: undefined, date: todayStr }), {
        wrapper: createWrapper(),
      });

      expect(result.current.isLoading).toBe(false);
      expect(mockReservationsList).not.toHaveBeenCalled();
      expect(mockTablesList).not.toHaveBeenCalled();
    });

    it("exposes isFromCache=false and a lastSyncedAt once reservations fetch succeeds", async () => {
      mockReservationsList.mockResolvedValue({ data: [makeReservation()] });
      mockTablesList.mockResolvedValue({ data: [] });

      const { result } = renderHook(() => useTimelineData({ venueId: "venue-1", date: todayStr }), {
        wrapper: createWrapper(),
      });

      await waitFor(() => expect(result.current.isLoading).toBe(false));
      await waitFor(() => expect(result.current.lastSyncedAt).toBeDefined());
      expect(result.current.isFromCache).toBe(false);
    });
  });

  describe("mutation: seatGuest", () => {
    it("skips the status update for an already-CONFIRMED reservation (no CONFIRMED -> CONFIRMED edge server-side)", async () => {
      mockReservationsList.mockResolvedValue({ data: [] });
      mockTablesList.mockResolvedValue({ data: [] });
      mockReservationsUpdate.mockRejectedValue(
        new Error("Invalid transition CONFIRMED -> CONFIRMED")
      );
      mockTablesUpdateStatus.mockResolvedValue(undefined);

      const { result } = renderHook(() => useTimelineData({ venueId: "venue-1", date: todayStr }), {
        wrapper: createWrapper(),
      });

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      const confirmed = makeReservation({ status: "CONFIRMED" });
      let seated: Reservation | undefined;
      await act(async () => {
        seated = await result.current.seatGuest(confirmed);
      });

      expect(mockReservationsUpdate).not.toHaveBeenCalled();
      expect(mockTablesUpdateStatus).toHaveBeenCalledWith("t1", "OCCUPIED", "r1");
      expect(seated).toEqual(confirmed);
    });

    it("calls reservations.update and tables.updateStatus for a PENDING reservation then invalidates", async () => {
      mockReservationsList.mockResolvedValue({ data: [] });
      mockTablesList.mockResolvedValue({ data: [] });
      mockReservationsUpdate.mockResolvedValue({ id: "r1", status: "CONFIRMED" });
      mockTablesUpdateStatus.mockResolvedValue({});

      const { result } = renderHook(() => useTimelineData({ venueId: "venue-1", date: todayStr }), {
        wrapper: createWrapper(),
      });

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.seatGuest(makeReservation({ status: "PENDING" }));
      });

      expect(mockReservationsUpdate).toHaveBeenCalledWith("r1", { status: "CONFIRMED" });
      expect(mockTablesUpdateStatus).toHaveBeenCalledWith("t1", "OCCUPIED", "r1");
    });

    it("throws when seatGuest fails", async () => {
      mockReservationsList.mockResolvedValue({ data: [] });
      mockTablesList.mockResolvedValue({ data: [] });
      mockReservationsUpdate.mockRejectedValue(new Error("Seat failed"));

      const { result } = renderHook(() => useTimelineData({ venueId: "venue-1", date: todayStr }), {
        wrapper: createWrapper(),
      });

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await expect(
        act(async () => {
          await result.current.seatGuest(makeReservation({ status: "PENDING" }));
        })
      ).rejects.toThrow("Seat failed");
    });
  });

  describe("mutation: cancelReservation", () => {
    it("calls reservations.cancelWithReason then invalidates", async () => {
      mockReservationsList.mockResolvedValue({ data: [] });
      mockTablesList.mockResolvedValue({ data: [] });
      mockReservationsCancelWithReason.mockResolvedValue({});

      const { result } = renderHook(() => useTimelineData({ venueId: "venue-1", date: todayStr }), {
        wrapper: createWrapper(),
      });

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.cancelReservation("r1", {
          reason: "no_show",
          note: "test",
          quote: null,
        });
      });

      expect(mockReservationsCancelWithReason).toHaveBeenCalledWith("r1", {
        cancellationReason: "no_show",
        cancellationNote: "test",
      });
    });

    it("reads deposits again, because an event's deposit moves to another of its tables (#14702)", async () => {
      mockReservationsList.mockResolvedValue({ data: [] });
      mockTablesList.mockResolvedValue({ data: [] });
      mockReservationsCancelWithReason.mockResolvedValue({ id: "r1", status: "CANCELLED" });
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const otherTable = ["deposits", { reservationId: "r2" }];
      queryClient.setQueryData(otherTable, null);

      const { result } = renderHook(() => useTimelineData({ venueId: "venue-1", date: todayStr }), {
        wrapper: createWrapper(queryClient),
      });
      await act(async () => {
        await result.current.cancelReservation("r1", { reason: "other", note: "", quote: null });
      });

      expect(queryClient.getQueryState(otherTable)?.isInvalidated).toBe(true);
    });

    it("records the quoted fee in the cancellation note when a fee applies", async () => {
      mockReservationsList.mockResolvedValue({ data: [] });
      mockTablesList.mockResolvedValue({ data: [] });
      mockReservationsCancelWithReason.mockResolvedValue(makeReservation({ status: "CANCELLED" }));

      const { result } = renderHook(() => useTimelineData({ venueId: "venue-1", date: todayStr }), {
        wrapper: createWrapper(),
      });

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.cancelReservation("r1", {
          reason: "no_show",
          note: "guest was a no-show",
          quote: {
            fee: {
              feeType: "noshow",
              feeAmountCents: 5000,
              refundAmountCents: 0,
              depositAction: "forfeit",
            },
            label: "No-show fee: $50.00 forfeited — refund $0.00",
            currency: "usd",
          },
        });
      });

      expect(mockReservationsCancelWithReason).toHaveBeenCalledWith(
        "r1",
        expect.objectContaining({
          cancellationReason: "no_show",
          cancellationNote: expect.stringContaining("No-show fee: $50.00 forfeited"),
        })
      );
      // The staff-entered note is preserved, not overwritten by the audit line.
      expect(mockReservationsCancelWithReason).toHaveBeenCalledWith(
        "r1",
        expect.objectContaining({
          cancellationNote: expect.stringContaining("guest was a no-show"),
        })
      );
    });

    it("throws when cancelReservation fails", async () => {
      mockReservationsList.mockResolvedValue({ data: [] });
      mockTablesList.mockResolvedValue({ data: [] });
      mockReservationsCancelWithReason.mockRejectedValue(new Error("Cancel failed"));

      const { result } = renderHook(() => useTimelineData({ venueId: "venue-1", date: todayStr }), {
        wrapper: createWrapper(),
      });

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await expect(
        act(async () => {
          await result.current.cancelReservation("r1", {
            reason: "no_show",
            note: "",
            quote: null,
          });
        })
      ).rejects.toThrow("Cancel failed");
    });
  });

  describe("mutation: updateReservation", () => {
    it("returns the updated reservation and any warning about it (#14695)", async () => {
      mockReservationsList.mockResolvedValue({ data: [] });
      mockTablesList.mockResolvedValue({ data: [] });
      const updated = makeReservation({ partySize: 6 });
      mockReservationsUpdateWithWarning.mockResolvedValue({
        reservation: updated,
        warningCode: "DEPOSIT_WOULD_EXPIRE",
      });

      const { result } = renderHook(() => useTimelineData({ venueId: "venue-1", date: todayStr }), {
        wrapper: createWrapper(),
      });

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      let returnValue: unknown;
      await act(async () => {
        returnValue = await result.current.updateReservation("r1", { partySize: 6 });
      });

      expect(mockReservationsUpdateWithWarning).toHaveBeenCalledWith("r1", { partySize: 6 });
      expect(returnValue).toEqual({
        reservation: updated,
        warningCode: "DEPOSIT_WOULD_EXPIRE",
      });
    });
  });

  describe("mutation: markNoShow", () => {
    it("calls reservations.markNoShow and returns the reservation plus an optional warning (#5719 M2)", async () => {
      mockReservationsList.mockResolvedValue({ data: [] });
      mockTablesList.mockResolvedValue({ data: [] });
      const noShow = makeReservation({ status: "NO_SHOW" });
      mockReservationsMarkNoShow.mockResolvedValue({
        reservation: noShow,
        warning: "Deposit authorization is still pending — no charge was made.",
      });

      const { result } = renderHook(() => useTimelineData({ venueId: "venue-1", date: todayStr }), {
        wrapper: createWrapper(),
      });

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      let returnValue: { reservation: Reservation; warning?: string } | undefined;
      await act(async () => {
        returnValue = await result.current.markNoShow("r1", true);
      });

      expect(mockReservationsMarkNoShow).toHaveBeenCalledWith("r1", true);
      expect(returnValue?.reservation.status).toBe("NO_SHOW");
      expect(returnValue?.warning).toMatch(/pending/i);
    });
  });

  describe("mutation: createWalkIn", () => {
    it("calls reservations.walkIn then invalidates", async () => {
      mockReservationsList.mockResolvedValue({ data: [] });
      mockTablesList.mockResolvedValue({ data: [] });
      mockReservationsWalkIn.mockResolvedValue({ id: "r-walkin" });

      const { result } = renderHook(() => useTimelineData({ venueId: "venue-1", date: todayStr }), {
        wrapper: createWrapper(),
      });

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      const walkInData = { partySize: 2, tableId: "t1", venueId: "venue-1", guestName: "Walkin" };
      await act(async () => {
        await result.current.createWalkIn(walkInData);
      });

      expect(mockReservationsWalkIn).toHaveBeenCalledWith(walkInData);
    });

    it("forwards guestId to reservations.walkIn when the dialog supplies one (M3.2, SC8)", async () => {
      mockReservationsList.mockResolvedValue({ data: [] });
      mockTablesList.mockResolvedValue({ data: [] });
      mockReservationsWalkIn.mockResolvedValue({ id: "r-walkin" });

      const { result } = renderHook(() => useTimelineData({ venueId: "venue-1", date: todayStr }), {
        wrapper: createWrapper(),
      });

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.createWalkIn({
          partySize: 2,
          tableId: "t1",
          venueId: "venue-1",
          guestName: "Alice Johnson",
          guestId: "gst_1",
        });
      });

      expect(mockReservationsWalkIn).toHaveBeenCalledWith({
        partySize: 2,
        tableId: "t1",
        venueId: "venue-1",
        guestName: "Alice Johnson",
        guestId: "gst_1",
      });
    });

    it("sends no guestId key at all when the dialog omits it (SC7)", async () => {
      mockReservationsList.mockResolvedValue({ data: [] });
      mockTablesList.mockResolvedValue({ data: [] });
      mockReservationsWalkIn.mockResolvedValue({ id: "r-walkin" });

      const { result } = renderHook(() => useTimelineData({ venueId: "venue-1", date: todayStr }), {
        wrapper: createWrapper(),
      });

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.createWalkIn({ partySize: 2, tableId: "t1", venueId: "venue-1" });
      });

      expect(mockReservationsWalkIn).toHaveBeenCalledOnce();
      expect(mockReservationsWalkIn.mock.calls[0]![0]).not.toHaveProperty("guestId");
    });

    it("resolves to the created reservation so the page can select and focus it (item 15)", async () => {
      mockReservationsList.mockResolvedValue({ data: [] });
      mockTablesList.mockResolvedValue({ data: [] });
      const created = makeReservation({ id: "r-walkin", guestName: "Walkin", partySize: 2 });
      mockReservationsWalkIn.mockResolvedValue(created);

      const { result } = renderHook(() => useTimelineData({ venueId: "venue-1", date: todayStr }), {
        wrapper: createWrapper(),
      });

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      let returnValue: Reservation | undefined;
      await act(async () => {
        returnValue = await result.current.createWalkIn({
          partySize: 2,
          tableId: "t1",
          venueId: "venue-1",
          guestName: "Walkin",
        });
      });

      expect(returnValue).toEqual(created);
    });
  });

  describe("refetch", () => {
    it("refetches reservations and tables and resolves once both have settled", async () => {
      mockReservationsList.mockResolvedValue({ data: [] });
      mockTablesList.mockResolvedValue({ data: [] });

      const { result } = renderHook(() => useTimelineData({ venueId: "venue-1", date: todayStr }), {
        wrapper: createWrapper(),
      });

      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(mockReservationsList).toHaveBeenCalledTimes(1);
      expect(mockTablesList).toHaveBeenCalledTimes(1);

      await act(async () => {
        await result.current.refetch();
      });

      expect(mockReservationsList).toHaveBeenCalledTimes(2);
      expect(mockTablesList).toHaveBeenCalledTimes(2);
      expect(result.current.fetchError).toBeNull();
    });

    it("rejects when either query fails on refetch, so a Retry handler can stay silent", async () => {
      mockReservationsList.mockResolvedValue({ data: [] });
      mockTablesList.mockResolvedValue({ data: [] });

      const { result } = renderHook(() => useTimelineData({ venueId: "venue-1", date: todayStr }), {
        wrapper: createWrapper(),
      });

      await waitFor(() => expect(result.current.isLoading).toBe(false));
      mockTablesList.mockRejectedValue(new Error("Tables down"));

      let caught: unknown;
      await act(async () => {
        try {
          await result.current.refetch();
        } catch (err) {
          caught = err;
        }
      });
      expect(caught).toBeInstanceOf(Error);
      expect((caught as Error).message).toBe("Tables down");
      await waitFor(() => expect(result.current.fetchError?.message).toBe("Tables down"));
    });
  });

  describe("mutation: updateTableStatus", () => {
    it("changes the status then invalidates", async () => {
      mockReservationsList.mockResolvedValue({ data: [] });
      mockTablesList.mockResolvedValue({ data: [] });
      mockTablesUpdateStatus.mockResolvedValue({});

      const { result } = renderHook(() => useTimelineData({ venueId: "venue-1", date: todayStr }), {
        wrapper: createWrapper(),
      });

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.updateTableStatus("t1", "OCCUPIED");
      });

      expect(mockTablesUpdateStatus).toHaveBeenCalledWith("t1", "OCCUPIED");
    });
  });

  describe("a write refused because the floor has changed (#14731)", () => {
    const load = async () => {
      mockReservationsList.mockResolvedValue({ data: [] });
      mockTablesList.mockResolvedValue({ data: [] });
      const { result } = renderHook(() => useTimelineData({ venueId: "venue-1", date: todayStr }), {
        wrapper: createWrapper(),
      });
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      mockReservationsList.mockClear();
      mockTablesList.mockClear();
      return result;
    };
    const refusal = (status: number) =>
      new ApiClientError({ type: "about:blank", title: "Err", status, detail: "nope" });
    const walkIn = { partySize: 2, tableId: "t1", venueId: "venue-1" };

    it("reads the tables and bookings again after a 409, and still reports it", async () => {
      const result = await load();
      const error = refusal(409);
      mockReservationsWalkIn.mockRejectedValue(error);
      await act(async () => {
        await expect(result.current.createWalkIn(walkIn)).rejects.toBe(error);
      });
      await waitFor(() => expect(mockTablesList).toHaveBeenCalled());
      expect(mockReservationsList).toHaveBeenCalled();

      mockTablesList.mockClear();
      mockTablesUpdateStatus.mockRejectedValue(error);
      await act(async () => {
        await expect(result.current.updateTableStatus("t1", "OCCUPIED")).rejects.toBe(error);
      });
      await waitFor(() => expect(mockTablesList).toHaveBeenCalled());
    });

    it("reads nothing again after another kind of failure", async () => {
      const result = await load();
      mockReservationsWalkIn.mockRejectedValue(refusal(500));
      await act(async () => {
        await expect(result.current.createWalkIn(walkIn)).rejects.toThrow();
      });
      expect(mockTablesList).not.toHaveBeenCalled();
    });
  });

  describe("released Big Table holds (#15682)", () => {
    it.each(EVENT_HOLD_RELEASE_REASONS)(
      "leaves tables let go with %s out of the returned list",
      async (cancellationReason) => {
        mockReservationsList.mockResolvedValue({
          data: [
            makeReservation({ id: "kept", status: "CANCELLED", cancellationReason: "guest asked" }),
            makeReservation({ id: "hold", status: "CANCELLED", cancellationReason }),
          ],
        });
        mockTablesList.mockResolvedValue({ data: [] });

        const { result } = renderHook(
          () => useTimelineData({ venueId: "venue-1", date: todayStr }),
          { wrapper: createWrapper() }
        );

        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(result.current.reservations.map((r) => r.id)).toEqual(["kept"]);
      }
    );
  });

  describe("stats computation", () => {
    it("computes correct stats from reservations", async () => {
      const reservations = [
        makeReservation({ id: "r1", status: "CONFIRMED", partySize: 4, date: todayStr }),
        makeReservation({ id: "r2", status: "PENDING", partySize: 2, date: todayStr }),
        makeReservation({ id: "r3", status: "CANCELLED", partySize: 3, date: todayStr }),
      ];
      mockReservationsList.mockResolvedValue({ data: reservations });
      mockTablesList.mockResolvedValue({ data: [] });

      const { result } = renderHook(() => useTimelineData({ venueId: "venue-1", date: todayStr }), {
        wrapper: createWrapper(),
      });

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      expect(result.current.stats.confirmed).toBe(1);
      expect(result.current.stats.pending).toBe(1);
      expect(result.current.stats.total).toBe(2); // the Dashboard counts the same way (#15329)
      expect(result.current.stats.totalCovers).toBe(6); // 4 + 2 (CANCELLED excluded)
    });

    it("keeps a NO_SHOW reservation in the returned list — only excluded from the totalCovers count (#5725 item 1)", async () => {
      const reservations = [
        makeReservation({ id: "r1", status: "CONFIRMED", partySize: 4, date: todayStr }),
        makeReservation({ id: "r2", status: "NO_SHOW", partySize: 2, date: todayStr }),
      ];
      mockReservationsList.mockResolvedValue({ data: reservations });
      mockTablesList.mockResolvedValue({ data: [] });

      const { result } = renderHook(() => useTimelineData({ venueId: "venue-1", date: todayStr }), {
        wrapper: createWrapper(),
      });

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      // Still selectable/inspectable — the block does not disappear from the grid.
      expect(result.current.reservations.map((r) => r.id)).toContain("r2");
      // Excluded from the "covers expected tonight" count — a no-show party
      // never sat down, so it shouldn't count toward tonight's covers.
      expect(result.current.stats.totalCovers).toBe(4);
    });
  });
});
