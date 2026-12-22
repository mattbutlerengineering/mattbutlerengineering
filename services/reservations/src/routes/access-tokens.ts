import type { FastifyPluginAsync } from "fastify";
import { accessTokenEndpoints, createProblemDetails } from "@mbe/types";
import { requireAuth } from "@mbe/auth/fastify";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { isPatRequest, isWriteScopedPatRequest } from "../middleware/pat-auth.js";
import { TooManyAccessTokensError } from "../services/access-token.js";

/**
 * `GET /api/v1/me/access-token` (#9781): lets a remote MCP server learn whether
 * the bearer it was handed carries the write scope, so it can offer write
 * tools. It answers only `{ write }` for the caller's own token (never the
 * secret, an id, or another user's token) and 404 for a session caller. It sits
 * outside the blocked tokens prefix on purpose.
 */
export const currentAccessTokenRoutes: FastifyPluginAsync = async (fastify) => {
  registerEndpoint(fastify, accessTokenEndpoints.current, {
    docs: {
      summary: "Whether the presented personal access token carries the write scope",
      tags: ["Access tokens"],
    },
    preValidation: requireAuth,
    handler: async (request, reply) => {
      if (!isPatRequest(request)) {
        return reply
          .code(404)
          .send(createProblemDetails(404, "Not Found", "This is not a personal access token."));
      }
      return { data: { write: isWriteScopedPatRequest(request) } };
    },
  });
};

/**
 * Personal access tokens (#9663): a user mints, lists and revokes the
 * read-only bearers remote MCP clients use. The routes sit behind the normal
 * Auth0 `requireAuth`; a token can never mint or revoke tokens. Tokens belong
 * to the caller's `sub`, so another user's id answers 404.
 */
export const accessTokenRoutes: FastifyPluginAsync = async (fastify) => {
  const { accessTokenService } = fastify.services;
  const subOf = (request: { user?: { raw: { sub?: string } } }): string =>
    request.user?.raw.sub ?? "";

  registerEndpoint(fastify, accessTokenEndpoints.mint, {
    docs: {
      summary: "Mint a personal access token (the plaintext is returned once)",
      tags: ["Access tokens"],
    },
    preValidation: requireAuth,
    handler: async (request, reply) => {
      try {
        const data = await accessTokenService.mint(subOf(request), request.body);
        return reply.code(201).send({ data });
      } catch (error) {
        if (error instanceof TooManyAccessTokensError) {
          return reply.code(409).send(createProblemDetails(409, "Conflict", error.message));
        }
        throw error;
      }
    },
  });

  registerEndpoint(fastify, accessTokenEndpoints.list, {
    docs: {
      summary: "List the caller's personal access tokens",
      tags: ["Access tokens"],
    },
    preValidation: requireAuth,
    handler: async (request) => ({ data: await accessTokenService.list(subOf(request)) }),
  });

  registerEndpoint(fastify, accessTokenEndpoints.revoke, {
    docs: {
      summary: "Revoke a personal access token",
      tags: ["Access tokens"],
    },
    preValidation: requireAuth,
    handler: async (request, reply) => {
      if (!(await accessTokenService.revoke(subOf(request), request.params.id))) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", "Token not found"));
      }
      return reply.code(204).send();
    },
  });
};
