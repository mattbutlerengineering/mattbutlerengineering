import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

const call = vi.hoisted(() => vi.fn());
vi.mock("./useApiClient.js", () => ({ useApiClient: () => ({ client: { call } }) }));

import { useBriefing } from "./useBriefing.js";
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
});
