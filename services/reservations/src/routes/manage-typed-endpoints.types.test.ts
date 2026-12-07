import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import Fastify from "fastify";
import {
  confirmAttendanceEndpoint,
  depositEndpoints,
  manageReservationEndpoints,
} from "@mbe/types";
import { registerEndpoint } from "@mbe/service-bootstrap";

const TEAPOT = { type: "about:blank", title: "Teapot", status: 418, detail: "Undeclared" };

/**
 * #10962: the typed manage-booking definitions type their handlers' replies, so
 * a handler that sends a status the definition does not declare fails `tsc`.
 * `pnpm typecheck` includes test files; at runtime these only register. Each
 * `@ts-expect-error` is itself an error if the line below stops failing, so a
 * definition that silently loosens (for example to `any` replies) fails here.
 */
describe("manage-booking definitions type their handler replies", () => {
  it("modify rejects an undeclared status", () => {
    const app = Fastify();
    expect(() =>
      registerEndpoint(app, manageReservationEndpoints.modify, {
        docs: {},
        handler: async (_request, reply) => {
          // @ts-expect-error 418 is not a declared status of modify
          return reply.status(418).send(TEAPOT);
        },
      })
    ).not.toThrow();
  });

  it("cancel rejects an undeclared status", () => {
    const app = Fastify();
    expect(() =>
      registerEndpoint(app, manageReservationEndpoints.cancel, {
        docs: {},
        handler: async (_request, reply) => {
          // @ts-expect-error 418 is not a declared status of cancel
          return reply.status(418).send(TEAPOT);
        },
      })
    ).not.toThrow();
  });

  it("confirm-attendance rejects an undeclared status", () => {
    const app = Fastify();
    expect(() =>
      registerEndpoint(app, confirmAttendanceEndpoint, {
        docs: {},
        handler: async (_request, reply) => {
          // @ts-expect-error 418 is not a declared status of confirm-attendance
          return reply.status(418).send("<html></html>");
        },
      })
    ).not.toThrow();
  });

  it("the deposit transition rejects an undeclared status", () => {
    const app = Fastify();
    expect(() =>
      registerEndpoint(app, depositEndpoints.capture, {
        docs: {},
        handler: async (_request, reply) => {
          // @ts-expect-error 418 is not a declared status of a deposit transition
          return reply.status(418).send(TEAPOT);
        },
      })
    ).not.toThrow();
  });

  it("cancel accepts a declared status", () => {
    const app = Fastify();
    expect(() =>
      registerEndpoint(app, manageReservationEndpoints.cancel, {
        docs: {},
        handler: async (_request, reply) =>
          reply.status(409).send({
            type: "about:blank",
            title: "Conflict",
            status: 409,
            detail: "The reservation is already cancelled or completed",
            code: "CONFLICT",
          }),
      })
    ).not.toThrow();
  });
});

/** The typed definitions do not move the token model: each handler stays wrapped. */
describe("manage-booking routes keep manageTokenScoped", () => {
  const routeDir = new URL(".", import.meta.url);
  it.each(["modify-reservation.ts", "cancel-reservation.ts", "confirm-attendance.ts"])(
    "%s wraps its handler in manageTokenScoped",
    (file) => {
      const source = readFileSync(new URL(file, routeDir), "utf8");
      expect(source).toMatch(/handler:\s*manageTokenScoped</);
    }
  );
});
