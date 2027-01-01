import { describe, it, expect, vi, beforeEach } from "vitest";
import { ApiClient, ApiValidationError } from "./client.js";
import { TablesClient } from "./tables.js";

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
  return new TablesClient(apiClient);
}

const fakePagination = {
  page: 1,
  limit: 10,
  total: 1,
  totalPages: 1,
  hasNext: false,
  hasPrev: false,
};

const fakeTable = {
  id: "t1",
  venueId: "v1",
  name: "Table 1",
  tableNumber: null,
  capacity: 4,
  minCovers: 2,
  maxCovers: 4,
  location: null,
  isActive: true,
  priority: 0,
  status: "AVAILABLE" as const,
  floorPlanId: null,
  shapeMetadata: null,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

describe("TablesClient", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  describe("list", () => {
    it("requests /api/v1/tables with no params by default", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ data: [fakeTable], pagination: fakePagination })
      );

      await makeClient().list();

      const [url] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/tables");
    });

    it("appends filter params when provided", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ data: [], pagination: { ...fakePagination, total: 0, totalPages: 0 } })
      );

      await makeClient().list({ venueId: "v1", activeOnly: true, page: 1, limit: 20 });

      const [url] = mockFetch.mock.calls[0]!;
      const parsed = new URL(url as string);
      expect(parsed.searchParams.get("venueId")).toBe("v1");
      expect(parsed.searchParams.get("activeOnly")).toBe("true");
      expect(parsed.searchParams.get("page")).toBe("1");
      expect(parsed.searchParams.get("limit")).toBe("20");
    });

    it("returns the paginated response", async () => {
      const body = { data: [fakeTable], pagination: fakePagination };
      mockFetch.mockResolvedValueOnce(jsonResponse(body));

      const result = await makeClient().list();
      expect(result).toEqual(body);
    });
  });

  describe("get", () => {
    it("requests GET /api/v1/tables/:id and unwraps data", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeTable }));

      const result = await makeClient().get("t1");

      const [url] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/tables/t1");
      expect(result).toEqual(fakeTable);
    });
  });

  describe("create", () => {
    it("sends POST /api/v1/tables with body", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeTable }));

      await makeClient().create({
        venueId: "v1",
        name: "Table 1",
        capacity: 4,
        minCovers: 2,
        maxCovers: 4,
      });

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/tables");
      expect(options?.method).toBe("POST");
      expect(JSON.parse(options?.body as string)).toMatchObject({ name: "Table 1" });
    });

    it("returns the created table", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeTable }));

      const result = await makeClient().create({
        venueId: "v1",
        name: "Table 1",
        capacity: 4,
        minCovers: 2,
        maxCovers: 4,
      });
      expect(result).toEqual(fakeTable);
    });
  });

  describe("update", () => {
    it("sends PATCH /api/v1/tables/:id", async () => {
      const updated = { ...fakeTable, name: "Table 1A" };
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: updated }));

      await makeClient().update("t1", { name: "Table 1A" });

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/tables/t1");
      expect(options?.method).toBe("PATCH");
    });
  });

  describe("delete", () => {
    it("sends DELETE /api/v1/tables/:id", async () => {
      mockFetch.mockResolvedValueOnce(new Response(null, { status: 204 }));

      await makeClient().delete("t1");

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/tables/t1");
      expect(options?.method).toBe("DELETE");
    });
  });

  describe("updateStatus", () => {
    it("sends PATCH /api/v1/tables/:id/status with status body", async () => {
      const updated = { ...fakeTable, status: "OCCUPIED" };
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: updated }));

      await makeClient().updateStatus("t1", "OCCUPIED");

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/tables/t1/status");
      expect(options?.method).toBe("PATCH");
      expect(JSON.parse(options?.body as string)).toEqual({ status: "OCCUPIED" });
    });

    it("returns the updated table", async () => {
      const updated = { ...fakeTable, status: "OCCUPIED" };
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: updated }));

      const result = await makeClient().updateStatus("t1", "OCCUPIED");
      expect(result).toEqual(updated);
    });
  });

  describe("changeStatus", () => {
    it("returns the table and how to take the clear back (#14683)", async () => {
      const table = { ...fakeTable, status: "DIRTY" };
      const undo = { reservationId: "r1", forMs: 300_000 };
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: table, undo }));

      expect(await makeClient().changeStatus("t1", "DIRTY")).toEqual({ table, undo });
    });

    it("sends the booking to seat again", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeTable }));

      await makeClient().changeStatus("t1", "OCCUPIED", "r1");

      expect(JSON.parse(mockFetch.mock.calls[0]![1]?.body as string)).toEqual({
        status: "OCCUPIED",
        reservationId: "r1",
      });
    });
  });

  describe("stepStatusBack (ADR-099)", () => {
    it("is offered with the change and sent as a step back", async () => {
      const stepBack = { status: "DIRTY", forMs: 300_000 };
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeTable, stepBack }));
      expect(await makeClient().changeStatus("t1", "READY")).toEqual({
        table: fakeTable,
        stepBack,
      });

      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeTable }));
      expect(await makeClient().stepStatusBack("t1", "DIRTY")).toEqual(fakeTable);
      expect(JSON.parse(mockFetch.mock.calls[1]![1]?.body as string)).toEqual({
        status: "DIRTY",
        stepBack: true,
      });
    });
  });

  describe("getStatuses", () => {
    it("requests GET /api/v1/venues/:venueId/table-statuses and unwraps data", async () => {
      const deltas = [
        { tableId: "t1", status: "available" },
        { tableId: "t2", status: "seated" },
      ];
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: deltas }));

      const result = await makeClient().getStatuses("v1");

      const [url] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/venues/v1/table-statuses");
      expect(result).toEqual(deltas);
    });

    it("throws ApiValidationError when receiving a malformed delta list", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: [{ tableId: "t1" }] }));

      await expect(makeClient().getStatuses("v1")).rejects.toBeInstanceOf(ApiValidationError);
    });
  });

  describe("path encoding", () => {
    it("encodes the id, since `client.call` interpolates it into the endpoint path", async () => {
      mockFetch.mockResolvedValueOnce(new Response(null, { status: 204 }));

      await makeClient().delete("t/1 x");

      const [url] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/tables/t%2F1%20x");
    });
  });

  describe("error handling", () => {
    it("propagates 404 errors", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ error: "Not Found", message: "Table not found", statusCode: 404 }, 404)
      );

      await expect(makeClient().get("bad")).rejects.toThrow();
    });

    it("propagates network errors", async () => {
      mockFetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));

      await expect(makeClient().list()).rejects.toThrow(TypeError);
    });
  });

  describe("schema validation", () => {
    it("throws ApiValidationError when get() receives a malformed table", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: { id: "t1" } }));

      await expect(makeClient().get("t1")).rejects.toBeInstanceOf(ApiValidationError);
    });

    it("throws ApiValidationError when list() receives the legacy demo-venue round shape (#10275)", async () => {
      const legacy = { ...fakeTable, shapeMetadata: { shape: "round", radius: 30, x: 80, y: 80 } };
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: [legacy], pagination: fakePagination }));

      await expect(makeClient().list()).rejects.toBeInstanceOf(ApiValidationError);
    });

    it("throws ApiValidationError when create() receives a malformed table", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: { id: "t1" } }));

      await expect(
        makeClient().create({ venueId: "v1", name: "Table 1", capacity: 4, minCovers: 2 })
      ).rejects.toBeInstanceOf(ApiValidationError);
    });

    it("throws ApiValidationError when updateStatus() receives a malformed table", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: { id: "t1" } }));

      await expect(makeClient().updateStatus("t1", "OCCUPIED")).rejects.toBeInstanceOf(
        ApiValidationError
      );
    });
  });
});
