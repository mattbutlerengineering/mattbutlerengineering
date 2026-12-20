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
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries }),
}));

function reservation(over: Partial<Reservation> = {}): Reservation {
  return { id: "r1", tableId: "t1", status: "PENDING", partySize: 2, ...over } as Reservation;
}
function table(over: Partial<Table> = {}): Table {
  return { id: "t1", status: "AVAILABLE", ...over } as Table;
}
function problem(status: number) {
  return new ApiClientError({ type: "about:blank", title: "Err", status, detail: "nope" });
}

async function run(r: Reservation, t: Table | undefined) {
  const { result } = renderHook(() => useSeatReservation());
  let outcome;
  await act(async () => {
    outcome = await result.current.seat(r, t);
  });
  return outcome;
}

describe("useSeatReservation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    update.mockResolvedValue({ id: "r1", status: "CONFIRMED" });
    updateStatus.mockResolvedValue(table({ status: "OCCUPIED" }));
  });

  it("confirms a PENDING reservation, then occupies the table, then invalidates", async () => {
    const outcome = await run(reservation(), table());
    expect(update).toHaveBeenCalledWith("r1", { status: "CONFIRMED" });
    expect(updateStatus).toHaveBeenCalledWith("t1", "OCCUPIED", "r1");
    expect(outcome).toMatchObject({ kind: "seated" });
    expect(invalidateQueries).toHaveBeenCalledTimes(2);
  });

  it("skips the confirm call for a CONFIRMED reservation", async () => {
    await run(reservation({ status: "CONFIRMED" }), table());
    expect(update).not.toHaveBeenCalled();
    expect(updateStatus).toHaveBeenCalledTimes(1);
  });

  it.each(["CANCELLED", "NO_SHOW", "COMPLETED"] as const)(
    "refuses a %s reservation with no write",
    async (status) => {
      const outcome = await run(reservation({ status }), table());
      expect(outcome).toEqual({ kind: "not-seatable" });
      expect(update).not.toHaveBeenCalled();
      expect(updateStatus).not.toHaveBeenCalled();
    }
  );

  it("refuses an occupied table with no write and refetches", async () => {
    const outcome = await run(reservation(), table({ status: "OCCUPIED" }));
    expect(outcome).toEqual({ kind: "table-unavailable" });
    expect(update).not.toHaveBeenCalled();
    expect(updateStatus).not.toHaveBeenCalled();
    expect(invalidateQueries).toHaveBeenCalledTimes(2);
  });

  it("treats a 409 on the confirm call as already seated", async () => {
    update.mockRejectedValue(problem(409));
    const outcome = await run(reservation(), table());
    expect(outcome).toMatchObject({ kind: "already-seated" });
    expect(updateStatus).not.toHaveBeenCalled();
  });

  it("maps a 409 on the table write to table-unavailable", async () => {
    updateStatus.mockRejectedValue(problem(409));
    const outcome = await run(reservation({ status: "CONFIRMED" }), table());
    expect(outcome).toMatchObject({ kind: "table-unavailable" });
  });

  it("maps any other error to failed and refetches", async () => {
    updateStatus.mockRejectedValue(problem(500));
    const outcome = await run(reservation({ status: "CONFIRMED" }), table());
    expect(outcome).toMatchObject({ kind: "failed" });
    expect(invalidateQueries).toHaveBeenCalledTimes(2);
  });

  it("sends one request set when called twice at once", async () => {
    let release: () => void = () => {};
    updateStatus.mockReturnValue(new Promise<void>((resolve) => (release = resolve)));
    const { result } = renderHook(() => useSeatReservation());
    let first, second;
    await act(async () => {
      const a = result.current.seat(reservation({ status: "CONFIRMED" }), table());
      const b = result.current.seat(reservation({ status: "CONFIRMED" }), table());
      release();
      [first, second] = await Promise.all([a, b]);
    });
    expect(first).toMatchObject({ kind: "seated" });
    expect(second).toEqual({ kind: "in-flight" });
    expect(updateStatus).toHaveBeenCalledTimes(1);
  });
});
