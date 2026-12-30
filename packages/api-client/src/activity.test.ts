import { describe, expect, it, vi } from "vitest";
import type { ApiClient } from "./client.js";
import { ActivityClient } from "./activity.js";

describe("ActivityClient", () => {
  it("sends a search with the codes of the entries shown for it (#14846)", async () => {
    const call = vi.fn().mockResolvedValue({ items: [] });
    await new ActivityClient({ call } as unknown as ApiClient).list({
      venueId: "v1",
      q: "sucia",
      shown: "table:DIRTY",
    });
    expect(call).toHaveBeenCalledWith(expect.anything(), {
      query: { venueId: "v1", q: "sucia", shown: "table:DIRTY" },
    });
  });
});
