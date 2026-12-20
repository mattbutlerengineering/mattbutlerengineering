import { describe, it, expect, vi, beforeEach } from "vitest";
import { ApiClient } from "./client.js";
import { PreServiceNudgesClient } from "./pre-service-nudges.js";

const mockFetch = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", mockFetch);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeClient() {
  return new PreServiceNudgesClient(new ApiClient({ baseUrl: "http://api.test", maxRetries: 0 }));
}

describe("PreServiceNudgesClient", () => {
  beforeEach(() => mockFetch.mockReset());

  it("reads the nudges of a venue", async () => {
    const data = { serviceKey: "2026-12-19:v1", nudges: [], suppressedSignals: [] };
    mockFetch.mockResolvedValueOnce(jsonResponse({ success: true, data }));

    await expect(makeClient().get("v1")).resolves.toEqual(data);

    const [url, init] = mockFetch.mock.calls[0]!;
    expect(url).toBe("http://api.test/api/gen/pre-service-nudges?venueId=v1");
    expect(init?.method).toBe("GET");
  });

  it("dismisses a nudge for a service", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ success: true, data: { suppressed: false } }));

    await makeClient().dismiss({ venueId: "v1", signal: "overbooking", serviceKey: "k" });

    const [url, init] = mockFetch.mock.calls[0]!;
    expect(url).toBe("http://api.test/api/gen/pre-service-nudges/dismiss");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      venueId: "v1",
      signal: "overbooking",
      serviceKey: "k",
    });
  });

  it("re-enables a suppressed signal", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ success: true, data: null }));

    await makeClient().reenable({ venueId: "v1", signal: "vip_arrivals" });

    const [url, init] = mockFetch.mock.calls[0]!;
    expect(url).toBe("http://api.test/api/gen/pre-service-nudges/reenable");
    expect(init?.method).toBe("POST");
  });
});
