import { describe, it, expect, vi } from "vitest";
import { TableCombinationsClient } from "./table-combinations.js";
import type { ApiClient } from "./client.js";

describe("TableCombinationsClient (#10483)", () => {
  it("delegates list, create, update, and delete through tableCombinationEndpoints", async () => {
    const sample = {
      id: "comb-1",
      venueId: "v1",
      name: "T1 + T2",
      tableIds: ["t1", "t2"],
      minSeats: 5,
      maxSeats: 8,
      isActive: true,
      createdAt: "2026-12-19T00:00:00.000Z",
      updatedAt: "2026-12-19T00:00:00.000Z",
    };
    const call = vi
      .fn()
      .mockResolvedValueOnce({ data: [sample] })
      .mockResolvedValueOnce({ data: sample })
      .mockResolvedValueOnce({ data: { ...sample, isActive: false } })
      .mockResolvedValueOnce(undefined);

    const api = new TableCombinationsClient({ call } as unknown as ApiClient);

    expect(await api.list("v1")).toEqual([sample]);
    expect(
      await api.create("v1", { name: "T1 + T2", tableIds: ["t1", "t2"], minSeats: 5, maxSeats: 8 })
    ).toEqual(sample);
    expect(await api.update("v1", "comb-1", { isActive: false })).toEqual({
      ...sample,
      isActive: false,
    });
    await api.delete("v1", "comb-1");
    expect(call).toHaveBeenCalledTimes(4);
  });
});
