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
  it("saves a proposal with the venue in the query", async () => {
    const proposal = {
      id: "evp-1",
      requestId: "evr-1",
      tableIds: ["t1"],
      seatCount: 8,
      pricePerHeadCents: 9000,
      minimumSpendCents: null,
      depositCents: 0,
      status: "DRAFT",
      createdAt: "2026-12-12T10:00:00.000Z",
    };
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: proposal }));
    const body = { tableIds: ["t1"], pricePerHeadCents: 9000, depositCents: 0 };

    const result = await makeClient().saveProposal("v1", "evr-1", body);

    expect(result).toEqual(proposal);
    const [url, init] = mockFetch.mock.calls[0] ?? [];
    expect(String(url)).toBe(
      "https://api.test.com/api/v1/event-requests/evr-1/proposals?venueId=v1"
    );
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual(body);
  });

  it("sends a proposal and returns its link", async () => {
    const sent = {
      proposal: {
        id: "evp-1",
        requestId: "evr-1",
        tableIds: ["t1"],
        seatCount: 8,
        pricePerHeadCents: null,
        minimumSpendCents: 100000,
        depositCents: 0,
        status: "SENT",
        createdAt: "2026-12-12T10:00:00.000Z",
      },
      link: "https://x.test/p/tok",
    };
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: sent }));

    const result = await makeClient().sendProposal("v1", "evr-1", "evp-1");

    expect(result).toEqual(sent);
    expect(String(mockFetch.mock.calls[0]?.[0])).toBe(
      "https://api.test.com/api/v1/event-requests/evr-1/proposals/evp-1/send?venueId=v1"
    );
  });

  it("creates a staff event inquiry with venueId in the query", async () => {
    const created = { ...summary, startTime: "18:00", endTime: "22:00" };
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: created }));
    const body = {
      guestName: "Ada",
      guestEmail: "ada@example.com",
      partySize: 24,
      requestedDate: "2027-03-14",
      startTime: "18:00",
      endTime: "22:00",
    };

    const result = await makeClient().create("v1", body);

    expect(result).toEqual(created);
    const [url, init] = mockFetch.mock.calls[0] ?? [];
    expect(String(url)).toBe("https://api.test.com/api/v1/event-requests?venueId=v1");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual(body);
  });

  it("reads the pipeline revenue summary", async () => {
    const pipeline = {
      newCount: 1,
      newRevenueCents: 175000,
      proposedCount: 1,
      proposedRevenueCents: 216000,
      acceptedCount: 1,
      acceptedRevenueCents: 500000,
      totalRevenueCents: 891000,
    };
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: pipeline }));

    expect(await makeClient().pipeline("v1")).toEqual(pipeline);
    const url = new URL(mockFetch.mock.calls[0]![0] as string);
    expect(url.pathname).toBe("/api/v1/event-requests/pipeline");
    expect(url.searchParams.get("venueId")).toBe("v1");
  });

  it("declines a request", async () => {
    const declined = { ...summary, status: "DECLINED" };
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: declined }));

    const result = await makeClient().decline("v1", "evr-1");

    expect(result).toEqual(declined);
    const [url, init] = mockFetch.mock.calls[0] ?? [];
    expect(String(url)).toBe("https://api.test.com/api/v1/event-requests/evr-1/decline?venueId=v1");
    expect(init?.method).toBe("POST");
  });

  it("lists proposals for a request", async () => {
    const proposals = [
      {
        id: "evp-1",
        requestId: "evr-1",
        tableIds: ["t1"],
        seatCount: 8,
        startTime: "18:00",
        endTime: "22:00",
        pricePerHeadCents: 9000,
        minimumSpendCents: null,
        depositCents: 50000,
        status: "SENT",
        createdAt: "2026-12-12T10:00:00.000Z",
      },
    ];
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: proposals }));

    expect(await makeClient().listProposals("v1", "evr-1")).toEqual(proposals);
    const url = new URL(mockFetch.mock.calls[0]![0] as string);
    expect(url.pathname).toBe("/api/v1/event-requests/evr-1/proposals");
    expect(url.searchParams.get("venueId")).toBe("v1");
  });

  it("reissues a shareable link for a sent proposal", async () => {
    const sent = {
      proposal: {
        id: "evp-1",
        requestId: "evr-1",
        tableIds: ["t1"],
        seatCount: 8,
        pricePerHeadCents: null,
        minimumSpendCents: 100000,
        depositCents: 0,
        status: "SENT",
        createdAt: "2026-12-12T10:00:00.000Z",
      },
      link: "https://x.test/p/new-tok",
    };
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: sent }));

    const result = await makeClient().reissueProposalLink("v1", "evr-1", "evp-1");

    expect(result).toEqual(sent);
    expect(String(mockFetch.mock.calls[0]?.[0])).toBe(
      "https://api.test.com/api/v1/event-requests/evr-1/proposals/evp-1/reissue-link?venueId=v1"
    );
  });
});
