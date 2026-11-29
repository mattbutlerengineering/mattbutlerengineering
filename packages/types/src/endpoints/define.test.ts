import { describe, it, expect, expectTypeOf } from "vitest";
import { z } from "zod";
import {
  defineEndpoint,
  problem,
  successResponse,
  type EndpointInput,
  type EndpointSuccess,
  type EndpointRouteGeneric,
} from "./define.js";
import type { ProblemDetails } from "../api.js";

const Thing = z.object({ id: z.string(), name: z.string().nullable() });

const getThing = defineEndpoint({
  method: "GET",
  path: "/v1/things/:id",
  params: z.object({ id: z.string() }),
  responses: {
    200: { description: "Found", body: z.object({ data: Thing }) },
    404: problem("Not found"),
  },
});

const listThings = defineEndpoint({
  method: "GET",
  path: "/v1/things",
  query: z.object({ venueId: z.string(), page: z.string().default("1") }),
  responses: { 200: { body: z.object({ data: z.array(Thing) }) }, 401: problem() },
});

const createThing = defineEndpoint({
  method: "POST",
  path: "/v1/things",
  body: z.object({ name: z.string() }),
  responses: { 201: { body: z.object({ data: Thing }) } },
});

const deleteThing = defineEndpoint({
  method: "DELETE",
  path: "/v1/things/:id",
  params: z.object({ id: z.string() }),
  responses: { 204: { description: "Deleted", body: null }, 409: problem("Conflict") },
});

const releaseThing = defineEndpoint({
  method: "DELETE",
  path: "/v1/things/:id",
  params: z.object({ id: z.string() }),
  headers: z.object({ "x-session-id": z.string() }),
  responses: { 200: { body: z.object({ success: z.boolean() }) } },
});

const holdThing = defineEndpoint({
  method: "POST",
  path: "/v1/things",
  headers: z.object({ "x-session-id": z.string().optional() }),
  body: z.object({ name: z.string() }),
  responses: { 201: { body: z.object({ data: Thing }) } },
});

/**
 * Type-level contract, enforced by `pnpm --dir packages/types typecheck`
 * (tsconfig.test.json includes test files) — vitest does not typecheck, so
 * these live in a never-called function rather than in `it` blocks.
 */
function _typeLevelAssertions(): void {
  // EndpointInput contains only the declared keys
  expectTypeOf<EndpointInput<typeof getThing>>().toEqualTypeOf<{ params: { id: string } }>();
  expectTypeOf<EndpointInput<typeof listThings>>().toEqualTypeOf<{
    query: { venueId: string; page?: string | undefined };
  }>();
  expectTypeOf<EndpointInput<typeof createThing>>().toEqualTypeOf<{
    body: { name: string };
  }>();

  // EndpointSuccess is the z.output of the single 2xx body, undefined for a null 204
  expectTypeOf<EndpointSuccess<typeof getThing>>().toEqualTypeOf<{
    data: { id: string; name: string | null };
  }>();
  expectTypeOf<EndpointSuccess<typeof deleteThing>>().toEqualTypeOf<undefined>();

  // EndpointRouteGeneric uses z.output (querystring defaults applied) and a ProblemDetails reply
  type G = EndpointRouteGeneric<typeof listThings>;
  expectTypeOf<G["Querystring"]>().toEqualTypeOf<{ venueId: string; page: string }>();
  expectTypeOf<G["Reply"]>().toEqualTypeOf<{
    200: { data: { id: string; name: string | null }[] };
    401: ProblemDetails;
  }>();
  // A status the endpoint does not declare is not a key of Reply.
  expectTypeOf<keyof G["Reply"]>().toEqualTypeOf<200 | 401>();
  type P = EndpointRouteGeneric<typeof getThing>;
  expectTypeOf<P["Params"]>().toEqualTypeOf<{ id: string }>();
  // A body-less 204 maps to `undefined`, so `reply.code(204).send()` type-checks.
  expectTypeOf<EndpointRouteGeneric<typeof deleteThing>["Reply"][204]>().toEqualTypeOf<undefined>();

  // rejects a :param with no matching params key, and params keys with no :segment
  // @ts-expect-error — `:id` in the path but no `params` schema
  defineEndpoint({
    method: "GET",
    path: "/v1/things/:id",
    responses: { 200: { body: null } },
  });
  // @ts-expect-error — params key `thingId` does not match `:id`
  defineEndpoint({
    method: "GET",
    path: "/v1/things/:id",
    params: z.object({ thingId: z.string() }),
    responses: { 200: { body: null } },
  });
  // @ts-expect-error — params declared but the path has no `:segment`
  defineEndpoint({
    method: "GET",
    path: "/v1/things",
    params: z.object({ id: z.string() }),
    responses: { 200: { body: null } },
  });

  // rejects zero or several 2xx responses
  // @ts-expect-error — no 2xx response
  defineEndpoint({
    method: "GET",
    path: "/v1/things",
    responses: { 404: problem() },
  });
  // @ts-expect-error — two 2xx responses
  defineEndpoint({
    method: "GET",
    path: "/v1/things",
    responses: { 200: { body: null }, 201: { body: null } },
  });
  // rejects a 2xx status mapped to problem() (was a registerEndpoint boot-time throw only)
  // @ts-expect-error — 200 cannot be a problem response
  defineEndpoint({
    method: "GET",
    path: "/v1/things",
    responses: { 200: problem() },
  });
  // a declared 207 counts as the single 2xx response
  defineEndpoint({
    method: "POST",
    path: "/v1/things/batch",
    responses: { 207: { body: z.object({ results: z.array(z.string()) }) } },
  });

  // Request headers: a declared header schema reaches the caller's input and
  // the handler's route generic; a required header is required.
  expectTypeOf<EndpointInput<typeof releaseThing>>().toEqualTypeOf<{
    params: { id: string };
    headers: { "x-session-id": string };
  }>();
  expectTypeOf<EndpointRouteGeneric<typeof releaseThing>["Headers"]>().toEqualTypeOf<{
    "x-session-id": string;
  }>();
  // Only optional headers → the `headers` input itself is optional.
  expectTypeOf<EndpointInput<typeof holdThing>>().toEqualTypeOf<{
    body: { name: string };
    headers?: { "x-session-id"?: string | undefined };
  }>();
  // A definition without headers gains no `headers` key on either side.
  expectTypeOf<EndpointInput<typeof getThing>>().not.toHaveProperty("headers");
  expectTypeOf<EndpointRouteGeneric<typeof getThing>>().not.toHaveProperty("Headers");

  const releaseInput = (input: EndpointInput<typeof releaseThing>) => input;
  // @ts-expect-error — the required `x-session-id` header is missing
  releaseInput({ params: { id: "h1" }, headers: {} });
  // @ts-expect-error — `headers` omitted entirely though one is required
  releaseInput({ params: { id: "h1" } });
  // @ts-expect-error — header values are strings, not numbers
  releaseInput({ params: { id: "h1" }, headers: { "x-session-id": 42 } });

  // Fastify lower-cases incoming header names, so a declared name must be lower-case.
  // @ts-expect-error — `X-Session-Id` is not lower-case
  defineEndpoint({
    method: "GET",
    path: "/v1/things",
    headers: z.object({ "X-Session-Id": z.string() }),
    responses: { 200: { body: null } },
  });
}

// Referenced so noUnusedLocals is satisfied; it is compiled, never executed.
void _typeLevelAssertions;

describe("defineEndpoint", () => {
  it("is an identity function — the definition is plain data", () => {
    const def = {
      method: "GET",
      path: "/v1/x",
      responses: { 200: { body: z.object({}) } },
    } as const;
    expect(defineEndpoint(def)).toBe(def);
  });

  it("keeps every declared facet on the returned definition", () => {
    expect(listThings.query?.shape).toHaveProperty("venueId");
    expect(createThing.method).toBe("POST");
    expect(createThing.body?.shape).toHaveProperty("name");
    expect(releaseThing.headers?.shape).toHaveProperty("x-session-id");
    expect(holdThing.headers?.shape["x-session-id"].isOptional()).toBe(true);
  });

  it("problem() marks an RFC 7807 response, with an optional description", () => {
    expect(problem("Not found")).toEqual({ kind: "problem", description: "Not found" });
    expect(problem()).toEqual({ kind: "problem" });
  });

  it("successResponse() returns the single 2xx entry and its status", () => {
    expect(successResponse(getThing)).toEqual({
      status: 200,
      response: getThing.responses[200],
    });
    expect(successResponse(deleteThing)).toEqual({
      status: 204,
      response: { description: "Deleted", body: null },
    });
  });

  it("successResponse() treats a declared 207 as the success response", () => {
    const batch = defineEndpoint({
      method: "POST",
      path: "/v1/batch",
      responses: { 207: { body: z.object({ results: z.array(z.string()) }) } },
    });
    expect(successResponse(batch).status).toBe(207);
  });

  it("successResponse() throws when a definition has no or several 2xx entries (runtime backstop)", () => {
    const none = { method: "GET", path: "/x", responses: { 404: problem() } };
    const two = {
      method: "GET",
      path: "/x",
      responses: { 200: { body: null }, 201: { body: null } },
    };
    expect(() => successResponse(none as never)).toThrow(/exactly one 2xx/);
    expect(() => successResponse(two as never)).toThrow(/exactly one 2xx/);
  });
});
