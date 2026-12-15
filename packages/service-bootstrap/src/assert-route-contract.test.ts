import { describe, it, expect } from "vitest";
import Fastify, { type FastifyInstance, type FastifyReply, type RouteOptions } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { requireAuth } from "@mbe/auth/fastify";
import {
  assertProblemResponses,
  evaluateProblemResponses,
  evaluateRouteContract,
  installRouteCollector,
  type RouteContractOptions,
} from "./assert-route-contract.js";

const OK_SCHEMA = { response: { 200: { type: "object" } } };
const noop = async () => ({ ok: true });

interface FixtureOptions {
  readonly withLimiter?: boolean;
  readonly collector?: RouteContractOptions;
  readonly routes: (app: FastifyInstance) => void;
}

async function build({ withLimiter = true, collector, routes }: FixtureOptions) {
  const app = Fastify({ logger: false });
  if (withLimiter) await app.register(rateLimit, { max: 100, timeWindow: "1 minute" });
  const found = installRouteCollector(app, collector);
  await app.register(async (scope) => routes(scope));
  await app.ready();
  return found;
}

describe("route contract helper", () => {
  it("passes a compliant route (schema, auth hook, inherited global limiter)", async () => {
    const found = await build({
      routes: (app) =>
        app.get("/things/:id", {
          schema: { ...OK_SCHEMA, params: { type: "object" } },
          preHandler: requireAuth,
          handler: noop,
        }),
    });
    expect(evaluateRouteContract(found.routes, [])).toEqual([]);
  });

  it("fails a route with no schema", async () => {
    const found = await build({
      routes: (app) => app.get("/things", { preHandler: requireAuth, handler: noop }),
    });
    expect(evaluateRouteContract(found.routes, [])).toEqual([
      "GET /things: missing schema (add it, or allowlist it)",
    ]);
  });

  it("requires a body schema on POST and a params schema on a path parameter", async () => {
    const found = await build({
      routes: (app) => {
        app.post("/things", { schema: OK_SCHEMA, preHandler: requireAuth, handler: noop });
        app.get("/things/:id", { schema: OK_SCHEMA, preHandler: requireAuth, handler: noop });
      },
    });
    expect(evaluateRouteContract(found.routes, []).sort()).toEqual([
      "GET /things/:id: missing schema (add it, or allowlist it)",
      "POST /things: missing schema (add it, or allowlist it)",
    ]);
  });

  it("fails a route with neither an auth hook nor a public marker", async () => {
    const found = await build({
      routes: (app) => app.get("/things", { schema: OK_SCHEMA, handler: noop }),
    });
    expect(evaluateRouteContract(found.routes, [])).toEqual([
      "GET /things: missing auth (add it, or allowlist it)",
    ]);
  });

  it("accepts an explicit public marker in place of an auth hook", async () => {
    const found = await build({
      routes: (app) =>
        app.get("/open", { schema: OK_SCHEMA, config: { public: true }, handler: noop }),
    });
    expect(evaluateRouteContract(found.routes, [])).toEqual([]);
  });

  it("accepts a service-supplied authentication check", async () => {
    const found = await build({
      collector: { isAuthenticated: (route: RouteOptions) => route.url === "/scoped" },
      routes: (app) => app.get("/scoped", { schema: OK_SCHEMA, handler: noop }),
    });
    expect(evaluateRouteContract(found.routes, [])).toEqual([]);
  });

  it("fails a route with no rate limit: no global limiter, no route config", async () => {
    const found = await build({
      withLimiter: false,
      routes: (app) =>
        app.get("/things", { schema: OK_SCHEMA, preHandler: requireAuth, handler: noop }),
    });
    expect(evaluateRouteContract(found.routes, [])).toEqual([
      "GET /things: missing rateLimit (add it, or allowlist it)",
    ]);
  });

  it("fails a route that opts out of the global limiter", async () => {
    const found = await build({
      routes: (app) =>
        app.get("/things", {
          schema: OK_SCHEMA,
          preHandler: requireAuth,
          config: { rateLimit: false },
          handler: noop,
        }),
    });
    expect(evaluateRouteContract(found.routes, [])).toEqual([
      "GET /things: missing rateLimit (add it, or allowlist it)",
    ]);
  });

  it("accepts a route with its own limit even without a global limiter", async () => {
    const found = await build({
      withLimiter: false,
      routes: (scope) => {
        scope.get("/things", {
          schema: OK_SCHEMA,
          preHandler: requireAuth,
          config: { rateLimit: { max: 5, timeWindow: "1 minute" } },
          handler: noop,
        });
      },
    });
    expect(evaluateRouteContract(found.routes, [])).toEqual([]);
  });

  it("allows a listed gap, but fails a new route in an allowlisted service", async () => {
    const found = await build({
      routes: (app) => {
        app.get("/old", { schema: OK_SCHEMA, handler: noop });
        app.get("/new", { schema: OK_SCHEMA, handler: noop });
      },
    });
    expect(evaluateRouteContract(found.routes, [{ key: "GET /old", gaps: ["auth"] }])).toEqual([
      "GET /new: missing auth (add it, or allowlist it)",
    ]);
  });

  it("fails an allowlist entry whose gap is now closed (ratchet down)", async () => {
    const found = await build({
      routes: (app) =>
        app.get("/old", { schema: OK_SCHEMA, preHandler: requireAuth, handler: noop }),
    });
    expect(
      evaluateRouteContract(found.routes, [{ key: "GET /old", gaps: ["auth", "schema"] }])
    ).toEqual([
      "GET /old: allowlisted for auth, schema but now satisfies it; remove it from the allowlist",
    ]);
  });

  it("fails an allowlist entry for a route that no longer exists", async () => {
    const found = await build({
      routes: (app) =>
        app.get("/here", { schema: OK_SCHEMA, preHandler: requireAuth, handler: noop }),
    });
    expect(evaluateRouteContract(found.routes, [{ key: "GET /gone", gaps: ["auth"] }])).toEqual([
      "GET /gone: allowlisted but no such route is registered; remove it from the allowlist",
    ]);
  });

  it("fails when no routes were enumerated", async () => {
    const found = await build({ routes: () => undefined });
    expect(evaluateRouteContract(found.routes, [])).toEqual([
      "no routes were enumerated: the collector was installed too late or the app has none",
    ]);
  });

  describe("problem-details responses (ADR-068)", () => {
    const PROBLEM = { type: "about:blank", title: "Bad", status: 400 };
    const PROBLEM_TYPE = "application/problem+json; charset=utf-8";

    async function probe(handler: (reply: FastifyReply) => unknown, url = "/things") {
      const app = Fastify({ logger: false });
      const found = installRouteCollector(app);
      app.get("/things", async (_req, reply) => handler(reply));
      await app.ready();
      await app.inject({ method: "GET", url });
      return found;
    }

    it("records non-2xx responses and ignores 2xx", async () => {
      const found = await probe((reply) => reply.send({ ok: true }));
      expect(found.errorResponses).toEqual([]);
    });

    it("passes a problem body with type, title and status and the problem media type", async () => {
      const found = await probe((reply) =>
        reply.status(400).header("content-type", PROBLEM_TYPE).send(JSON.stringify(PROBLEM))
      );
      expect(found.errorResponses).toHaveLength(1);
      expect(evaluateProblemResponses(found.errorResponses)).toEqual([]);
    });

    it("fails a non-2xx body missing a required member", async () => {
      const found = await probe((reply) =>
        reply
          .status(400)
          .header("content-type", PROBLEM_TYPE)
          .send(JSON.stringify({ title: "Bad", status: 400 }))
      );
      expect(evaluateProblemResponses(found.errorResponses)).toEqual([
        "GET /things -> 400: body is missing type",
      ]);
    });

    it("fails a body whose status member disagrees with the HTTP status", async () => {
      const found = await probe((reply) =>
        reply.status(404).header("content-type", PROBLEM_TYPE).send(JSON.stringify(PROBLEM))
      );
      expect(evaluateProblemResponses(found.errorResponses)).toEqual([
        "GET /things -> 404: body status 400 does not match the HTTP status",
      ]);
    });

    it("fails a body that is not a JSON object", async () => {
      const found = await probe((reply) => reply.status(500).send("boom"));
      expect(evaluateProblemResponses(found.errorResponses)).toContain(
        "GET /things -> 500: body is not a JSON object"
      );
    });

    it("fails a problem body sent as application/json instead of application/problem+json", async () => {
      const found = await probe((reply) => reply.status(400).send(PROBLEM));
      expect(evaluateProblemResponses(found.errorResponses)).toEqual([
        "GET /things -> 400: content-type is application/json; expected application/problem+json",
      ]);
    });

    it("keys an unmatched request as unmatched", async () => {
      const found = await probe((reply) => reply.send({}), "/nope");
      expect(found.errorResponses.map((r) => r.key)).toEqual(["GET (unmatched)"]);
    });

    it("tolerates an allowlisted key, and fails an entry that now conforms or never occurred", async () => {
      const found = await probe((reply) => reply.status(400).send("x"));
      expect(() => assertProblemResponses(found, ["GET /things"])).not.toThrow();
      const clean = await probe((reply) =>
        reply.status(400).header("content-type", PROBLEM_TYPE).send(JSON.stringify(PROBLEM))
      );
      expect(() => assertProblemResponses(clean, ["GET /things"])).toThrow(
        /GET \/things: allowlisted but every observed response conforms; remove it/
      );
      expect(() => assertProblemResponses(found, ["GET /things", "POST /gone"])).toThrow(
        /POST \/gone: allowlisted but no such response was observed; remove it/
      );
    });

    it("assertProblemResponses throws with the count and fails when nothing was probed", async () => {
      const found = await probe((reply) => reply.status(400).send("x"));
      expect(() => assertProblemResponses(found)).toThrow(/Problem-details contract violated/);
      const empty = await probe((reply) => reply.send({}));
      expect(() => assertProblemResponses(empty)).toThrow(/no error responses were observed/);
    });
  });

  it("skips HEAD routes and strips a trailing slash from the key", async () => {
    const found = await build({
      routes: (app) =>
        app.get("/things/", { schema: OK_SCHEMA, preHandler: requireAuth, handler: noop }),
    });
    expect(found.routes.map((r) => r.key)).toEqual(["GET /things"]);
  });
});
