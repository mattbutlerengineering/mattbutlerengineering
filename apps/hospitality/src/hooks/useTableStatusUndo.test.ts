import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useTableStatusUndo } from "./useTableStatusUndo.js";

const h = vi.hoisted(() => ({ toast: vi.fn(), mutateAsync: vi.fn(), stepBack: vi.fn() }));
vi.mock("@mattbutlerengineering/rialto", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("./useTables.js", () => ({
  useUpdateTableStatus: () => ({ mutateAsync: h.mutateAsync }),
  useStepTableStatusBack: () => ({ mutateAsync: h.stepBack }),
}));

const undo = { reservationId: "r1", forMs: 300_000 };

describe("useTableStatusUndo", () => {
  beforeEach(() => vi.clearAllMocks());

  const offer = (change: object = { undo }) => {
    const { result } = renderHook(() => useTableStatusUndo());
    act(() => result.current({ id: "t1", name: "Table 5" }, "Table 5 marked ready.", change));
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

  describe("any other change (ADR-099)", () => {
    const stepBack = { status: "DIRTY", forMs: 300_000 };

    it("says what happened, with the undo, for 10 seconds", () => {
      offer({ stepBack });
      expect(h.toast).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          title: "Table 5 marked ready.",
          duration: 10_000,
          action: expect.objectContaining({ label: "Undo" }),
        })
      );
    });

    it("puts the status back and says so", async () => {
      h.stepBack.mockResolvedValueOnce({ id: "t1" });
      offer({ stepBack });
      await clickUndo();
      expect(h.stepBack).toHaveBeenCalledWith({ tableId: "t1", status: "DIRTY" });
      await waitFor(() =>
        expect(h.toast).toHaveBeenLastCalledWith({ title: expect.stringContaining("Table 5") })
      );
    });

    it("says so when somebody changed the table since", async () => {
      h.stepBack.mockRejectedValueOnce(new Error("conflict"));
      offer({ stepBack });
      await clickUndo();
      await waitFor(() =>
        expect(h.toast).toHaveBeenLastCalledWith(
          expect.objectContaining({
            variant: "error",
            description: expect.stringMatching(/changed since/),
          })
        )
      );
    });

    it("says nothing when the change cannot be taken back", () => {
      offer({});
      expect(h.toast).not.toHaveBeenCalled();
    });
  });
});
