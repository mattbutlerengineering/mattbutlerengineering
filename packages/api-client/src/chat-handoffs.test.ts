import { describe, it, expect, vi } from "vitest";
import { ChatHandoffsClient, type ChatHandoff } from "./chat-handoffs.js";
import type { ApiClient } from "./client.js";

const HANDOFF: ChatHandoff = {
  id: "ho_1",
  venueId: "v1",
  fromUserId: "u1",
  toUserId: "u2",
  toLabel: "Sam",
  reason: "Shift change",
  summary: "Table 14 hold",
  suggestedNextStep: "Confirm arrival",
  note: null,
  pendingActions: [],
  status: "open",
  claimedByUserId: null,
  createdAt: "2026-12-19T20:00:00.000Z",
  updatedAt: "2026-12-19T20:00:00.000Z",
};

describe("ChatHandoffsClient", () => {
  it("delegates list, create, claim, and resolve with venue scoping", async () => {
    const mockClient = {
      getOne: vi.fn().mockResolvedValue([HANDOFF]),
      postOne: vi.fn().mockResolvedValue(HANDOFF),
      patchOne: vi.fn().mockResolvedValue({ ...HANDOFF, status: "claimed" }),
    } as unknown as ApiClient;

    const client = new ChatHandoffsClient(mockClient);
    expect(await client.list("v1")).toEqual([HANDOFF]);
    expect(mockClient.getOne).toHaveBeenCalledWith("/api/gen/handoffs", { venueId: "v1" });

    expect(
      await client.create({
        venueId: "v1",
        reason: "Shift change",
        summary: "Table 14 hold",
        suggestedNextStep: "Confirm arrival",
      })
    ).toEqual(HANDOFF);
    expect(mockClient.postOne).toHaveBeenCalledWith("/api/gen/handoffs", {
      venueId: "v1",
      reason: "Shift change",
      summary: "Table 14 hold",
      suggestedNextStep: "Confirm arrival",
    });

    await client.claim("v1", "ho_1");
    expect(mockClient.patchOne).toHaveBeenCalledWith("/api/gen/handoffs/ho_1?venueId=v1", {
      action: "claim",
    });

    await client.resolve("v1", "ho_1");
    expect(mockClient.patchOne).toHaveBeenCalledWith("/api/gen/handoffs/ho_1?venueId=v1", {
      action: "resolve",
    });
  });
});
