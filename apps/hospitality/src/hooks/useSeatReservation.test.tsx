import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { ApiClientError } from "@mbe/api-client";
import type { Reservation, Table } from "@mbe/types";
import { useSeatReservation } from "./useSeatReservation.js";

const update = vi.fn();
const updateStatus = vi.fn();
const invalidateQueries = vi.fn();

vi.mock("./useApiClient.js", () => ({
  useApiClient: () => ({ reservations: { update }, tables: { updateStatus } }),
}));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries }) }));

function reservation(over: Partial<Reservation> = {}): Reservation {
  return { id: "r1", tableId: "t1", status: "CONFIRMED", partySize: 4, ...over } as Reservation;
}
const available = { id: "t1", status: "AVAILABLE" } as Table;
const occupied = { id: "t1", status: "OCCUPIED" } as Table;

function problem(status: number) {
  return new ApiClientError({ type: "about:blank", title: "Err", status, detail: "nope" });
}

async function run(r: Reservation, table: Table | undefined, calls = 1) {
  const { result } = renderHook(() => useSeatReservation());
  let outcome;
  await act(async () => {
    const pending = Array.from({ length: calls }, () => result.current.seat(r, table));
    outcome = (await Promise.all(pending))[0];
  });
  return outcome;
}

describe("useSeatReservation", () => {
  beforeEach(() => vi.clearAllMocks());

  it("marks the table occupied for a CONFIRMED booking without a status update", async () => {
    updateStatus.mockResolvedValue(undefined);
    const outcome = await run(reservation(), available);
    expect(update).not.toHaveBeenCalled();
    expect(updateStatus).toHaveBeenCalledWith("t1", "OCCUPIED");
    expect(outcome).toMatchObject({ kind: "seated" });
    expect(invalidateQueries).toHaveBeenCalledTimes(2);
  });

  it("confirms a PENDING booking first, then occupies the table", async () => {
    update.mockResolvedValue({ id: "r1", status: "CONFIRMED" });
    updateStatus.mockResolvedValue(undefined);
    await run(reservation({ status: "PENDING" }), available);
    expect(update).toHaveBeenCalledWith("r1", { status: "CONFIRMED" });
    expect(updateStatus).toHaveBeenCalledWith("t1", "OCCUPIED");
  });

  it("refuses a table that is already occupied, with no write", async () => {
    const outcome = await run(reservation(), occupied);
    expect(outcome).toMatchObject({ kind: "table-unavailable" });
    expect(update).not.toHaveBeenCalled();
    expect(updateStatus).not.toHaveBeenCalled();
  });

  it.each(["CANCELLED", "NO_SHOW", "COMPLETED"] as const)(
    "never writes for a %s booking",
    async (status) => {
      const outcome = await run(reservation({ status }), available);
      expect(outcome).toMatchObject({ kind: "not-seatable" });
      expect(update).not.toHaveBeenCalled();
      expect(updateStatus).not.toHaveBeenCalled();
    }
  );

  it("maps a 409 on the table write to table-unavailable and refreshes", async () => {
    updateStatus.mockRejectedValue(problem(409));
    const outcome = await run(reservation(), available);
    expect(outcome).toMatchObject({ kind: "table-unavailable" });
    expect(invalidateQueries).toHaveBeenCalledTimes(2);
  });

  it("maps a 409 on the booking update to already-seated", async () => {
    update.mockRejectedValue(problem(409));
    const outcome = await run(reservation({ status: "PENDING" }), available);
    expect(outcome).toMatchObject({ kind: "already-seated" });
    expect(updateStatus).not.toHaveBeenCalled();
  });

  it("maps other errors to failed", async () => {
    updateStatus.mockRejectedValue(problem(500));
    expect(await run(reservation(), available)).toMatchObject({ kind: "failed" });
  });

  it("sends one request when activated twice", async () => {
    updateStatus.mockResolvedValue(undefined);
    await run(reservation(), available, 2);
    expect(updateStatus).toHaveBeenCalledTimes(1);
  });
});
