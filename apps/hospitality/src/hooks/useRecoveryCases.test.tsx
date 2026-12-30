import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { makeRecoveryCase } from "../components/recovery/recovery-fixtures.js";

const api = vi.hoisted(() => ({ list: vi.fn(), update: vi.fn(), listGuestNotes: vi.fn() }));
vi.mock("./useApiClient.js", () => ({ useApiClient: () => ({ recoveryCases: api }) }));

import { useGuestNotes, useRecoveryCases, useUpdateRecoveryCase } from "./useRecoveryCases.js";

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("useRecoveryCases", () => {
  beforeEach(() => {
    api.list.mockReset();
    api.update.mockReset();
  });

  it("lists the venue's cases", async () => {
    api.list.mockResolvedValue([makeRecoveryCase()]);
    const { result } = renderHook(() => useRecoveryCases({ venueId: "v1" }), { wrapper });

    await waitFor(() => expect(result.current.data).toHaveLength(1));
    expect(api.list).toHaveBeenCalledWith("v1");
  });

  it("does not fetch without a venue", () => {
    renderHook(() => useRecoveryCases({ venueId: "" }), { wrapper });

    expect(api.list).not.toHaveBeenCalled();
  });

  it("reads the venue's guest notes, and only with a venue (#15045)", async () => {
    api.listGuestNotes.mockResolvedValue([]);
    renderHook(() => useGuestNotes({ venueId: "" }), { wrapper });
    const { result } = renderHook(() => useGuestNotes({ venueId: "v1" }), { wrapper });

    await waitFor(() => expect(result.current.data).toEqual([]));
    expect(api.listGuestNotes.mock.calls).toEqual([["v1"]]);
  });

  it("updates a case through the venue-scoped client", async () => {
    api.update.mockResolvedValue(makeRecoveryCase({ status: "RESOLVED" }));
    const { result } = renderHook(() => useUpdateRecoveryCase(), { wrapper });

    await result.current.mutateAsync({ venueId: "v1", id: "rc_1", body: { status: "RESOLVED" } });

    expect(api.update).toHaveBeenCalledWith("v1", "rc_1", { status: "RESOLVED" });
  });
});
