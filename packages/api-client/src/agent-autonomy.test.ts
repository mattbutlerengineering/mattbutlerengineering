import { describe, it, expect, vi } from "vitest";
import { AgentAutonomyClient, type AgentAutonomySettings } from "./agent-autonomy.js";
import type { ApiClient } from "./client.js";

const SETTINGS: AgentAutonomySettings = {
  reservations: "confirm",
  availability: "confirm",
  menus: "observe",
  guests: "propose",
  settings: "confirm",
};

describe("AgentAutonomyClient", () => {
  it("delegates get and update with venueId scoping", async () => {
    const mockClient = {
      getOne: vi.fn().mockResolvedValue(SETTINGS),
      putOne: vi.fn().mockResolvedValue(SETTINGS),
    } as unknown as ApiClient;

    const client = new AgentAutonomyClient(mockClient);
    expect(await client.get("v1")).toEqual(SETTINGS);
    expect(mockClient.getOne).toHaveBeenCalledWith("/api/gen/autonomy", { venueId: "v1" });

    expect(await client.update("v1", { menus: "observe" })).toEqual(SETTINGS);
    expect(mockClient.putOne).toHaveBeenCalledWith("/api/gen/autonomy", {
      venueId: "v1",
      settings: { menus: "observe" },
    });
  });
});
