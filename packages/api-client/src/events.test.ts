import { describe, it, expect, vi, beforeEach } from "vitest";
import { ApiClient } from "./client.js";
import { EventsClient } from "./events.js";

const mockFetch = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", mockFetch);

function makeClient() {
  const apiClient = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });
  return new EventsClient(apiClient);
}

describe("EventsClient", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  describe("presence", () => {
    it("POSTs the heartbeat to /api/v1/events/presence", async () => {
      mockFetch.mockResolvedValueOnce(new Response(null, { status: 204 }));

      await makeClient().presence({
        venueId: "v1",
        focus: { kind: "table", id: "t12" },
        action: "seating",
      });

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(new URL(url as string).pathname).toBe("/api/v1/events/presence");
      expect(options?.method).toBe("POST");
      expect(JSON.parse(options?.body as string)).toEqual({
        venueId: "v1",
        focus: { kind: "table", id: "t12" },
        action: "seating",
      });
    });

    it("sends a null focus for 'viewing, no focus'", async () => {
      mockFetch.mockResolvedValueOnce(new Response(null, { status: 204 }));

      await makeClient().presence({ venueId: "v1", focus: null, action: "viewing" });

      const [, options] = mockFetch.mock.calls[0]!;
      expect(JSON.parse(options?.body as string)).toEqual({
        venueId: "v1",
        focus: null,
        action: "viewing",
      });
    });
  });
});
