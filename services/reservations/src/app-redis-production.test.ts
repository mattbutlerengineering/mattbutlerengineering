import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";

/**
 * Boot-level coverage for #13681 (superseding #4172's disabled-queue mode):
 * - In production with REDIS_URL unset, buildApp() boots cleanly with the
 *   Postgres durable job queue worker (`PostgresJobWorker`), logs an info-level
 *   message (not error), never opens a Redis connection, and stops the poller
 *   cleanly on app.close().
 * - In production with REDIS_URL configured, buildApp() continues to use the
 *   BullMQ JobWorker and never starts PostgresJobWorker.
 */
const jobSchedulerCtor = vi.fn();
const jobWorkerCtor = vi.fn();
const postgresWorkerCtor = vi.fn();
const postgresWorkerStart = vi.fn();
const postgresWorkerStop = vi.fn().mockResolvedValue(undefined);

vi.mock("./jobs/index.js", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  class FakeJobScheduler {
    constructor(config: { redisUrl: string }) {
      jobSchedulerCtor(config);
    }
    schedule = vi.fn().mockResolvedValue("job-1");
    cancel = vi.fn().mockResolvedValue(true);
    requeue = vi.fn().mockResolvedValue("added");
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
    readonly workerId = "pg-worker-test";
    constructor(config: unknown) {
      postgresWorkerCtor(config);
    }
    start = postgresWorkerStart;
    stop = postgresWorkerStop;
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

function mockQueryRaw() {
  vi.mocked(prisma.$queryRaw).mockImplementation((async (strings: TemplateStringsArray) => {
    const sql = Array.isArray(strings) ? strings.join("?") : String(strings);
    if (sql.includes("app_claim_scheduled_jobs")) return [];
    return [{ "?column?": 1 }];
  }) as never);
}

describe("buildApp() in production with REDIS_URL unset (#13681)", () => {
  const ORIGINAL_ENV = process.env;
  let app: FastifyInstance;
  let bootLogLines: string[];
  let bootJobSchedulerCalls: unknown[][];
  let bootJobWorkerCalls: unknown[][];
  let bootPostgresWorkerCalls: unknown[][];
  let bootPostgresStartCalls: number;
  let stopCallsAtClose: number;

  beforeAll(async () => {
    jobSchedulerCtor.mockClear();
    jobWorkerCtor.mockClear();
    postgresWorkerCtor.mockClear();
    postgresWorkerStart.mockClear();
    postgresWorkerStop.mockClear();

    process.env = { ...ORIGINAL_ENV };
    process.env.NODE_ENV = "production";
    process.env.AUTH_AUTHORITY = "https://example.us.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    process.env.MANAGE_TOKEN_SECRET = "test-manage-token-secret";
    process.env.SENTRY_DSN = "https://key@o1.ingest.sentry.io/2";
    delete process.env.REDIS_URL;

    bootLogLines = [];
    const stream = { write: (line: string) => void bootLogLines.push(line) };

    mockQueryRaw();
    mockFetch.mockResolvedValue({ ok: true, status: 200 });

    app = await buildApp({ logger: { level: "info", stream } });
    await app.ready();

    bootJobSchedulerCalls = [...jobSchedulerCtor.mock.calls];
    bootJobWorkerCalls = [...jobWorkerCtor.mock.calls];
    bootPostgresWorkerCalls = [...postgresWorkerCtor.mock.calls];
    bootPostgresStartCalls = postgresWorkerStart.mock.calls.length;
  });

  afterAll(async () => {
    await app.close();
    stopCallsAtClose = postgresWorkerStop.mock.calls.length;
    expect(stopCallsAtClose).toBe(1);
    process.env = ORIGINAL_ENV;
  });

  it("boots successfully and keeps /health serving traffic", async () => {
    const response = await app.inject({ method: "GET", url: "/health" });

    expect(response.statusCode).toBe(200);
  });

  it("logs an info-level message naming REDIS_URL and Postgres (no error-level log)", () => {
    const parsed = bootLogLines.map((line) => JSON.parse(line) as { level: number; msg?: string });
    expect(
      parsed.some(
        (entry) =>
          entry.level === 30 &&
          typeof entry.msg === "string" &&
          entry.msg.includes("REDIS_URL") &&
          entry.msg.includes("Postgres")
      )
    ).toBe(true);
    expect(
      parsed.some(
        (entry) =>
          entry.level >= 50 && typeof entry.msg === "string" && entry.msg.includes("REDIS_URL")
      )
    ).toBe(false);
  });

  it("never constructs BullMQ JobScheduler or JobWorker and starts PostgresJobWorker instead", () => {
    expect(bootJobWorkerCalls).toHaveLength(0);
    expect(bootJobSchedulerCalls).toHaveLength(0);
    expect(bootPostgresWorkerCalls).toHaveLength(1);
    expect(bootPostgresStartCalls).toBe(1);
  });
});

describe("buildApp() in production with REDIS_URL set (#13681)", () => {
  const ORIGINAL_ENV = process.env;
  let app: FastifyInstance;
  let bootJobWorkerCalls: unknown[][];
  let bootPostgresWorkerCalls: unknown[][];

  beforeAll(async () => {
    jobSchedulerCtor.mockClear();
    jobWorkerCtor.mockClear();
    postgresWorkerCtor.mockClear();
    postgresWorkerStart.mockClear();
    postgresWorkerStop.mockClear();

    process.env = { ...ORIGINAL_ENV };
    process.env.NODE_ENV = "production";
    process.env.AUTH_AUTHORITY = "https://example.us.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    process.env.MANAGE_TOKEN_SECRET = "test-manage-token-secret";
    process.env.SENTRY_DSN = "https://key@o1.ingest.sentry.io/2";
    process.env.REDIS_URL = "redis://prod-redis:6379";

    mockQueryRaw();
    mockFetch.mockResolvedValue({ ok: true, status: 200 });

    app = await buildApp({ logger: false });
    await app.ready();

    bootJobWorkerCalls = [...jobWorkerCtor.mock.calls];
    bootPostgresWorkerCalls = [...postgresWorkerCtor.mock.calls];
  });

  afterAll(async () => {
    await app.close();
    process.env = ORIGINAL_ENV;
  });

  it("starts BullMQ JobWorker and does not start PostgresJobWorker", () => {
    expect(bootJobWorkerCalls).toHaveLength(1);
    expect(bootJobWorkerCalls[0]?.[0]).toMatchObject({ redisUrl: "redis://prod-redis:6379" });
    expect(bootPostgresWorkerCalls).toHaveLength(0);
  });
});
