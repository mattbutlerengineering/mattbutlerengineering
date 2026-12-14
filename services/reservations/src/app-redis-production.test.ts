import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";

/**
 * Boot-level coverage for #4172: in production with REDIS_URL unset, buildApp()
 * must still resolve and the app must stay healthy — degraded (no job
 * scheduling), never a fatal crash. Mirrors notifier-runtime.test.ts's jobs-module
 * mock so no real Redis connection is ever attempted, and additionally spies on
 * JobWorker construction to prove the in-process worker never starts.
 */
const jobSchedulerCtor = vi.fn();
const jobWorkerCtor = vi.fn();

vi.mock("./jobs/index.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  class FakeJobScheduler {
    constructor(config: { redisUrl: string }) {
      jobSchedulerCtor(config);
    }
    schedule = vi.fn().mockResolvedValue("job-1");
    cancel = vi.fn().mockResolvedValue(undefined);
  }
  class FakeJobWorker {
    constructor(config: unknown) {
      jobWorkerCtor(config);
    }
    close = vi.fn().mockResolvedValue(undefined);
  }
  return { ...actual, JobScheduler: FakeJobScheduler, JobWorker: FakeJobWorker };
});

vi.mock("./services/database.js", async () => {
  const { createMockDatabaseModule } = await import("@mbe/database/testing");
  return createMockDatabaseModule();
});

vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

const { prisma } = await import("./services/database.js");
const { buildApp } = await import("./app.js");

describe("buildApp() in production with REDIS_URL unset (#4172)", () => {
  const ORIGINAL_ENV = process.env;
  let app: FastifyInstance;
  let bootErrorLines: string[];
  let bootJobSchedulerCalls: unknown[][];
  let bootJobWorkerCalls: unknown[][];

  // The three tests below assert independent properties of the exact same
  // boot (fail-closed health, the startup error log, the worker never
  // starting) under identical env and mocks, so one buildApp() call serves
  // all three instead of paying Fastify's cold bootstrap three times. Vitest's
  // default clearMocks wipes every mock's call history before each `it`, so
  // this boot's one-time side effects are snapshotted here rather than read
  // off the live mocks from inside the tests below.
  beforeAll(async () => {
    process.env = { ...ORIGINAL_ENV };
    process.env.NODE_ENV = "production";
    process.env.AUTH_AUTHORITY = "https://example.us.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    process.env.MANAGE_TOKEN_SECRET = "test-manage-token-secret";
    process.env.SENTRY_DSN = "https://key@o1.ingest.sentry.io/2";
    delete process.env.REDIS_URL;
    // The boot error now goes through the app's pino logger (ADR-062): capture its lines.
    bootErrorLines = [];
    const stream = { write: (line: string) => void bootErrorLines.push(line) };

    vi.mocked(prisma.$queryRaw).mockResolvedValue([{ "?column?": 1 }]);
    mockFetch.mockResolvedValue({ ok: true, status: 200 });

    app = await buildApp({ logger: { level: "error", stream } });
    await app.ready();

    bootJobSchedulerCalls = [...jobSchedulerCtor.mock.calls];
    bootJobWorkerCalls = [...jobWorkerCtor.mock.calls];
  });

  afterAll(async () => {
    await app.close();
    process.env = ORIGINAL_ENV;
  });

  it("boots successfully and keeps /health serving traffic", async () => {
    const response = await app.inject({ method: "GET", url: "/health" });

    expect(response.statusCode).toBe(200);
  });

  it("logs an error-level message naming REDIS_URL at startup", () => {
    expect(bootErrorLines.some((line) => line.includes("REDIS_URL"))).toBe(true);
  });

  it("never starts the job worker (no connection against a bogus URL)", () => {
    expect(bootJobWorkerCalls).toHaveLength(0);
    expect(bootJobSchedulerCalls).toHaveLength(0);
  });
});
