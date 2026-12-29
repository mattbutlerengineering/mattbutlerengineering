import type { FastifyReply, FastifyRequest } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SseConnectionManager, DEFAULT_SSE_CONFIG } from "./sse-connection-manager.js";

/** An open request from a venue whose devices all share one address. */
function requestFrom(sub?: string) {
  return {
    ip: "10.0.0.1",
    ...(sub === undefined ? {} : { user: { raw: { sub } } }),
    raw: { on: vi.fn() },
    log: { info: vi.fn(), warn: vi.fn() },
    headers: {},
  } as unknown as FastifyRequest;
}
const reply = {
  hijack: vi.fn(),
  raw: {
    writableEnded: false,
    writeHead: vi.fn(),
    write: vi.fn(() => true),
    end: vi.fn(),
    on: vi.fn(),
  },
} as unknown as FastifyReply;

describe("SseConnectionManager", () => {
  describe("accept (#14757)", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    const openStreams = (manager: SseConnectionManager, count: number, sub?: string) =>
      Array.from({ length: count }, () => manager.accept(requestFrom(sub), reply).ok);

    it("gives an eleventh screen on one shared login live updates", () => {
      expect(openStreams(new SseConnectionManager(), 11, "auth0|host")).not.toContain(false);
    });

    it("counts each person apart, whatever address they share", () => {
      const manager = new SseConnectionManager({ maxConnectionsPerPerson: 2 });
      openStreams(manager, 2, "auth0|host");

      expect(openStreams(manager, 1, "auth0|host")).toEqual([false]);
      expect(openStreams(manager, 1, "auth0|manager")).toEqual([true]);
    });
  });

  describe("register", () => {
    it("allows connections under the per-person limit", () => {
      const manager = new SseConnectionManager({ maxConnectionsPerPerson: 3 });

      const r1 = manager.register("user:a");
      const r2 = manager.register("user:a");
      const r3 = manager.register("user:a");

      expect(r1.allowed).toBe(true);
      expect(r2.allowed).toBe(true);
      expect(r3.allowed).toBe(true);
      expect(manager.totalConnections).toBe(3);
    });

    it("rejects connections exceeding the per-person limit", () => {
      const manager = new SseConnectionManager({ maxConnectionsPerPerson: 2 });

      manager.register("user:a");
      manager.register("user:a");
      const r3 = manager.register("user:a");

      expect(r3.allowed).toBe(false);
      if (!r3.allowed) {
        expect(r3.reason).toContain("2/2");
      }
    });

    it("tracks connections per-person independently", () => {
      const manager = new SseConnectionManager({ maxConnectionsPerPerson: 1 });

      const r1 = manager.register("user:a");
      const r2 = manager.register("user:b");

      expect(r1.allowed).toBe(true);
      expect(r2.allowed).toBe(true);
      expect(manager.totalConnections).toBe(2);
    });

    it("returns frozen connection objects", () => {
      const manager = new SseConnectionManager();
      const result = manager.register("user:a");

      expect(result.allowed).toBe(true);
      if (result.allowed) {
        expect(Object.isFrozen(result.connection)).toBe(true);
      }
    });
  });

  describe("unregister", () => {
    it("removes a connection by ID", () => {
      const manager = new SseConnectionManager({ maxConnectionsPerPerson: 1 });
      const result = manager.register("user:a");
      expect(result.allowed).toBe(true);

      if (result.allowed) {
        manager.unregister(result.connection.id);
      }

      expect(manager.totalConnections).toBe(0);

      // Should allow a new connection for the same person
      const r2 = manager.register("user:a");
      expect(r2.allowed).toBe(true);
    });

    it("is a no-op for unknown IDs", () => {
      const manager = new SseConnectionManager();
      manager.register("user:a");

      manager.unregister("nonexistent");
      expect(manager.totalConnections).toBe(1);
    });
  });

  describe("countFor", () => {
    it("returns zero for unknown people", () => {
      const manager = new SseConnectionManager();
      expect(manager.countFor("user:z")).toBe(0);
    });

    it("counts connections for a specific person", () => {
      const manager = new SseConnectionManager();
      manager.register("user:a");
      manager.register("user:a");
      manager.register("user:b");

      expect(manager.countFor("user:a")).toBe(2);
      expect(manager.countFor("user:b")).toBe(1);
    });
  });

  describe("isExpired", () => {
    it("returns true for connections past their max lifetime", () => {
      const manager = new SseConnectionManager({ connectionTimeoutMs: 1000 });
      const result = manager.register("user:a");

      expect(result.allowed).toBe(true);
      if (result.allowed) {
        const futureTime = Date.now() + 1001;
        expect(manager.isExpired(result.connection.id, futureTime)).toBe(true);
      }
    });

    it("returns false for connections within their lifetime", () => {
      const manager = new SseConnectionManager({ connectionTimeoutMs: 60000 });
      const result = manager.register("user:a");

      expect(result.allowed).toBe(true);
      if (result.allowed) {
        expect(manager.isExpired(result.connection.id)).toBe(false);
      }
    });

    it("returns true for unknown connection IDs", () => {
      const manager = new SseConnectionManager();
      expect(manager.isExpired("nonexistent")).toBe(true);
    });
  });

  describe("getConfig", () => {
    it("returns frozen config", () => {
      const manager = new SseConnectionManager();
      const config = manager.getConfig();
      expect(Object.isFrozen(config)).toBe(true);
    });

    it("uses defaults when no overrides provided", () => {
      const manager = new SseConnectionManager();
      const config = manager.getConfig();

      expect(config.maxConnectionsPerPerson).toBe(DEFAULT_SSE_CONFIG.maxConnectionsPerPerson);
      expect(config.connectionTimeoutMs).toBe(DEFAULT_SSE_CONFIG.connectionTimeoutMs);
      expect(config.maxEventBufferSize).toBe(DEFAULT_SSE_CONFIG.maxEventBufferSize);
      expect(config.heartbeatIntervalMs).toBe(DEFAULT_SSE_CONFIG.heartbeatIntervalMs);
    });

    it("merges partial overrides with defaults", () => {
      const manager = new SseConnectionManager({ maxConnectionsPerPerson: 20 });
      const config = manager.getConfig();

      expect(config.maxConnectionsPerPerson).toBe(20);
      expect(config.connectionTimeoutMs).toBe(DEFAULT_SSE_CONFIG.connectionTimeoutMs);
    });
  });
});
