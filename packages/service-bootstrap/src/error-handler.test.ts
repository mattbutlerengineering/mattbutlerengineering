import { describe, it, expect, beforeAll, vi } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { captureRequestError } from "@mbe/sentry/node";
import { errorHandlerPlugin } from "./error-handler.js";

vi.mock("@mbe/sentry/node", () => ({
  captureRequestError: vi.fn(),
}));

interface TestError extends Error {
  statusCode?: number;
  code?: string;
  meta?: Record<string, unknown>;
}

describe("errorHandlerPlugin", () => {
  // The fixed-route tests below each throw from their own URL and never
  // mutate the app, so one instance built once (instead of a fresh Fastify +
  // plugin registration per test) serves all of them.
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify({ logger: false });
    await app.register(errorHandlerPlugin);
    app.get("/error", async () => {
      const err = new Error("Custom not found") as TestError;
      err.statusCode = 404;
      throw err;
    });
    app.get("/prisma-404", async () => {
      const err = new Error("An error occurred") as TestError;
      err.name = "PrismaClientKnownRequestError";
      err.code = "P2025";
      err.meta = { cause: "No record was found for a delete.", modelName: "Venue" };
      throw err;
    });
    app.get("/prisma-409-unique", async () => {
      const err = new Error("An error occurred") as TestError;
      err.name = "PrismaClientKnownRequestError";
      err.code = "P2002";
      err.meta = { target: ["name", "slug"] };
      throw err;
    });
    app.get("/prisma-409-foreign", async () => {
      const err = new Error("An error occurred") as TestError;
      err.name = "PrismaClientKnownRequestError";
      err.code = "P2003";
      err.meta = { field_name: "reservations_table_id_fkey (index)" };
      throw err;
    });
    app.get("/uncaught", async () => {
      throw new Error("Something blew up");
    });
    app.get("/sdk-string-status", async () => {
      const err = Object.assign(new Error("upstream sdk failure"), { status: "failed" });
      throw err;
    });
    app.get("/upstream-502", async () => {
      const err = new Error("connect ECONNREFUSED 10.0.1.5:5432") as TestError;
      err.statusCode = 502;
      throw err;
    });
    await app.ready();
  });

  it("handles custom statusCode errors", async () => {
    const res = await app.inject({ method: "GET", url: "/error" });
    expect(res.statusCode).toBe(404);

    const body = JSON.parse(res.body);
    expect(body).toMatchObject({
      status: 404,
      title: "Not Found",
      detail: "Custom not found",
      instance: "/error",
    });
  });

  it("sends problem bodies as application/problem+json", async () => {
    const res = await app.inject({ method: "GET", url: "/error" });
    expect(res.headers["content-type"]).toContain("application/problem+json");
  });

  it("re-types a problem body a route sent directly as application/json", async () => {
    const direct = Fastify({ logger: false });
    await direct.register(errorHandlerPlugin);
    direct.get("/direct-401", async (_req, reply) =>
      reply.code(401).send({ type: "about:blank", title: "Unauthorized", status: 401, detail: "x" })
    );
    direct.get("/plain-400", async (_req, reply) =>
      // eslint-disable-next-line mbe-local/require-rfc-7807-errors -- deliberately not a problem body
      reply.code(400).send({ error: "nope" })
    );
    direct.get("/ok", async () => ({ type: "x", title: "y", status: 200 }));
    const res = await direct.inject({ method: "GET", url: "/direct-401" });
    expect(res.headers["content-type"]).toContain("application/problem+json");
    expect(
      (await direct.inject({ method: "GET", url: "/plain-400" })).headers["content-type"]
    ).toContain("application/json");
    expect((await direct.inject({ method: "GET", url: "/ok" })).headers["content-type"]).toContain(
      "application/json"
    );
    await direct.close();
  });

  it("handles AJV validation errors", async () => {
    const app = Fastify({ logger: false });
    await app.register(errorHandlerPlugin);

    app.post(
      "/validate",
      {
        schema: {
          body: {
            type: "object",
            properties: {
              name: { type: "string" },
              age: { type: "integer", minimum: 18 },
            },
            required: ["name"],
          },
        },
      },
      async () => {
        return { success: true };
      }
    );

    const res = await app.inject({
      method: "POST",
      url: "/validate",
      body: { age: 10 }, // missing name, age < 18
    });

    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.status).toBe(400);
    expect(body.title).toBe("Bad Request");
    expect(body.detail).toContain("Validation failed");
    expect(body.details?.validation).toBeDefined();
    expect(body.details.validation.length).toBeGreaterThan(0);
  });

  it("handles Prisma P2025 error (Record not found)", async () => {
    const res = await app.inject({ method: "GET", url: "/prisma-404" });
    expect(res.statusCode).toBe(404);

    const body = JSON.parse(res.body);
    expect(body).toMatchObject({
      status: 404,
      title: "Not Found",
      detail: "Record not found",
      prismaCode: "P2025",
    });
    expect(body).not.toHaveProperty("prismaMeta");
  });

  it("handles Prisma P2002 error (Unique constraint failed)", async () => {
    const res = await app.inject({ method: "GET", url: "/prisma-409-unique" });
    expect(res.statusCode).toBe(409);

    const body = JSON.parse(res.body);
    expect(body).toMatchObject({
      status: 409,
      title: "Conflict",
      detail: "A record with these details already exists",
      prismaCode: "P2002",
    });
    expect(body).not.toHaveProperty("prismaMeta");
  });

  it("handles Prisma P2003 error (Foreign key constraint failed)", async () => {
    const res = await app.inject({ method: "GET", url: "/prisma-409-foreign" });
    expect(res.statusCode).toBe(409);

    const body = JSON.parse(res.body);
    expect(body).toMatchObject({
      status: 409,
      title: "Conflict",
      detail: "This item is still in use by other records",
      prismaCode: "P2003",
    });
    expect(body).not.toHaveProperty("prismaMeta");
    expect(res.body).not.toContain("fkey");
  });

  it("keeps the full Prisma meta in the server log", async () => {
    const lines: string[] = [];
    const app = Fastify({
      logger: { level: "error", stream: { write: (line: string) => lines.push(line) } },
    });
    await app.register(errorHandlerPlugin);
    app.get("/prisma-409-logged", async () => {
      const err = new Error("An error occurred") as TestError;
      err.name = "PrismaClientKnownRequestError";
      err.code = "P2003";
      err.meta = { field_name: "reservations_table_id_fkey (index)" };
      throw err;
    });

    await app.inject({ method: "GET", url: "/prisma-409-logged" });

    const logged = lines.map((l) => JSON.parse(l) as { err?: { meta?: unknown } });
    expect(
      logged.some((l) => JSON.stringify(l.err?.meta).includes("reservations_table_id_fkey"))
    ).toBe(true);
  });

  it("handles other uncaught errors as 500 without leaking the raw exception message", async () => {
    const res = await app.inject({ method: "GET", url: "/uncaught" });
    expect(res.statusCode).toBe(500);

    const body = JSON.parse(res.body);
    expect(body).toMatchObject({
      status: 500,
      title: "Internal Server Error",
      detail: "An unexpected error occurred",
    });
  });

  it("only calls captureRequestError for classified 5xx errors, not Prisma 4xx", async () => {
    vi.mocked(captureRequestError).mockClear();

    await app.inject({ method: "GET", url: "/prisma-404" });
    await app.inject({ method: "GET", url: "/prisma-409-unique" });
    await app.inject({ method: "GET", url: "/prisma-409-foreign" });
    await app.inject({ method: "GET", url: "/error" });
    expect(captureRequestError).not.toHaveBeenCalled();

    await app.inject({ method: "GET", url: "/uncaught" });
    expect(captureRequestError).toHaveBeenCalledTimes(1);
  });

  it("handles non-numeric status and 5xx statusCode errors as problem+json without leaking detail", async () => {
    vi.mocked(captureRequestError).mockClear();

    const sdkRes = await app.inject({ method: "GET", url: "/sdk-string-status" });
    expect(sdkRes.statusCode).toBe(500);
    expect(sdkRes.headers["content-type"]).toContain("application/problem+json");
    expect(JSON.parse(sdkRes.body)).toMatchObject({
      status: 500,
      title: "Internal Server Error",
      detail: "An unexpected error occurred",
    });

    const badGatewayRes = await app.inject({ method: "GET", url: "/upstream-502" });
    expect(badGatewayRes.statusCode).toBe(502);
    expect(badGatewayRes.headers["content-type"]).toContain("application/problem+json");
    expect(JSON.parse(badGatewayRes.body)).toMatchObject({
      status: 502,
      title: "Internal Server Error",
      detail: "An unexpected error occurred",
    });
    expect(badGatewayRes.body).not.toContain("ECONNREFUSED");

    expect(captureRequestError).toHaveBeenCalledTimes(2);
  });
});
