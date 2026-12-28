import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import {
  type User,
  type UserStats,
  type CreateUserRequest,
  type UpdateUserRequest,
  type UpdatePreferencesRequest,
  type ApiResponse,
  type ProblemDetails,
  type PaginatedResponse,
  createProblemDetails,
} from "@mbe/types";
import {
  requireAuth,
  requireAdmin,
  requireOwnershipOrAdmin,
  resolveProfileClaims,
} from "@mbe/auth/fastify";
import type { AuthUser } from "@mbe/auth/fastify";
import { parsePaginationQuery, createListResponseSchema } from "@mbe/database";
import { userService } from "../services/user.js";

/**
 * `request.user`, enriched with profile claims from the OIDC userinfo
 * endpoint when the bearer token itself didn't carry them.
 *
 * Auth0 access tokens scoped to a custom API audience never carry profile
 * claims (`email`, `name`, `picture`, `email_verified`) — only the ID token
 * does (ADR-010) — so for a real production token `request.user.email` is
 * always `undefined`. Every email-keyed identity check below goes through
 * here instead of reading `request.user` directly, so the userinfo fallback
 * applies uniformly (#9563). The fallback itself lives in `@mbe/auth`
 * (`resolveProfileClaims`) so every service built on `toAuthUser` can reach
 * it without duplicating the Auth0 HTTP call.
 */
async function resolveAuthUser(request: FastifyRequest): Promise<AuthUser | undefined> {
  const authority = process.env.AUTH_AUTHORITY;
  if (!authority) return request.user;
  return resolveProfileClaims(request, request.user, authority);
}

/**
 * Returns the requesting user's database cuid by looking up their JWT email.
 *
 * Requires emailVerified === true (fail closed when the claim is absent or
 * false) — this resolver keys identity on email rather than the JWT subject,
 * so an unverified email would let a caller register an account with a
 * victim's address and pass ownership checks for the victim's profile.
 */
async function resolveCurrentUserId(request: FastifyRequest): Promise<string | null> {
  const authUser = await resolveAuthUser(request);
  if (authUser?.emailVerified !== true) return null;
  const email = authUser.email;
  if (!email) return null;
  const user = await userService.getByEmail(email);
  return user?.id ?? null;
}

/**
 * /me and /me/preferences key identity on the JWT email, so — like
 * resolveCurrentUserId above — they must fail closed unless the email is
 * verified, or a token carrying someone else's unverified address would
 * read or write that user's record.
 */
const unverifiedEmailProblem = (): ProblemDetails =>
  createProblemDetails(403, "Forbidden", "Email address must be verified");

/** Returns the target user id from the route param `:id`. */
function resolveTargetUserId(request: FastifyRequest): Promise<string | null> {
  const params = request.params as { id?: string };
  return Promise.resolve(params.id ?? null);
}

const requireUserOwnershipOrAdmin = requireOwnershipOrAdmin(
  resolveTargetUserId,
  resolveCurrentUserId
);

export const userRoutes: FastifyPluginAsync = async (fastify) => {
  // List users
  fastify.get<{
    Querystring: { page?: string; limit?: string };
    Reply: PaginatedResponse<User> & { stats: UserStats };
  }>(
    "/",
    {
      preValidation: requireAuth,
      preHandler: requireAdmin,
      schema: {
        summary: "List all users",
        operationId: "listUsers",
        description:
          "Retrieve a paginated list of all users in the system, plus aggregate stats (total, verified, created this month) across every user -- not just this page. Results are ordered by creation date (newest first).",
        tags: ["Users"],
        querystring: {
          type: "object",
          properties: {
            page: {
              type: "string",
              default: "1",
              description: "Page number (1-indexed)",
            },
            limit: {
              type: "string",
              default: "10",
              description: "Number of users per page (max 100)",
            },
          },
        },
        response: {
          200: {
            description: "Successful response with paginated user list and aggregate stats",
            type: "object",
            properties: {
              ...createListResponseSchema("User#").properties,
              stats: {
                type: "object",
                properties: {
                  total: { type: "number" },
                  verified: { type: "number" },
                  newThisMonth: { type: "number" },
                },
              },
            },
          },
          500: {
            description: "Internal server error",
            $ref: "ProblemDetails#",
          },
        },
      },
    },
    async (request) => {
      const { page, limit } = parsePaginationQuery(request.query);
      return userService.list(page, limit);
    }
  );

  // Get user by ID
  fastify.get<{
    Params: { id: string };
    Reply: ApiResponse<User> | ProblemDetails;
  }>(
    "/:id",
    {
      preValidation: requireAuth,
      preHandler: requireUserOwnershipOrAdmin,
      schema: {
        summary: "Get user by ID",
        operationId: "getUserById",
        description: "Retrieve a single user by their unique identifier.",
        tags: ["Users"],
        params: {
          type: "object",
          properties: {
            id: {
              type: "string",
              description: "Unique user identifier",
            },
          },
          required: ["id"],
        },
        response: {
          200: {
            description: "User found",
            type: "object",
            properties: {
              data: { $ref: "User#" },
            },
          },
          404: {
            description: "User not found",
            $ref: "ProblemDetails#",
          },
          500: {
            description: "Internal server error",
            $ref: "ProblemDetails#",
          },
        },
      },
    },
    async (request, reply) => {
      const user = await userService.getById(request.params.id);
      if (!user) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", "User not found"));
      }
      return { data: user };
    }
  );

  // Create user
  fastify.post<{
    Body: CreateUserRequest;
    Reply: ApiResponse<User> | ProblemDetails;
  }>(
    "/",
    {
      preValidation: requireAuth,
      preHandler: requireAdmin,
      config: {
        rateLimit: {
          max: 20,
          timeWindow: "1 minute",
        },
      },
      schema: {
        summary: "Create a new user",
        operationId: "createUser",
        description: "Create a new user account. Email must be unique across the system.",
        tags: ["Users"],
        body: {
          type: "object",
          description: "User creation payload",
          properties: {
            email: {
              type: "string",
              format: "email",
              description: "User's email address (must be unique)",
            },
            name: {
              type: "string",
              description: "User's display name",
            },
            picture: {
              type: "string",
              format: "uri",
              description: "URL to user's profile picture",
            },
          },
          required: ["email"],
        },
        response: {
          201: {
            description: "User created successfully",
            type: "object",
            properties: {
              data: { $ref: "User#" },
            },
          },
          400: {
            description: "Invalid request body or email already exists",
            $ref: "ProblemDetails#",
          },
          500: {
            description: "Internal server error",
            $ref: "ProblemDetails#",
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const user = await userService.create(request.body);
        return reply.code(201).send({ data: user });
      } catch (error) {
        if (error instanceof Error && error.message.includes("Unique constraint")) {
          return reply
            .code(400)
            .send(
              createProblemDetails(400, "Bad Request", "A user with this email already exists")
            );
        }
        throw error;
      }
    }
  );

  // Update user
  fastify.patch<{
    Params: { id: string };
    Body: UpdateUserRequest;
    Reply: ApiResponse<User> | ProblemDetails;
  }>(
    "/:id",
    {
      preValidation: requireAuth,
      preHandler: requireUserOwnershipOrAdmin,
      schema: {
        summary: "Update a user",
        operationId: "updateUser",
        description:
          "Update an existing user's profile information. Only provided fields will be updated.",
        tags: ["Users"],
        params: {
          type: "object",
          properties: {
            id: {
              type: "string",
              description: "Unique user identifier",
            },
          },
          required: ["id"],
        },
        body: {
          type: "object",
          description: "Fields to update",
          properties: {
            name: {
              type: "string",
              description: "New display name",
            },
            picture: {
              type: ["string", "null"],
              format: "uri",
              description: "New profile picture URL, or null to remove it",
            },
          },
        },
        response: {
          200: {
            description: "User updated successfully",
            type: "object",
            properties: {
              data: { $ref: "User#" },
            },
          },
          404: {
            description: "User not found",
            $ref: "ProblemDetails#",
          },
          500: {
            description: "Internal server error",
            $ref: "ProblemDetails#",
          },
        },
      },
    },
    async (request, reply) => {
      const user = await userService.update(request.params.id, request.body);
      if (!user) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", "User not found"));
      }
      return { data: user };
    }
  );

  // Delete user
  fastify.delete<{
    Params: { id: string };
  }>(
    "/:id",
    {
      preValidation: requireAuth,
      preHandler: requireUserOwnershipOrAdmin,
      schema: {
        summary: "Delete a user",
        operationId: "deleteUser",
        description: "Permanently delete a user account. This action cannot be undone.",
        tags: ["Users"],
        params: {
          type: "object",
          properties: {
            id: {
              type: "string",
              description: "Unique user identifier",
            },
          },
          required: ["id"],
        },
        response: {
          204: {
            description: "User deleted successfully",
            type: "null",
          },
          404: {
            description: "User not found",
            $ref: "ProblemDetails#",
          },
          500: {
            description: "Internal server error",
            $ref: "ProblemDetails#",
          },
        },
      },
    },
    async (request, reply) => {
      const deleted = await userService.delete(request.params.id);
      if (!deleted) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", "User not found"));
      }
      return reply.code(204).send();
    }
  );

  // Get current user (from JWT)
  fastify.get<{
    Reply: ApiResponse<User> | ProblemDetails;
  }>(
    "/me",
    {
      preValidation: requireAuth,
      schema: {
        summary: "Get current authenticated user",
        operationId: "getCurrentUser",
        description:
          "Retrieve the profile of the currently authenticated user. If the user doesn't exist in the database, they will be automatically created.",
        tags: ["Users"],
        security: [{ bearerAuth: [] }],
        response: {
          200: {
            description: "Current user profile",
            type: "object",
            properties: {
              data: { $ref: "User#" },
            },
          },
          401: {
            description: "Authentication required or token invalid",
            $ref: "ProblemDetails#",
          },
          500: {
            description: "Internal server error",
            $ref: "ProblemDetails#",
          },
        },
      },
    },
    async (request, reply) => {
      const authUser = await resolveAuthUser(request);
      if (!authUser || !authUser.email) {
        return reply
          .code(401)
          .send(createProblemDetails(401, "Unauthorized", "Authentication required"));
      }
      if (authUser.emailVerified !== true) {
        return reply.code(403).send(unverifiedEmailProblem());
      }

      // Use findOrCreate (upsert) to prevent race conditions when two
      // concurrent first-login requests both try to create the same user
      const user = await userService.findOrCreate({
        email: authUser.email,
        name: authUser.name,
        picture: authUser.picture,
      });
      return { data: user };
    }
  );

  // Update current user's preferences
  fastify.patch<{
    Body: UpdatePreferencesRequest;
    Reply: ApiResponse<User> | ProblemDetails;
  }>(
    "/me/preferences",
    {
      preValidation: requireAuth,
      schema: {
        summary: "Update current user's preferences",
        operationId: "updateCurrentUserPreferences",
        description:
          "Update preference settings for the currently authenticated user. Only provided fields will be updated.",
        tags: ["Users"],
        security: [{ bearerAuth: [] }],
        body: {
          type: "object",
          description: "Preference fields to update",
          properties: {
            theme: {
              type: "string",
              enum: ["light", "dark", "system"],
              description: "UI theme preference",
            },
            emailNotifications: {
              type: "boolean",
              description: "Enable or disable email notifications",
            },
            marketingEmails: {
              type: "boolean",
              description: "Enable or disable marketing emails",
            },
          },
        },
        response: {
          200: {
            description: "Preferences updated successfully",
            type: "object",
            properties: {
              data: { $ref: "User#" },
            },
          },
          401: {
            description: "Authentication required or token invalid",
            $ref: "ProblemDetails#",
          },
          404: {
            description: "User not found",
            $ref: "ProblemDetails#",
          },
          500: {
            description: "Internal server error",
            $ref: "ProblemDetails#",
          },
        },
      },
    },
    async (request, reply) => {
      const authUser = await resolveAuthUser(request);
      if (!authUser || !authUser.email) {
        return reply
          .code(401)
          .send(createProblemDetails(401, "Unauthorized", "Authentication required"));
      }
      if (authUser.emailVerified !== true) {
        return reply.code(403).send(unverifiedEmailProblem());
      }

      const user = await userService.updatePreferencesByEmail(authUser.email, request.body);
      if (!user) {
        return reply.code(404).send(createProblemDetails(404, "Not Found", "User not found"));
      }
      return { data: user };
    }
  );
};
