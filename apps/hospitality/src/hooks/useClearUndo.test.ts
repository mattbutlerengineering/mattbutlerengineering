import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useClearUndo } from "./useClearUndo.js";

const h = vi.hoisted(() => ({ toast: vi.fn(), mutateAsync: vi.fn() }));
vi.mock("@mattbutlerengineering/rialto", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("./useTables.js", () => ({
  useUpdateTableStatus: () => ({ mutateAsync: h.mutateAsync }),
}));

const undo = { reservationId: "r1", forMs: 300_000 };

describe("useClearUndo (#14683)", () => {
  beforeEach(() => vi.clearAllMocks());

  const offer = () => {
    const { result } = renderHook(() => useClearUndo());
    act(() => result.current("t1", "Table 5", undo));
  };
  const clickUndo = () => act(async () => h.toast.mock.calls[0]![0].action.onClick());

  it("offers the undo until the booking is completed", () => {
    offer();
    expect(h.toast).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        title: expect.stringContaining("Table 5"),
        duration: 300_000,
        action: expect.objectContaining({ label: "Undo" }),
      })
    );
  });

  it("seats the party at the table again and says so", async () => {
    h.mutateAsync.mockResolvedValueOnce({});
    offer();
    await clickUndo();
    expect(h.mutateAsync).toHaveBeenCalledWith({
      tableId: "t1",
      status: "OCCUPIED",
      reservationId: "r1",
    });
    await waitFor(() =>
      expect(h.toast).toHaveBeenLastCalledWith({ title: expect.stringMatching(/back at Table 5/) })
    );
  });

  it("says so when it is too late", async () => {
    h.mutateAsync.mockRejectedValueOnce(new Error("conflict"));
    offer();
    await clickUndo();
    await waitFor(() =>
      expect(h.toast).toHaveBeenLastCalledWith(expect.objectContaining({ variant: "error" }))
    );
  });
});
