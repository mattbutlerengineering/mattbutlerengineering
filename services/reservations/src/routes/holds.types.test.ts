import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import { holdEndpoints } from "@mbe/types";
import { registerEndpoint } from "@mbe/service-bootstrap";

/**
 * #10611: the holds definitions type their handlers' replies, so a handler that
 * answers a body none of its definition's responses declare fails `tsc`.
 * `pnpm typecheck` includes test files; at runtime these only register. Each
 * `@ts-expect-error` is itself an error if the line below stops failing.
 */
describe("holds endpoint definitions type their handler replies", () => {
  it("rejects a body that is not a declared response of the definition", () => {
    const app = Fastify();
    expect(() =>
      registerEndpoint(app, holdEndpoints.release, {
        docs: { summary: "types" },
        // @ts-expect-error `releaseHold` answers { success }, not a `data` envelope
        handler: async () => ({ data: { id: "hold-1" } }),
      })
    ).not.toThrow();
  });

  it("rejects a hold missing a field the schema requires", () => {
    const app = Fastify();
    expect(() =>
      registerEndpoint(app, holdEndpoints.get, {
        docs: { summary: "types" },
        handler: async (_request, reply) => {
          // @ts-expect-error `sessionId` and the other required hold fields are absent
          return reply.code(200).send({ data: { id: "hold-1" } });
        },
      })
    ).not.toThrow();
  });

  it("accepts a declared success body", () => {
    const app = Fastify();
    expect(() =>
      registerEndpoint(app, holdEndpoints.release, {
        docs: { summary: "types" },
        handler: async () => ({ success: true }),
      })
    ).not.toThrow();
  });
});
