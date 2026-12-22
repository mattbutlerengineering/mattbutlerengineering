import fp from "fastify-plugin";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { createProblemDetails } from "@mbe/types";
import { captureRequestError } from "@mbe/sentry/node";
import { classifyError } from "./classify-error.js";

function parseJsonObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export const errorHandlerPlugin: FastifyPluginAsync = fp(async (fastify) => {
  // Routes and auth hooks that send a problem body themselves leave it typed
  // `application/json`; mark it `application/problem+json` here, in one place
  // (RFC 9457, ADR-068). Only 4xx/5xx JSON bodies carrying the problem members
  // whose `status` matches the HTTP status are touched.
  fastify.addHook("onSend", async (_request, reply, payload) => {
    if (reply.statusCode < 400 || typeof payload !== "string") return payload;
    const contentType = String(reply.getHeader("content-type") ?? "");
    if (!contentType.toLowerCase().startsWith("application/json")) return payload;
    const body = parseJsonObject(payload);
    if (body !== null && "type" in body && "title" in body && body.status === reply.statusCode) {
      reply.header("content-type", "application/problem+json; charset=utf-8");
    }
    return payload;
  });

  fastify.setErrorHandler((error, request: FastifyRequest, reply: FastifyReply) => {
    request.log.error(error);

    const { status, title, detail, extensions } = classifyError(error);

    // Single owner of the error-handler slot (ADR-008): report classified 5xx
    // errors to Sentry here. 4xx errors (including Prisma P2025/P2002/P2003 and
    // ZodError that carry no `statusCode`) are owned by the onResponse policy.
    if (status >= 500) {
      captureRequestError(error, request, reply);
    }

    const problemDetails = createProblemDetails(
      status,
      title,
      detail,
      "about:blank",
      request.url,
      extensions
    );

    reply.status(status).type("application/problem+json").send(problemDetails);
  });
});
