import { describe, it, expect, vi, beforeEach } from "vitest";
import { ApiClient } from "./client.js";
import { EventRequestsClient } from "./event-requests.js";

const mockFetch = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", mockFetch);

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

const summary = {
  id: "evr-1",
  guestName: "Ada",
  guestEmail: "ada@example.com",
  guestPhone: null,
  partySize: 24,
  requestedDate: "2027-03-14",
  occasion: null,
  budgetBand: null,
  notes: null,
  status: "NEW",
  createdAt: "2026-12-01T10:00:00.000Z",
};

const makeClient = () =>
  new EventRequestsClient(new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 }));

describe("EventRequestsClient", () => {
  beforeEach(() => mockFetch.mockReset());

  it("lists a venue's requests with the status and page query", async () => {
    const page = { data: [summary], meta: { page: 2, pageSize: 10, total: 11 } };
    mockFetch.mockResolvedValueOnce(jsonResponse(page));

    const result = await makeClient().list({ venueId: "v1", status: "NEW", page: 2, pageSize: 10 });

    const url = new URL(mockFetch.mock.calls[0]![0] as string);
    expect(url.pathname).toBe("/api/v1/event-requests");
    expect(url.searchParams.get("venueId")).toBe("v1");
    expect(url.searchParams.get("status")).toBe("NEW");
    expect(url.searchParams.get("page")).toBe("2");
    expect(result).toEqual(page);
  });

  it("gets one request, unwrapping data", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: summary }));

    const result = await makeClient().get("v1", "evr-1");

    const url = new URL(mockFetch.mock.calls[0]![0] as string);
    expect(url.pathname).toBe("/api/v1/event-requests/evr-1");
    expect(url.searchParams.get("venueId")).toBe("v1");
    expect(result).toEqual(summary);
  });

  it("reads the new-request count", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { count: 3 } }));

    expect(await makeClient().newCount("v1")).toBe(3);
    const url = new URL(mockFetch.mock.calls[0]![0] as string);
    expect(url.pathname).toBe("/api/v1/event-requests/new-count");
  });
});
