import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

const call = vi.hoisted(() => vi.fn());
const guests = vi.hoisted(() => ({
  update: vi.fn(),
  addNote: vi.fn(),
  list: vi.fn(async () => ({
    data: [],
    pagination: { page: 1, limit: 25, total: 0, totalPages: 0 },
  })),
  getSegments: vi.fn(async () => []),
}));
vi.mock("./useApiClient.js", () => ({ useApiClient: () => ({ client: { call }, guests }) }));

import { useBriefing } from "./useBriefing.js";
import { useGuestDirectory } from "./useGuestDirectory.js";
import { useAddStaffNote } from "./useGuests.js";
import { RESERVATIONS_QUERY_KEY } from "./useReservations.js";

describe("useBriefing", () => {
  beforeEach(() => call.mockReset());

  it("rereads the briefing when bookings change (#14969)", async () => {
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    call.mockResolvedValue({ data: [{ id: "r-1" }] });
    const { result } = renderHook(() => useBriefing({ date: "2026-07-10", venueId: "v-1" }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.data).toHaveLength(1));

    // What the live stream, a reconnect and a change on this device all do.
    call.mockResolvedValue({ data: [{ id: "r-1" }, { id: "r-2" }] });
    void client.invalidateQueries({ queryKey: [RESERVATIONS_QUERY_KEY] });
    await waitFor(() => expect(result.current.data).toHaveLength(2));
  });

  describe("when a guest's profile changes (#14982)", () => {
    afterEach(() => vi.useRealTimers());

    function open() {
      const client = new QueryClient();
      const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      );
      call.mockResolvedValue({ data: [{ id: "r-1" }] });
      return renderHook(
        () => ({
          briefing: useBriefing({ date: "2026-07-10", venueId: "v-1" }),
          // What the Guests page saves its profile drawer through.
          directory: useGuestDirectory({ venueId: "v-1" }),
          note: useAddStaffNote(),
        }),
        { wrapper }
      );
    }

    it("rereads after an edit or a staff note on this device", async () => {
      guests.update.mockResolvedValue({ id: "g-1" });
      guests.addNote.mockResolvedValue({ id: "g-1" });
      const { result } = open();
      await waitFor(() => expect(result.current.briefing.data).toHaveLength(1));

      await act(() =>
        result.current.directory.updateGuest("g-1", { dietaryRestrictions: ["Nuts"] })
      );
      await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
      await act(() => result.current.note.mutateAsync({ guestId: "g-1", text: "Window seat" }));
      await waitFor(() => expect(call).toHaveBeenCalledTimes(3));
    });

    it("rereads every five minutes, for edits made on another device", async () => {
      vi.useFakeTimers();
      open();
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(call).toHaveBeenCalledTimes(1);
      await act(() => vi.advanceTimersByTimeAsync(5 * 60_000));
      expect(call).toHaveBeenCalledTimes(2);
    });
  });
});
