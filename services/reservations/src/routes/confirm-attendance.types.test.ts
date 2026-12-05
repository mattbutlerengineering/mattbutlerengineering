import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import { confirmAttendanceEndpoint } from "@mbe/types";
import { registerEndpoint } from "@mbe/service-bootstrap";

/**
 * #10960: the confirm-attendance definition types its handler's replies, so a
 * handler that sends an undeclared status fails `tsc`. `pnpm typecheck`
 * includes test files; at runtime these only register.
 */
describe("confirmAttendanceEndpoint types its handler replies", () => {
  it("rejects a status the definition does not declare", () => {
    const app = Fastify();
    expect(() =>
      registerEndpoint(app, confirmAttendanceEndpoint, {
        docs: {},
        handler: async (_request, reply) => {
          // @ts-expect-error 404 is not a declared status of confirm-attendance
          return reply.status(404).send("<html></html>");
        },
      })
    ).not.toThrow();
  });

  it("accepts the declared HTML 200", () => {
    const app = Fastify();
    expect(() =>
      registerEndpoint(app, confirmAttendanceEndpoint, {
        docs: {},
        handler: async (_request, reply) =>
          reply.type("text/html").status(200).send("<html></html>"),
      })
    ).not.toThrow();
  });
});
