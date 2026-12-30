import { describe, it, expect, vi, beforeEach } from "vitest";
import { ApiClient, ApiValidationError } from "./client.js";
import { RecoveryCasesClient } from "./recovery-cases.js";

const mockFetch = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", mockFetch);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText: status === 200 ? "OK" : "Error",
    headers: { "Content-Type": "application/json" },
  });
}

function makeClient() {
  const apiClient = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });
  return new RecoveryCasesClient(apiClient);
}

const fakeCase = {
  id: "case_1",
  venueId: "venue_1",
  status: "OPEN",
  source: "FEEDBACK",
  reservationId: "res_1",
  feedbackId: "fb_1",
  summary: "1-star feedback: cold food",
  evidenceSnapshot: {
    version: 1,
    assembledAt: "2026-05-26T00:00:00Z",
    venueId: "venue_1",
    reservation: null,
    timing: null,
    reservationEvents: [],
    tableEvents: [],
    waitlistEntries: [],
    deposit: null,
    feedback: null,
  },
  resolutionNote: null,
  resolvedBySub: null,
  resolvedAt: null,
  createdAt: "2026-05-26T00:00:00Z",
  updatedAt: "2026-05-26T00:00:00Z",
};

describe("RecoveryCasesClient", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  describe("list", () => {
    it("GETs /api/v1/recovery-cases?venueId= and returns the validated cases", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: [fakeCase] }));

      const result = await makeClient().list("venue_1");

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/recovery-cases?venueId=venue_1");
      expect(options?.method ?? "GET").toBe("GET");
      expect(result).toEqual([fakeCase]);
    });

    it("includes status when given", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: [] }));

      await makeClient().list("venue_1", { status: "OPEN" });

      const [url] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/recovery-cases?venueId=venue_1&status=OPEN");
    });
  });

  describe("listGuestNotes", () => {
    it("GETs the venue's guest notes and returns them (#15045)", async () => {
      const note = {
        id: "fb_1",
        rating: 5,
        tags: ["service"],
        comment: "Maria was wonderful.",
        submittedAt: "2026-12-29T15:00:00.000Z",
        reservation: {
          id: "res_1",
          guestName: null,
          date: "2026-12-28",
          startTime: "2026-12-29T00:30:00.000Z",
        },
      };
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: [note] }));

      expect(await makeClient().listGuestNotes("venue_1")).toEqual([note]);
      expect(mockFetch.mock.calls[0]![0]).toBe(
        "https://api.test.com/api/v1/recovery-cases/guest-notes?venueId=venue_1"
      );
    });
  });

  describe("get", () => {
    it("GETs /api/v1/recovery-cases/:id?venueId= and returns the validated case", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeCase }));

      const result = await makeClient().get("venue_1", "case_1");

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/recovery-cases/case_1?venueId=venue_1");
      expect(options?.method ?? "GET").toBe("GET");
      expect(result).toEqual(fakeCase);
    });

    it("throws ApiValidationError when the case envelope is malformed", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: { id: "case_1" } }));

      await expect(makeClient().get("venue_1", "case_1")).rejects.toBeInstanceOf(
        ApiValidationError
      );
    });
  });

  describe("create", () => {
    it("POSTs /api/v1/recovery-cases?venueId= with the body", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeCase }, 201));

      const result = await makeClient().create("venue_1", {
        summary: "Guest called about a cold entree",
        reservationId: "res_1",
      });

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/recovery-cases?venueId=venue_1");
      expect(options?.method).toBe("POST");
      expect(JSON.parse(options?.body as string)).toEqual({
        summary: "Guest called about a cold entree",
        reservationId: "res_1",
      });
      expect(result).toEqual(fakeCase);
    });
  });

  describe("update", () => {
    it("PATCHes /api/v1/recovery-cases/:id?venueId= with the body", async () => {
      const resolved = { ...fakeCase, status: "RESOLVED", resolutionNote: "Refunded in full." };
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: resolved }));

      const result = await makeClient().update("venue_1", "case_1", {
        status: "RESOLVED",
        resolutionNote: "Refunded in full.",
      });

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/recovery-cases/case_1?venueId=venue_1");
      expect(options?.method).toBe("PATCH");
      expect(JSON.parse(options?.body as string)).toEqual({
        status: "RESOLVED",
        resolutionNote: "Refunded in full.",
      });
      expect(result).toEqual(resolved);
    });

    it("surfaces a 409 conflict (already resolved/dismissed) as an ApiClientError", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse(
          { type: "about:blank", title: "Conflict", status: 409, detail: "Already closed" },
          409
        )
      );

      await expect(
        makeClient().update("venue_1", "case_1", { status: "RESOLVED" })
      ).rejects.toMatchObject({ statusCode: 409 });
    });
  });
});
