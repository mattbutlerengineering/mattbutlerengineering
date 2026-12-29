import { describe, it, expect, vi, beforeAll, beforeEach, afterEach, afterAll } from "vitest";
import { buildApp } from "../app.js";
import type { FastifyInstance } from "fastify";

// Mock the user service
vi.mock("../services/user.js", () => ({
  userService: {
    list: vi.fn(),
    getById: vi.fn(),
    getByEmail: vi.fn(),
    create: vi.fn(),
    findOrCreate: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
}));

// Mock the database (needed for health check registration)
vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

// Mock jose library for JWT verification
vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));

import { userService } from "../services/user.js";
import { jwtVerify } from "jose";

const mockJWTPayload = {
  sub: "auth0|user-123",
  iss: "https://test.auth0.com/",
  aud: "https://api.example.com",
  exp: Math.floor(Date.now() / 1000) + 3600,
  iat: Math.floor(Date.now() / 1000),
  email: "test@example.com",
  email_verified: true,
  name: "Test User",
  picture: "https://example.com/pic.jpg",
  permissions: ["admin"],
};

const mockUser = {
  id: "user-123",
  email: "test@example.com",
  name: "Test User",
  picture: "https://example.com/pic.jpg",
  emailVerified: true,
  preferences: {},
  createdAt: "2026-01-25T00:00:00.000Z",
  updatedAt: "2026-01-25T00:00:00.000Z",
};

describe("User Routes", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH0_DOMAIN: "test.auth0.com",
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
    };
    app = await buildApp({ logger: false });
    await app.ready();
  });

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      AUTH0_DOMAIN: "test.auth0.com",
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
    };
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: mockJWTPayload,
      protectedHeader: { alg: "RS256" },
    } as never);
  });

  afterEach(() => {
    vi.clearAllMocks();
    process.env = originalEnv;
  });

  afterAll(async () => {
    await app.close();
  });

  describe("GET /api/v1/users", () => {
    it("returns 401 without auth token", async () => {
      const response = await app.inject({
        method: "GET",
        url: "/api/v1/users",
      });

      expect(response.statusCode).toBe(401);
    });

    it("returns paginated list of users", async () => {
      vi.mocked(userService.list).mockResolvedValueOnce({
        data: [mockUser],
        pagination: {
          page: 1,
          limit: 10,
          total: 1,
          totalPages: 1,
          hasNext: false,
          hasPrev: false,
        },
        stats: { total: 1, verified: 1, newThisMonth: 1 },
      });

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/users",
        headers: { authorization: "Bearer valid-token" },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data).toHaveLength(1);
      expect(body.data[0].email).toBe("test@example.com");
      expect(body.pagination.total).toBe(1);
    });

    it("respects page and limit query params", async () => {
      vi.mocked(userService.list).mockResolvedValueOnce({
        data: [],
        pagination: {
          page: 2,
          limit: 5,
          total: 10,
          totalPages: 2,
          hasNext: false,
          hasPrev: true,
        },
        stats: { total: 10, verified: 4, newThisMonth: 2 },
      });

      await app.inject({
        method: "GET",
        url: "/api/v1/users?page=2&limit=5",
        headers: { authorization: "Bearer valid-token" },
      });

      expect(userService.list).toHaveBeenCalledWith(2, 5);
    });

    it("includes aggregate stats across every user, not just the returned page", async () => {
      // A venue with far more users than fit on one page (10): the response
      // schema must carry `stats` through -- an undeclared field here would
      // be silently stripped by Fastify's response serializer.
      vi.mocked(userService.list).mockResolvedValueOnce({
        data: [mockUser],
        pagination: {
          page: 1,
          limit: 10,
          total: 237,
          totalPages: 24,
          hasNext: true,
          hasPrev: false,
        },
        stats: { total: 237, verified: 7, newThisMonth: 3 },
      });

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/users",
        headers: { authorization: "Bearer valid-token" },
      });

      const body = JSON.parse(response.body);
      expect(body.stats).toEqual({ total: 237, verified: 7, newThisMonth: 3 });
    });
  });

  describe("GET /api/v1/users/:id", () => {
    it("returns user by ID", async () => {
      vi.mocked(userService.getById).mockResolvedValueOnce(mockUser);

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/users/user-123",
        headers: { authorization: "Bearer valid-token" },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data.id).toBe("user-123");
      expect(body.data.email).toBe("test@example.com");
    });

    it("returns 404 when user not found", async () => {
      vi.mocked(userService.getById).mockResolvedValueOnce(null);

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/users/nonexistent",
        headers: { authorization: "Bearer valid-token" },
      });

      expect(response.statusCode).toBe(404);
      const body = JSON.parse(response.body);
      expect(body.title).toBe("Not Found");
    });
  });

  describe("POST /api/v1/users", () => {
    it("returns 403 when caller is not an admin", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: { ...mockJWTPayload, permissions: [] },
        protectedHeader: { alg: "RS256" },
      } as never);

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/users",
        headers: { authorization: "Bearer valid-token" },
        payload: {
          email: "squatter@example.com",
        },
      });

      expect(response.statusCode).toBe(403);
      expect(userService.create).not.toHaveBeenCalled();
    });

    it("creates a new user when caller is an admin", async () => {
      vi.mocked(userService.create).mockResolvedValueOnce(mockUser);

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/users",
        headers: { authorization: "Bearer valid-token" },
        payload: {
          email: "test@example.com",
          name: "Test User",
        },
      });

      expect(response.statusCode).toBe(201);
      const body = JSON.parse(response.body);
      expect(body.data.email).toBe("test@example.com");
    });

    it("creates user with email only", async () => {
      const userWithoutName = { ...mockUser, name: null };
      vi.mocked(userService.create).mockResolvedValueOnce(userWithoutName);

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/users",
        headers: { authorization: "Bearer valid-token" },
        payload: {
          email: "minimal@example.com",
        },
      });

      expect(response.statusCode).toBe(201);
      expect(userService.create).toHaveBeenCalledWith({
        email: "minimal@example.com",
      });
    });

    it("rejects an invalid email with 400", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/users",
        headers: { authorization: "Bearer valid-token" },
        payload: {
          email: "not-an-email",
        },
      });

      expect(response.statusCode).toBe(400);
      expect(userService.create).not.toHaveBeenCalled();
    });

    it("returns 400 for a duplicate email instead of the generic 409", async () => {
      vi.mocked(userService.create).mockRejectedValueOnce(new Error("Unique constraint failed"));

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/users",
        headers: { authorization: "Bearer valid-token" },
        payload: {
          email: "test@example.com",
        },
      });

      expect(response.statusCode).toBe(400);
      const body = JSON.parse(response.body);
      expect(body.detail).toContain("already exists");
    });

    it("returns 401 without auth token even when body is empty", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/users",
        payload: {},
      });

      expect(response.statusCode).toBe(401);
      expect(userService.create).not.toHaveBeenCalled();
    });

    it("has rate limiting configured at 20 req/min", async () => {
      // This route's rate-limit bucket is shared across every request the
      // suite-wide `app` handles, so a fresh instance is needed here to start
      // the count at zero — the shared app would carry over requests already
      // made by the other POST tests above and trip 429 before request 21.
      const freshApp = await buildApp({ logger: false });
      await freshApp.ready();
      try {
        // Send 21 requests — the 21st should be rate-limited
        const responses = [];
        for (let i = 0; i < 21; i++) {
          const response = await freshApp.inject({
            method: "POST",
            url: "/api/v1/users",
            headers: { authorization: "Bearer valid-token" },
            payload: {
              email: "not-an-email",
            },
          });
          responses.push(response);
        }

        // First 20 return 400 (invalid email), 21st should be rate limited
        for (let i = 0; i < 20; i++) {
          const response = responses[i];
          if (!response) throw new Error(`expected response at index ${i}`);
          expect(response.statusCode).toBe(400);
        }
        const twentyFirst = responses[20];
        if (!twentyFirst) throw new Error("expected a 21st response");
        expect(twentyFirst.statusCode).toBe(429);
        expect(userService.create).not.toHaveBeenCalled();
      } finally {
        await freshApp.close();
      }
    });
  });

  describe("PATCH /api/v1/users/:id", () => {
    it("returns 401 when JWT has no email (resolveCurrentUserId returns null)", async () => {
      // Covers OptionalChaining mutant on `request.user?.email` (line 18) and
      // ConditionalExpression mutant on `if (!email) return null` (line 19).
      //
      // When email is absent, resolveCurrentUserId should return null early
      // WITHOUT calling getByEmail. If the `if (!email) return null` guard is
      // mutated to `if (false) return null`, the function calls getByEmail(undefined)
      // instead. We mock getByEmail to return a real user to make the two code
      // paths observably different: real code → null → 401; mutant → user found
      // → non-null currentId → 403 (different user id than target "user-123").
      // Note: permissions must NOT include "admin" — admins bypass identity check.
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: { ...mockJWTPayload, email: undefined, permissions: [] },
        protectedHeader: { alg: "RS256" },
      } as never);
      // Return a user from getByEmail so mutant path (false-guard) produces a
      // non-null currentId — differentiating it from the real code path (401).
      vi.mocked(userService.getByEmail).mockResolvedValue({ ...mockUser, id: "different-id" });

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/users/user-123",
        headers: { authorization: "Bearer valid-token" },
        payload: { name: "New Name" },
      });

      expect(response.statusCode).toBe(401);
    });

    it("returns 401 when the JWT email is not verified (resolveCurrentUserId returns null)", async () => {
      // Ownership here is keyed on email, not the JWT subject — an unverified
      // email must not resolve an identity, or a caller could register with
      // a victim's email and pass ownership checks for the victim's account.
      // Note: permissions must NOT include "admin" — admins bypass identity check.
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: { ...mockJWTPayload, email_verified: false, permissions: [] },
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(userService.getByEmail).mockResolvedValue(mockUser);

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/users/user-123",
        headers: { authorization: "Bearer valid-token" },
        payload: { name: "New Name" },
      });

      expect(response.statusCode).toBe(401);
    });

    it("updates user", async () => {
      const updatedUser = { ...mockUser, name: "Updated Name" };
      vi.mocked(userService.update).mockResolvedValueOnce(updatedUser);

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/users/user-123",
        headers: { authorization: "Bearer valid-token" },
        payload: {
          name: "Updated Name",
        },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data.name).toBe("Updated Name");
    });

    it("removes the picture when picture is null", async () => {
      vi.mocked(userService.update).mockResolvedValueOnce({ ...mockUser, picture: null });

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/users/user-123",
        headers: { authorization: "Bearer valid-token" },
        payload: { picture: null },
      });

      expect(response.statusCode).toBe(200);
      expect(userService.update).toHaveBeenLastCalledWith("user-123", { picture: null });
      expect(JSON.parse(response.body).data.picture).toBeNull();
    });

    it("returns 404 when updating nonexistent user", async () => {
      vi.mocked(userService.update).mockResolvedValueOnce(null);

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/users/nonexistent",
        headers: { authorization: "Bearer valid-token" },
        payload: {
          name: "New Name",
        },
      });

      expect(response.statusCode).toBe(404);
    });
  });

  describe("DELETE /api/v1/users/:id", () => {
    it("deletes user and returns 204", async () => {
      vi.mocked(userService.delete).mockResolvedValueOnce(true);

      const response = await app.inject({
        method: "DELETE",
        url: "/api/v1/users/user-123",
        headers: { authorization: "Bearer valid-token" },
      });

      expect(response.statusCode).toBe(204);
      expect(userService.delete).toHaveBeenCalledWith("user-123");
    });
  });
});

describe("GET /api/v1/users/me", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH0_DOMAIN: "test.auth0.com",
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
    };
    app = await buildApp({ logger: false });
    await app.ready();
  });

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      AUTH0_DOMAIN: "test.auth0.com",
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
    };
  });

  afterEach(() => {
    vi.clearAllMocks();
    process.env = originalEnv;
  });

  afterAll(async () => {
    await app.close();
  });

  it("returns user data for valid token with existing user", async () => {
    vi.mocked(jwtVerify).mockResolvedValueOnce({
      payload: mockJWTPayload,
      protectedHeader: { alg: "RS256" },
    } as never);

    vi.mocked(userService.findOrCreate).mockResolvedValueOnce(mockUser);

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/users/me",
      headers: {
        authorization: "Bearer valid-token",
      },
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.data.email).toBe("test@example.com");
    expect(userService.findOrCreate).toHaveBeenCalledWith({
      email: "test@example.com",
      name: "Test User",
      picture: "https://example.com/pic.jpg",
    });
  });

  it("creates user and returns data for valid token with new user", async () => {
    vi.mocked(jwtVerify).mockResolvedValueOnce({
      payload: mockJWTPayload,
      protectedHeader: { alg: "RS256" },
    } as never);

    vi.mocked(userService.findOrCreate).mockResolvedValueOnce(mockUser);

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/users/me",
      headers: {
        authorization: "Bearer valid-token",
      },
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.data.email).toBe("test@example.com");
    expect(userService.findOrCreate).toHaveBeenCalledWith({
      email: "test@example.com",
      name: "Test User",
      picture: "https://example.com/pic.jpg",
    });
  });

  it("returns 401 for missing token", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/users/me",
    });

    expect(response.statusCode).toBe(401);
    const body = JSON.parse(response.body);
    expect(body.detail).toBe("Missing or invalid authorization header");
  });

  it("returns 401 for invalid token", async () => {
    vi.mocked(jwtVerify).mockRejectedValueOnce(new Error("Invalid token"));

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/users/me",
      headers: {
        authorization: "Bearer invalid-token",
      },
    });

    expect(response.statusCode).toBe(401);
    const body = JSON.parse(response.body);
    expect(body.detail).toBe("Invalid token");
  });
});

describe("Auth fail-closed behavior", () => {
  const originalEnv = process.env;

  afterEach(() => {
    process.env = originalEnv;
    vi.clearAllMocks();
  });

  it("throws in production when AUTH_AUTHORITY and AUTH_AUDIENCE are missing", async () => {
    process.env = {
      ...originalEnv,
      NODE_ENV: "production",
      AUTH_AUTHORITY: undefined,
      AUTH_AUDIENCE: undefined,
      // validateStartupConfig now refuses a production boot without a DSN, and
      // it runs before the auth gate -- supply one so this test still reaches
      // the fail-closed auth assertion it is actually about.
      SENTRY_DSN: "https://key@o1.ingest.sentry.io/2",
    };

    await expect(buildApp({ logger: false })).rejects.toThrow(
      "Fail-closed: AUTH_AUTHORITY and AUTH_AUDIENCE are required in production"
    );
  });

  // Negative half of the fail-closed rule above: outside production a missing
  // auth config boots, and the auth plugin is NOT registered.
  it.each(["development", "test"])(
    "boots without the auth plugin in %s when env vars are missing",
    async (nodeEnv) => {
      process.env = {
        ...originalEnv,
        NODE_ENV: nodeEnv,
        AUTH_AUTHORITY: undefined,
        AUTH_AUDIENCE: undefined,
      };

      const app = await buildApp({ logger: false });
      try {
        await expect(app.ready()).resolves.toBeDefined();
        // @mbe/auth's plugin decorates the instance with authBypassTestMode;
        // its absence proves the plugin was skipped, not merely that boot worked.
        expect(app.hasDecorator("authBypassTestMode")).toBe(false);
      } finally {
        await app.close();
      }
    }
  );
});
