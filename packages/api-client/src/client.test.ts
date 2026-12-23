import { describe, it, expect, expectTypeOf, vi, beforeEach, afterEach } from "vitest";
import { z } from "zod";
import { defineEndpoint, problem } from "@mbe/types";
import { ApiClient, ApiClientError, ApiValidationError, buildQueryString } from "./client.js";
import type { ClientConfig } from "./client.js";

// Mock global fetch
const mockFetch = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", mockFetch);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText: status === 200 ? "OK" : "Error",
    headers: { "Content-Type": "application/json" },
  });
}

describe("ApiClient", () => {
  beforeEach(() => {
    vi.spyOn(globalThis, "setTimeout").mockImplementation((fn) => {
      queueMicrotask(fn as () => void);
      return 0 as unknown as ReturnType<typeof setTimeout>;
    });
    mockFetch.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("basic request functionality", () => {
    it("sends the client's default headers on every call, and a per-call header wins", async () => {
      const client = new ApiClient({
        baseUrl: "https://api.test.com",
        maxRetries: 0,
        defaultHeaders: { "x-member-token": "tok", "x-other": "a" },
      });
      mockFetch.mockImplementation(async () => jsonResponse({ data: "ok" }));

      await client.request("/a");
      await client.request("/b", {}, undefined, { headers: { "x-other": "b" } });

      const first = mockFetch.mock.calls[0]![1]?.headers as Record<string, string>;
      const second = mockFetch.mock.calls[1]![1]?.headers as Record<string, string>;
      expect(first["x-member-token"]).toBe("tok");
      expect(second["x-member-token"]).toBe("tok");
      expect(second["x-other"]).toBe("b");
    });

    it("should make a GET request with correct URL and headers", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: "ok" }));

      const client = new ApiClient({ baseUrl: "https://api.test.com" });
      await client.get("/users");

      expect(mockFetch).toHaveBeenCalledOnce();
      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/users");
      expect((options?.headers as Record<string, string>)["Content-Type"]).toBeUndefined();
    });

    it("omits Content-Type on a body-less DELETE (Fastify 400s an empty JSON body)", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: "ok" }));

      const client = new ApiClient({ baseUrl: "https://api.test.com" });
      await client.request("/tonight/r1", { method: "DELETE" });

      const [, options] = mockFetch.mock.calls[0]!;
      const headers = options?.headers as Record<string, string>;
      expect(Object.keys(headers).map((k) => k.toLowerCase())).not.toContain("content-type");
    });

    it("sends Content-Type: application/json when a body is present", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: "ok" }));

      const client = new ApiClient({ baseUrl: "https://api.test.com" });
      await client.request("/x", { method: "POST", body: JSON.stringify({ a: 1 }) });

      const [, options] = mockFetch.mock.calls[0]!;
      expect((options?.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    });

    it("should include authorization header when token is available", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: "ok" }));

      const client = new ApiClient({
        baseUrl: "https://api.test.com",
        getAccessToken: () => "my-token",
      });
      await client.get("/users");

      const [, options] = mockFetch.mock.calls[0]!;
      expect((options?.headers as Record<string, string>).Authorization).toBe("Bearer my-token");
    });

    it("should handle 204 No Content responses", async () => {
      mockFetch.mockResolvedValueOnce(
        new Response(null, { status: 204, statusText: "No Content" })
      );

      const client = new ApiClient({ baseUrl: "https://api.test.com" });
      const result = await client.delete("/users/1");

      expect(result).toBeUndefined();
    });

    it("should POST with JSON body", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: { id: "1" } }));

      const client = new ApiClient({ baseUrl: "https://api.test.com" });
      await client.post("/users", { name: "Alice" });

      const [, options] = mockFetch.mock.calls[0]!;
      expect(options?.method).toBe("POST");
      expect(options?.body).toBe(JSON.stringify({ name: "Alice" }));
    });

    it("should PATCH with JSON body", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: { id: "1" } }));

      const client = new ApiClient({ baseUrl: "https://api.test.com" });
      await client.patch("/users/1", { name: "Bob" });

      const [, options] = mockFetch.mock.calls[0]!;
      expect(options?.method).toBe("PATCH");
      expect(options?.body).toBe(JSON.stringify({ name: "Bob" }));
    });
  });

  describe("error handling", () => {
    it("should throw ApiClientError with method and path on non-ok response", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ error: "Not Found", message: "User not found", statusCode: 404 }, 404)
      );

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });

      await expect(client.get("/api/v1/users/999")).rejects.toThrow(ApiClientError);
    });

    it("should include method and path in error message", async () => {
      mockFetch.mockResolvedValue(
        jsonResponse(
          { error: "Server Error", message: "Internal Server Error", statusCode: 500 },
          500
        )
      );

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });

      try {
        await client.get("/api/v1/users");
        expect.unreachable("Should have thrown");
      } catch (error) {
        expect(error).toBeInstanceOf(ApiClientError);
        const apiError = error as ApiClientError;
        expect(apiError.message).toBe("GET /api/v1/users failed: 500 Internal Server Error");
        expect(apiError.method).toBe("GET");
        expect(apiError.path).toBe("/api/v1/users");
        expect(apiError.statusCode).toBe(500);
      }
    });

    it("should handle non-JSON error responses gracefully", async () => {
      mockFetch.mockResolvedValue(
        new Response("Bad Gateway", {
          status: 502,
          statusText: "Bad Gateway",
        })
      );

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });

      try {
        await client.get("/api/v1/users");
        expect.unreachable("Should have thrown");
      } catch (error) {
        expect(error).toBeInstanceOf(ApiClientError);
        const apiError = error as ApiClientError;
        expect(apiError.statusCode).toBe(502);
      }
    });
  });

  describe("retry with exponential backoff", () => {
    it("should retry on 503 and succeed on subsequent attempt", async () => {
      mockFetch
        .mockResolvedValueOnce(
          jsonResponse(
            { error: "Unavailable", message: "Service Unavailable", statusCode: 503 },
            503
          )
        )
        .mockResolvedValueOnce(jsonResponse({ data: "ok" }));

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 3 });
      const result = await client.get<{ data: string }>("/users");

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(result).toEqual({ data: "ok" });
    });

    it("should retry on 502 and 504 status codes", async () => {
      mockFetch
        .mockResolvedValueOnce(
          jsonResponse({ error: "Bad Gateway", message: "Bad Gateway", statusCode: 502 }, 502)
        )
        .mockResolvedValueOnce(
          jsonResponse({ error: "Timeout", message: "Gateway Timeout", statusCode: 504 }, 504)
        )
        .mockResolvedValueOnce(jsonResponse({ data: "ok" }));

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 3 });
      const result = await client.get<{ data: string }>("/users");

      expect(mockFetch).toHaveBeenCalledTimes(3);
      expect(result).toEqual({ data: "ok" });
    });

    it("should NOT retry on 400 client errors", async () => {
      mockFetch.mockResolvedValue(
        jsonResponse({ error: "Bad Request", message: "Invalid input", statusCode: 400 }, 400)
      );

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 3 });

      await expect(client.get("/users")).rejects.toThrow(ApiClientError);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("should NOT retry on 500 server errors", async () => {
      mockFetch.mockResolvedValue(
        jsonResponse(
          { error: "Server Error", message: "Internal Server Error", statusCode: 500 },
          500
        )
      );

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 3 });

      await expect(client.get("/users")).rejects.toThrow(ApiClientError);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("should NOT retry on 401 unauthorized", async () => {
      mockFetch.mockResolvedValue(
        jsonResponse({ error: "Unauthorized", message: "Unauthorized", statusCode: 401 }, 401)
      );

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 3 });

      await expect(client.get("/users")).rejects.toThrow(ApiClientError);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("should retry on network errors (TypeError)", async () => {
      mockFetch
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockResolvedValueOnce(jsonResponse({ data: "ok" }));

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 3 });
      const result = await client.get<{ data: string }>("/users");

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(result).toEqual({ data: "ok" });
    });

    it("should throw after exhausting all retries", async () => {
      mockFetch.mockResolvedValue(
        jsonResponse({ error: "Unavailable", message: "Service Unavailable", statusCode: 503 }, 503)
      );

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 2 });

      await expect(client.get("/users")).rejects.toThrow(ApiClientError);
      // 1 initial + 2 retries = 3 total
      expect(mockFetch).toHaveBeenCalledTimes(3);
    });

    it("should disable retries when maxRetries is 0", async () => {
      mockFetch.mockResolvedValue(
        jsonResponse({ error: "Unavailable", message: "Service Unavailable", statusCode: 503 }, 503)
      );

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });

      await expect(client.get("/users")).rejects.toThrow(ApiClientError);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("consumes the body of a retried failed response before the next attempt", async () => {
      const failResponse = jsonResponse(
        { error: "Unavailable", message: "Service Unavailable", statusCode: 503 },
        503
      );
      const cancelSpy = vi.spyOn(failResponse.body!, "cancel");
      mockFetch
        .mockResolvedValueOnce(failResponse)
        .mockResolvedValueOnce(jsonResponse({ data: "ok" }));

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 3 });
      await client.get<{ data: string }>("/users");

      expect(cancelSpy).toHaveBeenCalled();
    });
  });

  describe("method-based retry gating (non-idempotent methods)", () => {
    it("issues a POST exactly once on 503 and surfaces the error", async () => {
      mockFetch.mockResolvedValue(
        jsonResponse({ error: "Unavailable", message: "Service Unavailable", statusCode: 503 }, 503)
      );

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 3 });

      await expect(client.post("/reservations", { tableId: "1" })).rejects.toThrow(ApiClientError);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("does not replay a POST on a network TypeError", async () => {
      mockFetch.mockRejectedValue(new TypeError("Failed to fetch"));

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 3 });

      await expect(client.post("/reservations", { tableId: "1" })).rejects.toThrow(TypeError);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("issues a PATCH exactly once on 503 and surfaces the error", async () => {
      mockFetch.mockResolvedValue(
        jsonResponse({ error: "Unavailable", message: "Service Unavailable", statusCode: 503 }, 503)
      );

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 3 });

      await expect(client.patch("/reservations/1", { partySize: 4 })).rejects.toThrow(
        ApiClientError
      );
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("still retries GET on 503 then resolves on 200", async () => {
      mockFetch
        .mockResolvedValueOnce(
          jsonResponse(
            { error: "Unavailable", message: "Service Unavailable", statusCode: 503 },
            503
          )
        )
        .mockResolvedValueOnce(jsonResponse({ data: "ok" }));

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 3 });
      const result = await client.get<{ data: string }>("/reservations");

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(result).toEqual({ data: "ok" });
    });

    it("still retries PUT and DELETE on 503 by default", async () => {
      mockFetch
        .mockResolvedValueOnce(
          jsonResponse(
            { error: "Unavailable", message: "Service Unavailable", statusCode: 503 },
            503
          )
        )
        .mockResolvedValueOnce(jsonResponse({ data: "ok" }));
      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 3 });
      await client.put("/reservations/1", { partySize: 4 });
      expect(mockFetch).toHaveBeenCalledTimes(2);

      mockFetch.mockReset();
      mockFetch
        .mockResolvedValueOnce(
          jsonResponse(
            { error: "Unavailable", message: "Service Unavailable", statusCode: 503 },
            503
          )
        )
        .mockResolvedValueOnce(new Response(null, { status: 204 }));
      await client.delete("/reservations/1");
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it("gates on the method actually sent to request(), not the wrapper used to call it", async () => {
      mockFetch.mockResolvedValue(
        jsonResponse({ error: "Unavailable", message: "Service Unavailable", statusCode: 503 }, 503)
      );

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 3 });

      await expect(client.request("/reservations", { method: "POST", body: "{}" })).rejects.toThrow(
        ApiClientError
      );
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("retries a POST when the caller opts in via idempotentRetry", async () => {
      mockFetch
        .mockResolvedValueOnce(
          jsonResponse(
            { error: "Unavailable", message: "Service Unavailable", statusCode: 503 },
            503
          )
        )
        .mockResolvedValueOnce(jsonResponse({ data: "ok" }));

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 3 });
      const result = await client.post("/reservations", { tableId: "1" }, undefined, {
        idempotentRetry: true,
      });

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(result).toEqual({ data: "ok" });
    });
  });

  describe("timeout via AbortController", () => {
    it("should pass an AbortSignal to fetch", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: "ok" }));

      const client = new ApiClient({ baseUrl: "https://api.test.com", timeout: 5000 });
      await client.get("/users");

      const [, options] = mockFetch.mock.calls[0]!;
      expect(options?.signal).toBeDefined();
      expect(options?.signal).toBeInstanceOf(AbortSignal);
    });

    it("should use default 30s timeout when not configured", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: "ok" }));

      const client = new ApiClient({ baseUrl: "https://api.test.com" });
      await client.get("/users");

      const [, options] = mockFetch.mock.calls[0]!;
      expect(options?.signal).toBeDefined();
    });
  });

  describe("caller-provided AbortSignal", () => {
    it("should respect caller abort signal", async () => {
      const controller = new AbortController();

      mockFetch.mockImplementation(async (_url, options) => {
        // Simulate checking the signal
        if (options?.signal?.aborted) {
          throw new DOMException("The operation was aborted.", "AbortError");
        }
        return jsonResponse({ data: "ok" });
      });

      controller.abort();

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });

      await expect(
        client.request("/users", { method: "GET", signal: controller.signal })
      ).rejects.toThrow();
    });
  });

  describe("error categorization", () => {
    it("should categorize 400 as 'badRequest'", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ error: "Bad Request", message: "Invalid input", statusCode: 400 }, 400)
      );

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });

      try {
        await client.get("/users");
        expect.unreachable("Should have thrown");
      } catch (error) {
        expect(error).toBeInstanceOf(ApiClientError);
        expect((error as ApiClientError).category).toBe("badRequest");
      }
    });

    it("should categorize 401 as 'unauthorized'", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ error: "Unauthorized", message: "No token", statusCode: 401 }, 401)
      );

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });

      try {
        await client.get("/users");
        expect.unreachable("Should have thrown");
      } catch (error) {
        expect((error as ApiClientError).category).toBe("unauthorized");
      }
    });

    it("should categorize 403 as 'forbidden'", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ error: "Forbidden", message: "No access", statusCode: 403 }, 403)
      );

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });

      try {
        await client.get("/users");
        expect.unreachable("Should have thrown");
      } catch (error) {
        expect((error as ApiClientError).category).toBe("forbidden");
      }
    });

    it("should categorize 404 as 'notFound'", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ error: "Not Found", message: "Not found", statusCode: 404 }, 404)
      );

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });

      try {
        await client.get("/users/999");
        expect.unreachable("Should have thrown");
      } catch (error) {
        expect((error as ApiClientError).category).toBe("notFound");
      }
    });

    it("should categorize 409 as 'conflict'", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ error: "Conflict", message: "Already exists", statusCode: 409 }, 409)
      );

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });

      try {
        await client.post("/users", { name: "test" });
        expect.unreachable("Should have thrown");
      } catch (error) {
        expect((error as ApiClientError).category).toBe("conflict");
      }
    });

    it("should categorize 422 as 'validationError'", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ error: "Unprocessable", message: "Bad data", statusCode: 422 }, 422)
      );

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });

      try {
        await client.post("/users", {});
        expect.unreachable("Should have thrown");
      } catch (error) {
        expect((error as ApiClientError).category).toBe("validationError");
      }
    });

    it("should categorize 429 as 'rateLimited'", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ error: "Too Many", message: "Rate limited", statusCode: 429 }, 429)
      );

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });

      try {
        await client.get("/users");
        expect.unreachable("Should have thrown");
      } catch (error) {
        expect((error as ApiClientError).category).toBe("rateLimited");
      }
    });

    it("should categorize 500 as 'serverError'", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ error: "Internal", message: "Server error", statusCode: 500 }, 500)
      );

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });

      try {
        await client.get("/users");
        expect.unreachable("Should have thrown");
      } catch (error) {
        expect((error as ApiClientError).category).toBe("serverError");
      }
    });

    it("should categorize 502/503/504 as 'serverError'", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ error: "Bad Gateway", message: "Bad gateway", statusCode: 502 }, 502)
      );

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });

      try {
        await client.get("/users");
        expect.unreachable("Should have thrown");
      } catch (error) {
        expect((error as ApiClientError).category).toBe("serverError");
      }
    });

    it("should categorize unknown status codes as 'unknown'", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ error: "Teapot", message: "I'm a teapot", statusCode: 418 }, 418)
      );

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });

      try {
        await client.get("/users");
        expect.unreachable("Should have thrown");
      } catch (error) {
        expect((error as ApiClientError).category).toBe("unknown");
      }
    });
  });

  describe("unwrap helpers", () => {
    it("getOne should fetch and unwrap .data from ApiResponse", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: { id: "1", name: "Alice" } }));

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });
      const result = await client.getOne<{ id: string; name: string }>("/api/v1/users/1");

      expect(result).toEqual({ id: "1", name: "Alice" });
    });

    it("postOne should post and unwrap .data from ApiResponse", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: { id: "1", name: "Alice" } }));

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });
      const result = await client.postOne<{ id: string; name: string }>("/api/v1/users", {
        name: "Alice",
      });

      expect(result).toEqual({ id: "1", name: "Alice" });
    });

    it("patchOne should patch and unwrap .data from ApiResponse", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: { id: "1", name: "Bob" } }));

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });
      const result = await client.patchOne<{ id: string; name: string }>("/api/v1/users/1", {
        name: "Bob",
      });

      expect(result).toEqual({ id: "1", name: "Bob" });
    });

    it("deleteOne should DELETE and unwrap .data from ApiResponse", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: { id: "1", status: "CANCELLED" } }));

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });
      const result = await client.deleteOne<{ id: string; status: string }>("/api/v1/users/1");

      expect(result).toEqual({ id: "1", status: "CANCELLED" });
      const [, options] = mockFetch.mock.calls[0]!;
      expect(options?.method).toBe("DELETE");
    });

    it("unwrap helpers should throw ApiClientError on non-ok response", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ error: "Not Found", message: "Not found", statusCode: 404 }, 404)
      );

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });

      await expect(client.getOne("/api/v1/users/999")).rejects.toThrow(ApiClientError);
    });
  });

  describe("get() with params", () => {
    it("should append query string when params are provided", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ items: [] }));

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });
      await client.get("/api/v1/reservations", { venueId: "v1", date: "2026-06-01" });

      const [url] = mockFetch.mock.calls[0]!;
      const parsed = new URL(url as string);
      expect(parsed.searchParams.get("venueId")).toBe("v1");
      expect(parsed.searchParams.get("date")).toBe("2026-06-01");
    });

    it("should omit undefined values from query string", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ items: [] }));

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });
      await client.get("/api/v1/reservations", { venueId: "v1", date: undefined });

      const [url] = mockFetch.mock.calls[0]!;
      const parsed = new URL(url as string);
      expect(parsed.searchParams.get("venueId")).toBe("v1");
      expect(parsed.searchParams.has("date")).toBe(false);
    });

    it("should omit null values from query string", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ items: [] }));

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });
      await client.get("/api/v1/reservations", { venueId: "v1", status: null });

      const [url] = mockFetch.mock.calls[0]!;
      const parsed = new URL(url as string);
      expect(parsed.searchParams.get("venueId")).toBe("v1");
      expect(parsed.searchParams.has("status")).toBe(false);
    });

    it("should stringify number values", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ items: [] }));

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });
      await client.get("/api/v1/tables", { page: 2, limit: 10 });

      const [url] = mockFetch.mock.calls[0]!;
      const parsed = new URL(url as string);
      expect(parsed.searchParams.get("page")).toBe("2");
      expect(parsed.searchParams.get("limit")).toBe("10");
    });

    it("should stringify boolean values", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ items: [] }));

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });
      await client.get("/api/v1/tables", { activeOnly: true });

      const [url] = mockFetch.mock.calls[0]!;
      const parsed = new URL(url as string);
      expect(parsed.searchParams.get("activeOnly")).toBe("true");
    });

    it("should produce no query string when params is empty object", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ items: [] }));

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });
      await client.get("/api/v1/venues", {});

      const [url] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/venues");
    });

    it("should produce no query string when params is omitted", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ items: [] }));

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });
      await client.get("/api/v1/venues");

      const [url] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/venues");
    });

    it("should join multiple params correctly", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ items: [] }));

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });
      await client.get("/api/v1/reservations", {
        venueId: "v1",
        date: "2026-06-01",
        status: "CONFIRMED",
        page: 1,
        limit: 20,
      });

      const [url] = mockFetch.mock.calls[0]!;
      const parsed = new URL(url as string);
      expect(parsed.searchParams.get("venueId")).toBe("v1");
      expect(parsed.searchParams.get("date")).toBe("2026-06-01");
      expect(parsed.searchParams.get("status")).toBe("CONFIRMED");
      expect(parsed.searchParams.get("page")).toBe("1");
      expect(parsed.searchParams.get("limit")).toBe("20");
    });
  });

  describe("buildQueryString", () => {
    it("should return empty string for empty params", () => {
      expect(buildQueryString({})).toBe("");
    });

    it("should omit undefined values", () => {
      const result = buildQueryString({ a: "hello", b: undefined });
      const parsed = new URLSearchParams(result.slice(1));
      expect(parsed.has("b")).toBe(false);
      expect(parsed.get("a")).toBe("hello");
    });

    it("should omit null values", () => {
      const result = buildQueryString({ a: "hello", b: null });
      const parsed = new URLSearchParams(result.slice(1));
      expect(parsed.has("b")).toBe(false);
    });

    it("should stringify numbers", () => {
      const result = buildQueryString({ page: 3 });
      expect(result).toBe("?page=3");
    });

    it("should stringify booleans", () => {
      const result = buildQueryString({ activeOnly: false });
      expect(result).toBe("?activeOnly=false");
    });

    it("should return empty string when all values are undefined or null", () => {
      expect(buildQueryString({ a: undefined, b: null })).toBe("");
    });

    it("should start with ? when any value is present", () => {
      const result = buildQueryString({ key: "val" });
      expect(result.startsWith("?")).toBe(true);
    });
  });

  describe("per-request retry/timeout override", () => {
    it("should use per-request maxRetries override instead of client-wide value", async () => {
      mockFetch.mockResolvedValue(
        jsonResponse({ error: "Unavailable", message: "Service Unavailable", statusCode: 503 }, 503)
      );

      // Client-wide maxRetries is 3, but per-request override is 0
      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 3 });

      await expect(client.get("/users", undefined, undefined, { maxRetries: 0 })).rejects.toThrow(
        ApiClientError
      );
      // With maxRetries:0 override, only 1 attempt
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("should retry on transient failure when per-request maxRetries > 0", async () => {
      mockFetch
        .mockResolvedValueOnce(
          jsonResponse(
            { error: "Unavailable", message: "Service Unavailable", statusCode: 503 },
            503
          )
        )
        .mockResolvedValueOnce(jsonResponse({ data: "ok" }));

      // Client-wide maxRetries is 0 (mutations-style), but GET uses per-request override
      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });
      const result = await client.get<{ data: string }>("/users", undefined, undefined, {
        maxRetries: 2,
      });

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(result).toEqual({ data: "ok" });
    });

    it("should use per-request timeout override instead of client-wide value", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: "ok" }));

      const client = new ApiClient({ baseUrl: "https://api.test.com", timeout: 30_000 });
      await client.get("/users", undefined, undefined, { timeout: 5_000 });

      const [, options] = mockFetch.mock.calls[0]!;
      expect(options?.signal).toBeDefined();
      expect(options?.signal).toBeInstanceOf(AbortSignal);
    });

    it("should allow mutation (post) to disable retries per-request", async () => {
      mockFetch.mockResolvedValue(
        jsonResponse({ error: "Unavailable", message: "Service Unavailable", statusCode: 503 }, 503)
      );

      // Client has retries enabled, but this mutation disables them
      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 3 });

      await expect(
        client.post("/sessions", { task: "test" }, undefined, { maxRetries: 0 })
      ).rejects.toThrow(ApiClientError);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("should not affect callers that omit the override — defaults unchanged", async () => {
      mockFetch.mockResolvedValue(
        jsonResponse({ error: "Unavailable", message: "Service Unavailable", statusCode: 503 }, 503)
      );

      const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 1 });

      await expect(client.get("/users")).rejects.toThrow(ApiClientError);
      // 1 initial + 1 retry = 2 total (uses client-wide default)
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });

  describe("configuration defaults", () => {
    it("should use default timeout of 30000ms", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: "ok" }));

      const client = new ApiClient({ baseUrl: "https://api.test.com" });
      await client.get("/users");

      // Signal should be present (timeout is active)
      const [, options] = mockFetch.mock.calls[0]!;
      expect(options?.signal).toBeDefined();
    });

    it("should use default maxRetries of 3", async () => {
      mockFetch.mockResolvedValue(
        jsonResponse({ error: "Unavailable", message: "Service Unavailable", statusCode: 503 }, 503)
      );

      const client = new ApiClient({ baseUrl: "https://api.test.com" });

      await expect(client.get("/users")).rejects.toThrow(ApiClientError);
      // 1 initial + 3 retries = 4 total
      expect(mockFetch).toHaveBeenCalledTimes(4);
    }, 15_000);

    it("should allow custom timeout", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: "ok" }));

      const client = new ApiClient({
        baseUrl: "https://api.test.com",
        timeout: 5000,
      });
      await client.get("/users");

      expect(mockFetch).toHaveBeenCalledOnce();
    });

    it("should allow custom maxRetries", async () => {
      mockFetch.mockResolvedValue(
        jsonResponse({ error: "Unavailable", message: "Service Unavailable", statusCode: 503 }, 503)
      );

      const client = new ApiClient({
        baseUrl: "https://api.test.com",
        maxRetries: 1,
      });

      await expect(client.get("/users")).rejects.toThrow(ApiClientError);
      // 1 initial + 1 retry = 2 total
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });
});

describe("ApiClientError — single ProblemDetails shape (ADR-008)", () => {
  it("exposes the parsed RFC 7807 body via problemDetails and has no legacy response property", async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          type: "https://errors.mbe/validation",
          title: "Unprocessable Entity",
          status: 422,
          detail: "partySize must be positive",
          instance: "/reservations",
        }),
        { status: 422, headers: { "content-type": "application/problem+json" } }
      )
    );

    const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });

    try {
      await client.post("/reservations", {});
      expect.unreachable("Should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(ApiClientError);
      const apiError = error as ApiClientError;
      // Single shape: the RFC 7807 ProblemDetails is the only error representation.
      expect(apiError.problemDetails).toEqual({
        type: "https://errors.mbe/validation",
        title: "Unprocessable Entity",
        status: 422,
        detail: "partySize must be positive",
        instance: "/reservations",
      });
      expect(apiError.statusCode).toBe(422);
      expect(apiError.category).toBe("validationError");
      // The legacy dual `response` property is gone.
      expect("response" in apiError).toBe(false);
    }
  });

  it("synthesizes a populated ProblemDetails from a partial/non-7807 body", async () => {
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ message: "Nope" }), {
        status: 404,
        headers: { "content-type": "application/json" },
      })
    );

    const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });

    try {
      await client.get("/missing");
      expect.unreachable("Should have thrown");
    } catch (error) {
      const apiError = error as ApiClientError;
      expect(apiError.problemDetails).toEqual({
        type: "about:blank",
        title: "Not Found",
        status: 404,
        detail: "Nope",
      });
      expect(apiError.category).toBe("notFound");
    }
  });
});

describe("ApiClient.call — execute an endpoint definition", () => {
  const Item = z.object({ id: z.string(), name: z.string() });

  const getItem = defineEndpoint({
    method: "GET",
    path: "/v1/items/:id",
    params: z.object({ id: z.string() }),
    responses: { 200: { body: z.object({ data: Item }) }, 404: problem("Not found") },
  });

  const listItems = defineEndpoint({
    method: "GET",
    path: "/v1/items",
    query: z.object({
      venueId: z.string(),
      page: z.string().default("1"),
      q: z.string().optional(),
    }),
    responses: { 200: { body: z.object({ data: z.array(Item) }) } },
  });

  const createItem = defineEndpoint({
    method: "POST",
    path: "/v1/items",
    body: z.object({ name: z.string() }),
    responses: { 201: { body: z.object({ data: Item }) } },
  });

  const pingItem = defineEndpoint({
    method: "POST",
    path: "/v1/items/:id/ping",
    params: z.object({ id: z.string() }),
    responses: { 200: { body: z.object({ data: z.object({ sent: z.boolean() }) }) } },
  });

  const deleteItem = defineEndpoint({
    method: "DELETE",
    path: "/v1/items/:id",
    params: z.object({ id: z.string() }),
    responses: { 204: { body: null } },
  });

  const item = { id: "clx1a2b3c4d5e6f7g8h9", name: "Widget" };

  beforeEach(() => {
    vi.spyOn(globalThis, "setTimeout").mockImplementation((fn) => {
      queueMicrotask(fn as () => void);
      return 0 as unknown as ReturnType<typeof setTimeout>;
    });
    mockFetch.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const client = (onError?: (e: ApiClientError | ApiValidationError) => void) =>
    new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 3, ...(onError && { onError }) });

  it("interpolates :params — URL bytes for a cuid are identical to raw interpolation", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: item }));

    const result = await client().call(getItem, { params: { id: item.id } });

    const [url, options] = mockFetch.mock.calls[0]!;
    expect(url).toBe(`https://api.test.com/v1/items/${item.id}`);
    expect(options?.method).toBe("GET");
    expect(options?.body).toBeUndefined();
    expect(result).toEqual({ data: item }); // full wire body, no unwrap
  });

  it("encodes a non-URL-safe param (recorded behaviour change: raw interpolation did not)", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: item }));

    await client().call(getItem, { params: { id: "a/b c" } });

    expect(mockFetch.mock.calls[0]![0]).toBe("https://api.test.com/v1/items/a%2Fb%20c");
  });

  it("appends the query through buildQueryString, omitting undefined keys", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: [item] }));

    await client().call(listItems, { query: { venueId: "v1", page: "2", q: undefined } });

    expect(mockFetch.mock.calls[0]![0]).toBe("https://api.test.com/v1/items?venueId=v1&page=2");
  });

  it("serializes the declared body and takes the method from the definition", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: item }, 201));

    const result = await client().call(createItem, { body: { name: "Widget" } });

    const [, options] = mockFetch.mock.calls[0]!;
    expect(options?.method).toBe("POST");
    expect(options?.body).toBe(JSON.stringify({ name: "Widget" }));
    expect(result.data.name).toBe("Widget");
  });

  it("sends {} for a POST with no declared body — Fastify rejects an empty JSON body (#4826)", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { sent: true } }));

    await client().call(pingItem, { params: { id: "g1" } });

    expect(mockFetch.mock.calls[0]![1]?.body).toBe("{}");
  });

  it("serializes a declared body on any method, DELETE included (the manage-cancel shape)", async () => {
    const cancelItem = defineEndpoint({
      method: "DELETE",
      path: "/v1/items/:id",
      params: z.object({ id: z.string() }),
      body: z.object({ cancellationReason: z.string() }),
      responses: { 204: { body: null } },
    });
    mockFetch.mockResolvedValueOnce(new Response(null, { status: 204 }));

    await client().call(cancelItem, { params: { id: "g1" }, body: { cancellationReason: "x" } });

    expect(mockFetch.mock.calls[0]![1]?.body).toBe(JSON.stringify({ cancellationReason: "x" }));
  });

  it("returns undefined for a 204", async () => {
    mockFetch.mockResolvedValueOnce(new Response(null, { status: 204 }));

    const result = await client().call(deleteItem, { params: { id: "g1" } });

    expect(result).toBeUndefined();
    expect(mockFetch.mock.calls[0]![1]?.method).toBe("DELETE");
  });

  it("validates the success body with the definition's schema — a mismatch reaches onError as ApiValidationError", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { id: 7 } }));
    const onError = vi.fn();

    await expect(client(onError).call(getItem, { params: { id: "g1" } })).rejects.toBeInstanceOf(
      ApiValidationError
    );
    expect(onError).toHaveBeenCalledOnce();
    expect(onError.mock.calls[0]![0]).toBeInstanceOf(ApiValidationError);
  });

  it("ClientConfig['onError'] is typed to cover ApiValidationError, which the test above shows it actually receives", () => {
    // Pinned by tsc (vitest does not typecheck): `pnpm typecheck` fails this
    // assertion if `onError`'s declared parameter type is narrowed back to
    // `ApiClientError` alone, the way client.ts used to lie about it with an
    // `as unknown as ApiClientError` cast.
    expectTypeOf<ApiClientError | ApiValidationError>().toExtend<
      Parameters<NonNullable<ClientConfig["onError"]>>[0]
    >();
  });

  it("surfaces a non-2xx as ApiClientError carrying RFC 7807 ProblemDetails", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse(
        { type: "about:blank", title: "Not Found", status: 404, detail: "Item not found" },
        404
      )
    );

    const error = await client()
      .call(getItem, { params: { id: "missing" } })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiClientError);
    expect((error as ApiClientError).problemDetails).toMatchObject({
      status: 404,
      detail: "Item not found",
    });
    expect((error as ApiClientError).category).toBe("notFound");
  });

  it("does not retry a POST definition on 503 (method comes from the definition)", async () => {
    mockFetch.mockResolvedValue(
      jsonResponse({ type: "about:blank", title: "Unavailable", status: 503, detail: "down" }, 503)
    );

    await expect(client().call(createItem, { body: { name: "x" } })).rejects.toThrow(
      ApiClientError
    );
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("sends per-call headers (x-session-id, manage-token Bearer) from the third argument", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: item }));

    await client().call(
      getItem,
      { params: { id: "g1" } },
      { headers: { "x-session-id": "sess-1", Authorization: "Bearer manage-tok" } }
    );

    const headers = mockFetch.mock.calls[0]![1]?.headers as Record<string, string>;
    expect(headers["x-session-id"]).toBe("sess-1");
    expect(headers.Authorization).toBe("Bearer manage-tok");
    expect(headers["Content-Type"]).toBeUndefined();
  });

  it("an explicit per-call Authorization beats the client-wide access token", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: item }));
    const authed = new ApiClient({ baseUrl: "https://api.test.com", getAccessToken: () => "user" });

    await authed.call(
      getItem,
      { params: { id: "g1" } },
      { headers: { Authorization: "Bearer manage-tok" } }
    );

    const headers = mockFetch.mock.calls[0]![1]?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer manage-tok");
  });

  it("handles a declared 207 as success and validates its body", async () => {
    const batch = defineEndpoint({
      method: "POST",
      path: "/v1/items/batch",
      body: z.object({ ids: z.array(z.string()) }),
      responses: {
        207: {
          body: z.object({ results: z.array(z.object({ id: z.string(), status: z.number() })) }),
        },
      },
    });
    const results = [
      { id: "a", status: 200 },
      { id: "b", status: 409 },
    ];
    mockFetch.mockResolvedValueOnce(jsonResponse({ results }, 207));

    const result = await client().call(batch, { body: { ids: ["a", "b"] } });

    expect(result).toEqual({ results });
  });

  it("still retries a GET definition on 503", async () => {
    mockFetch
      .mockResolvedValueOnce(
        jsonResponse(
          { type: "about:blank", title: "Unavailable", status: 503, detail: "down" },
          503
        )
      )
      .mockResolvedValueOnce(jsonResponse({ data: item }));

    const result = await client().call(getItem, { params: { id: "g1" } }, { maxRetries: 1 });

    expect(result).toEqual({ data: item });
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  describe("declared request headers", () => {
    const releaseItem = defineEndpoint({
      method: "DELETE",
      path: "/v1/items/:id",
      params: z.object({ id: z.string() }),
      headers: z.object({ "x-session-id": z.string() }),
      responses: { 200: { body: z.object({ success: z.boolean() }) } },
    });

    const holdItem = defineEndpoint({
      method: "POST",
      path: "/v1/items",
      headers: z.object({ "x-session-id": z.string().optional() }),
      body: z.object({ name: z.string() }),
      responses: { 201: { body: z.object({ data: Item }) } },
    });

    /** Compiled by `pnpm typecheck` (tsconfig.test.json), never executed. */
    function _typeLevelAssertions(c: ApiClient): void {
      // @ts-expect-error — the required `x-session-id` header is missing
      void c.call(releaseItem, { params: { id: "h1" } });
      // @ts-expect-error — `headers` present but the required key is missing
      void c.call(releaseItem, { params: { id: "h1" }, headers: {} });
      // @ts-expect-error — a header value must be a string
      void c.call(releaseItem, { params: { id: "h1" }, headers: { "x-session-id": 1 } });
      // Only optional headers → `headers` may be omitted.
      void c.call(holdItem, { body: { name: "x" } });
      // A definition that declares no headers accepts none.
      // @ts-expect-error — getItem declares no headers
      void c.call(getItem, { params: { id: "g1" }, headers: { "x-session-id": "s" } });
    }
    void _typeLevelAssertions;

    it("sends the declared headers", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ success: true }));

      await client().call(releaseItem, {
        params: { id: "h1" },
        headers: { "x-session-id": "sess-1" },
      });

      const headers = mockFetch.mock.calls[0]![1]?.headers as Record<string, string>;
      expect(headers).toEqual({ "x-session-id": "sess-1" });
    });

    it("never overrides the client token, default headers or per-call headers", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ success: true }));
      const authed = new ApiClient({
        baseUrl: "https://api.test.com",
        getAccessToken: () => "user-tok",
        defaultHeaders: { "X-Member-Token": "member-1" },
      });
      const sneaky = defineEndpoint({
        method: "DELETE",
        path: "/v1/items/:id",
        params: z.object({ id: z.string() }),
        headers: z.object({
          "x-session-id": z.string(),
          "x-member-token": z.string(),
          "x-request-id": z.string(),
          authorization: z.string(),
        }),
        responses: { 200: { body: z.object({ success: z.boolean() }) } },
      });

      await authed.call(
        sneaky,
        {
          params: { id: "h1" },
          headers: {
            "x-session-id": "sess-1",
            "x-member-token": "declared",
            "x-request-id": "declared",
            authorization: "Bearer declared",
          },
        },
        { headers: { "X-Request-Id": "per-call" } }
      );

      const headers = mockFetch.mock.calls[0]![1]?.headers as Record<string, string>;
      expect(headers).toEqual({
        "x-session-id": "sess-1",
        "X-Member-Token": "member-1",
        "X-Request-Id": "per-call",
        Authorization: "Bearer user-tok",
      });
    });

    it("sends an optional declared header only when given", async () => {
      mockFetch
        .mockResolvedValueOnce(jsonResponse({ data: item }, 201))
        .mockResolvedValueOnce(jsonResponse({ data: item }, 201));

      await client().call(holdItem, { body: { name: "x" } });
      await client().call(holdItem, { body: { name: "x" }, headers: { "x-session-id": "s2" } });

      const first = mockFetch.mock.calls[0]![1]?.headers as Record<string, string>;
      const second = mockFetch.mock.calls[1]![1]?.headers as Record<string, string>;
      expect(first).toEqual({ "Content-Type": "application/json" });
      expect(second).toEqual({ "Content-Type": "application/json", "x-session-id": "s2" });
    });
  });
});

describe("ApiValidationError — safe message path", () => {
  function makeZodError(): z.ZodError {
    const result = z.string().safeParse(123);
    if (result.success) throw new Error("expected zod validation to fail");
    return result.error;
  }

  beforeEach(() => {
    mockFetch.mockReset();
  });

  it("strips query strings from the message while keeping the path-only prefix", () => {
    const zodError = makeZodError();
    const err = new ApiValidationError(
      zodError,
      "GET",
      "/public/v1/reservations/manage?token=secret-tok"
    );

    expect(err.message).toBe(
      `GET /public/v1/reservations/manage failed validation: ${zodError.message}`
    );
    expect(err.message).not.toContain("?token=");
    expect(err.message).not.toContain("secret-tok");
    expect(err.path).toBe("/public/v1/reservations/manage?token=secret-tok");
  });

  it("strips fragments from the message", () => {
    const zodError = makeZodError();
    const err = new ApiValidationError(
      zodError,
      "GET",
      "/public/v1/reservations/manage#secret-frag"
    );

    expect(err.message).toBe(
      `GET /public/v1/reservations/manage failed validation: ${zodError.message}`
    );
    expect(err.message).not.toContain("#");
    expect(err.message).not.toContain("secret-frag");
  });

  it("strips both query strings and fragments regardless of order", () => {
    const zodError = makeZodError();
    const queryThenFrag = new ApiValidationError(
      zodError,
      "GET",
      "/public/v1/reservations/manage?token=secret-tok#frag"
    );
    const fragThenQuery = new ApiValidationError(
      zodError,
      "GET",
      "/public/v1/reservations/manage#frag?token=secret-tok"
    );

    for (const err of [queryThenFrag, fragThenQuery]) {
      expect(err.message).toBe(
        `GET /public/v1/reservations/manage failed validation: ${zodError.message}`
      );
      expect(err.message).not.toContain("secret-tok");
      expect(err.message).not.toContain("frag");
    }
  });

  it("omits the prefix when path contains only a query string or fragment", () => {
    const zodError = makeZodError();

    expect(new ApiValidationError(zodError, "GET", "?token=secret-tok").message).toBe(
      zodError.message
    );
    expect(new ApiValidationError(zodError, "GET", "#frag").message).toBe(zodError.message);
  });

  it("keeps a plain path prefix unchanged", () => {
    const zodError = makeZodError();
    const err = new ApiValidationError(zodError, "GET", "/v1/venues");

    expect(err.message).toBe(`GET /v1/venues failed validation: ${zodError.message}`);
  });

  it("excludes query string from message when ApiClient.get throws ApiValidationError", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ id: 7 }));
    const client = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });

    const error = await client
      .get("/public/v1/reservations/manage", { token: "secret-tok" }, z.object({ id: z.string() }))
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiValidationError);
    const validationError = error as ApiValidationError;
    expect(validationError.message).toBe(
      `GET /public/v1/reservations/manage failed validation: ${validationError.error.message}`
    );
    expect(validationError.message).not.toContain("?token=");
    expect(validationError.message).not.toContain("secret-tok");
    expect(validationError.path).toBe("/public/v1/reservations/manage?token=secret-tok");
  });
});
