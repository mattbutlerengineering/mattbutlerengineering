import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";

/**
 * Boot-level coverage for #4172 / #13681 / #13679: in production with
 * REDIS_URL unset, buildApp() must still resolve, keep /health serving
 * traffic, log an info-level fallback notice naming REDIS_URL, never
 * construct BullMQ JobScheduler/JobWorker, and start/stop PostgresJobWorker
 * through Fastify's onReady/onClose lifecycle hooks.
 */
const jobSchedulerCtor = vi.fn();
const jobWorkerCtor = vi.fn();
const pgWorkerCtor = vi.fn();
const pgWorkerStart = vi.fn();
const pgWorkerStop = vi.fn().mockResolvedValue(undefined);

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

vi.mock("./services/postgres-job-worker.js", () => {
  class FakePostgresJobWorker {
    constructor(config: unknown) {
      pgWorkerCtor(config);
    }
    start = pgWorkerStart;
    stop = pgWorkerStop;
  }
  return { PostgresJobWorker: FakePostgresJobWorker };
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

describe("buildApp() in production with REDIS_URL unset (#13681 / #13679)", () => {
  const ORIGINAL_ENV = process.env;
  let app: FastifyInstance;
  let bootLogLines: string[];
  let bootJobSchedulerCalls: unknown[][];
  let bootJobWorkerCalls: unknown[][];
  let bootPgWorkerCalls: unknown[][];
  let bootPgWorkerStartCalls: number;

  beforeAll(async () => {
    process.env = { ...ORIGINAL_ENV };
    process.env.NODE_ENV = "production";
    process.env.AUTH_AUTHORITY = "https://example.us.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    process.env.MANAGE_TOKEN_SECRET = "test-manage-token-secret";
    process.env.SENTRY_DSN = "https://key@o1.ingest.sentry.io/2";
    delete process.env.REDIS_URL;
    bootLogLines = [];
    const stream = { write: (line: string) => void bootLogLines.push(line) };

    vi.mocked(prisma.$queryRaw).mockResolvedValue([{ "?column?": 1 }]);
    mockFetch.mockResolvedValue({ ok: true, status: 200 });

    app = await buildApp({ logger: { level: "info", stream } });
    await app.ready();

    bootJobSchedulerCalls = [...jobSchedulerCtor.mock.calls];
    bootJobWorkerCalls = [...jobWorkerCtor.mock.calls];
    bootPgWorkerCalls = [...pgWorkerCtor.mock.calls];
    bootPgWorkerStartCalls = pgWorkerStart.mock.calls.length;
  });

  afterAll(async () => {
    await app.close();
    process.env = ORIGINAL_ENV;
  });

  it("boots successfully and keeps /health serving traffic", async () => {
    const response = await app.inject({ method: "GET", url: "/health" });

    expect(response.statusCode).toBe(200);
  });

  it("logs an info-level fallback notice naming REDIS_URL and Postgres job queue (no error)", () => {
    expect(
      bootLogLines.some((line) => line.includes("REDIS_URL") && line.includes("Postgres"))
    ).toBe(true);
    expect(
      bootLogLines.some((line) => line.includes("REDIS_URL") && line.includes('"level":50'))
    ).toBe(false);
  });

  it("never constructs BullMQ JobWorker or JobScheduler when REDIS_URL is unset", () => {
    expect(bootJobWorkerCalls).toHaveLength(0);
    expect(bootJobSchedulerCalls).toHaveLength(0);
  });

  it("starts PostgresJobWorker onReady and stops it onClose", async () => {
    expect(bootPgWorkerCalls).toHaveLength(1);
    expect(bootPgWorkerStartCalls).toBe(1);

    await app.close();
    expect(pgWorkerStop).toHaveBeenCalledOnce();
  });
});
