import { describe, it, expect, vi, beforeEach } from "vitest";
import { ApiClient } from "./client.js";
import { ChatConversationsClient } from "./chat-conversations.js";

const mockFetch = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", mockFetch);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeClient() {
  return new ChatConversationsClient(new ApiClient({ baseUrl: "http://api.test", maxRetries: 0 }));
}

describe("ChatConversationsClient", () => {
  beforeEach(() => mockFetch.mockReset());

  it("lists the newest conversations of a venue", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ success: true, data: [{ id: "c1", title: "t", updatedAt: "2026-01-01" }] })
    );

    const rows = await makeClient().list("v1", { limit: 1 });

    const [url, init] = mockFetch.mock.calls[0]!;
    expect(url).toBe("http://api.test/api/gen/conversations?venueId=v1&limit=1");
    expect(init?.method).toBe("GET");
    expect(rows.map((r) => r.id)).toEqual(["c1"]);
  });

  it("creates a conversation and returns its id", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ success: true, data: { id: "c9" } }, 201));

    await expect(makeClient().create("v1")).resolves.toEqual({ id: "c9" });

    const [url, init] = mockFetch.mock.calls[0]!;
    expect(url).toBe("http://api.test/api/gen/conversations");
    expect(JSON.parse(String(init?.body))).toEqual({ venueId: "v1" });
  });

  it("reads a page before a position", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ success: true, data: { id: "c1", title: "t", messages: [] } })
    );

    await makeClient().get("c1", "v1", { before: 20, limit: 50 });

    expect(mockFetch.mock.calls[0]![0]).toBe(
      "http://api.test/api/gen/conversations/c1?venueId=v1&before=20&limit=50"
    );
  });

  it("puts a message under its key", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ success: true, data: null }));

    await makeClient().putMessage("c1", "k/1", {
      venueId: "v1",
      role: "user",
      content: "hi",
    });

    const [url, init] = mockFetch.mock.calls[0]!;
    expect(url).toBe("http://api.test/api/gen/conversations/c1/messages/k%2F1");
    expect(init?.method).toBe("PUT");
    expect(JSON.parse(String(init?.body))).toEqual({ venueId: "v1", role: "user", content: "hi" });
  });

  it("moves a proposal", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ success: true, data: null }));

    await makeClient().setProposal("c1", "k1", { venueId: "v1", state: "unconfirmed" });

    const [url, init] = mockFetch.mock.calls[0]!;
    expect(url).toBe("http://api.test/api/gen/conversations/c1/messages/k1/proposal");
    expect(init?.method).toBe("PATCH");
    expect(JSON.parse(String(init?.body))).toEqual({ venueId: "v1", state: "unconfirmed" });
  });
});
