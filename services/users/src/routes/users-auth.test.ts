/**
 * Tests for authorization branches in user routes.
 *
 * The existing users.test.ts uses an admin JWT (permissions: ["admin"]) for all
 * requests, so the non-admin code paths (own-profile checks, 401/403 guards)
 * are never exercised. This file covers those branches.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { MOCK_JWT_PAYLOAD, makeUser } from "../test/fixtures.js";

vi.mock("../services/user.js", () => ({
  userService: {
    list: vi.fn(),
    getById: vi.fn(),
    getByEmail: vi.fn(),
    create: vi.fn(),
    findOrCreate: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    updatePreferencesByEmail: vi.fn(),
  },
}));

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

const nonAdminPayload = {
  ...MOCK_JWT_PAYLOAD,
  permissions: [], // no admin
};

vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));

import { userService } from "../services/user.js";
import { jwtVerify } from "jose";
import { buildApp } from "../app.js";

describe("User routes — authorization branches", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.test.com",
    };
    app = await buildApp({ logger: false });
    await app.ready();
  });

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.test.com",
    };
    // Default: non-admin user
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: nonAdminPayload,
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

  // ── GET /api/v1/users (list) ─────────────────────────────────────

  describe("GET /api/v1/users — non-admin", () => {
    it("returns 403 when non-admin tries to list users", async () => {
      const response = await app.inject({
        method: "GET",
        url: "/api/v1/users",
        headers: { authorization: "Bearer valid-token" },
      });

      expect(response.statusCode).toBe(403);
      const body = JSON.parse(response.body);
      expect(body.title).toBe("Forbidden");
    });
  });

  // ── GET /api/v1/users/:id — non-admin ────────────────────────────

  describe("GET /api/v1/users/:id — non-admin", () => {
    it("allows non-admin to access their own profile", async () => {
      const ownUser = makeUser({ id: "own-user-id", email: "test@example.com" });
      vi.mocked(userService.getByEmail).mockResolvedValueOnce(ownUser);
      vi.mocked(userService.getById).mockResolvedValueOnce(ownUser);

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/users/own-user-id",
        headers: { authorization: "Bearer valid-token" },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data.id).toBe("own-user-id");
    });

    it("returns 403 when non-admin tries to access another user", async () => {
      const ownUser = makeUser({ id: "own-user-id", email: "test@example.com" });
      vi.mocked(userService.getByEmail).mockResolvedValueOnce(ownUser);

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/users/other-user-id",
        headers: { authorization: "Bearer valid-token" },
      });

      expect(response.statusCode).toBe(403);
      const body = JSON.parse(response.body);
      expect(body.title).toBe("Forbidden");
    });

    it("returns 401 when non-admin user not found in database (identity unresolvable)", async () => {
      vi.mocked(userService.getByEmail).mockResolvedValueOnce(null);

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/users/some-id",
        headers: { authorization: "Bearer valid-token" },
      });

      expect(response.statusCode).toBe(401);
    });

    it("returns 401 when auth user has no email (get by id)", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: { ...nonAdminPayload, email: undefined },
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({}) })
      );

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/users/some-id",
        headers: { authorization: "Bearer valid-token" },
      });

      expect(response.statusCode).toBe(401);
      vi.unstubAllGlobals();
    });
  });

  // ── PATCH /api/v1/users/:id — non-admin ──────────────────────────

  describe("PATCH /api/v1/users/:id — non-admin", () => {
    it("allows non-admin to update their own profile", async () => {
      const ownUser = makeUser({ id: "own-user-id", email: "test@example.com" });
      const updatedUser = makeUser({
        id: "own-user-id",
        email: "test@example.com",
        name: "New Name",
      });
      vi.mocked(userService.getByEmail).mockResolvedValueOnce(ownUser);
      vi.mocked(userService.update).mockResolvedValueOnce(updatedUser);

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/users/own-user-id",
        headers: { authorization: "Bearer valid-token" },
        payload: { name: "New Name" },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data.name).toBe("New Name");
    });

    it("returns 403 when non-admin tries to update another user", async () => {
      const ownUser = makeUser({ id: "own-user-id", email: "test@example.com" });
      vi.mocked(userService.getByEmail).mockResolvedValueOnce(ownUser);

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/users/other-user-id",
        headers: { authorization: "Bearer valid-token" },
        payload: { name: "Hacked" },
      });

      expect(response.statusCode).toBe(403);
    });

    it("returns 401 when auth user has no email (update)", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: { ...nonAdminPayload, email: undefined },
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({}) })
      );

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/users/some-id",
        headers: { authorization: "Bearer valid-token" },
        payload: { name: "X" },
      });

      expect(response.statusCode).toBe(401);
      vi.unstubAllGlobals();
    });

    it("returns 401 when non-admin user not found in database (update, identity unresolvable)", async () => {
      vi.mocked(userService.getByEmail).mockResolvedValueOnce(null);

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/users/some-id",
        headers: { authorization: "Bearer valid-token" },
        payload: { name: "X" },
      });

      expect(response.statusCode).toBe(401);
    });
  });

  // ── DELETE /api/v1/users/:id — non-admin ─────────────────────────

  describe("DELETE /api/v1/users/:id — non-admin", () => {
    it("allows non-admin to delete their own profile", async () => {
      const ownUser = makeUser({ id: "own-user-id", email: "test@example.com" });
      vi.mocked(userService.getByEmail).mockResolvedValueOnce(ownUser);
      vi.mocked(userService.delete).mockResolvedValueOnce(true);

      const response = await app.inject({
        method: "DELETE",
        url: "/api/v1/users/own-user-id",
        headers: { authorization: "Bearer valid-token" },
      });

      expect(response.statusCode).toBe(204);
    });

    it("returns 403 when non-admin tries to delete another user", async () => {
      const ownUser = makeUser({ id: "own-user-id", email: "test@example.com" });
      vi.mocked(userService.getByEmail).mockResolvedValueOnce(ownUser);

      const response = await app.inject({
        method: "DELETE",
        url: "/api/v1/users/other-user-id",
        headers: { authorization: "Bearer valid-token" },
      });

      expect(response.statusCode).toBe(403);
    });

    it("returns 401 when auth user has no email (delete)", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: { ...nonAdminPayload, email: undefined },
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({}) })
      );

      const response = await app.inject({
        method: "DELETE",
        url: "/api/v1/users/some-id",
        headers: { authorization: "Bearer valid-token" },
      });

      expect(response.statusCode).toBe(401);
      vi.unstubAllGlobals();
    });

    it("returns 404 when deleting a non-existent user", async () => {
      // Admin JWT for this test so we bypass auth checks
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: { ...MOCK_JWT_PAYLOAD, permissions: ["admin"] },
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.mocked(userService.delete).mockResolvedValueOnce(false);

      const response = await app.inject({
        method: "DELETE",
        url: "/api/v1/users/nonexistent",
        headers: { authorization: "Bearer valid-token" },
      });

      expect(response.statusCode).toBe(404);
    });

    it("returns 401 when non-admin user not found in database (delete, identity unresolvable)", async () => {
      vi.mocked(userService.getByEmail).mockResolvedValueOnce(null);

      const response = await app.inject({
        method: "DELETE",
        url: "/api/v1/users/some-id",
        headers: { authorization: "Bearer valid-token" },
      });

      expect(response.statusCode).toBe(401);
    });
  });

  // ── GET /api/v1/users/me — edge cases ────────────────────────────

  describe("GET /api/v1/users/me — edge cases", () => {
    it("returns 401 when auth user has no email and userinfo has none either", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: { ...nonAdminPayload, email: undefined },
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({}) })
      );

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/users/me",
        headers: { authorization: "Bearer valid-token" },
      });

      expect(response.statusCode).toBe(401);
      const body = JSON.parse(response.body);
      expect(body.title).toBe("Unauthorized");
      vi.unstubAllGlobals();
    });

    // Auth0 access tokens scoped to a custom API audience never carry profile
    // claims (ADR-010) — only the ID token does — so a real production token
    // always has `email: undefined` here. /me falls back to the OIDC
    // userinfo endpoint (same bearer token) to recover it (#9563).
    it("falls back to the userinfo endpoint when the token has no email claim", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: { ...nonAdminPayload, email: undefined, email_verified: undefined },
        protectedHeader: { alg: "RS256" },
      } as never);
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          email: "test@example.com",
          email_verified: true,
          name: "Test User",
          picture: "https://example.com/pic.jpg",
        }),
      });
      vi.stubGlobal("fetch", fetchMock);
      const provisionedUser = makeUser({ email: "test@example.com" });
      vi.mocked(userService.findOrCreate).mockResolvedValueOnce(provisionedUser);

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/users/me",
        headers: { authorization: "Bearer valid-token" },
      });

      expect(response.statusCode).toBe(200);
      expect(fetchMock).toHaveBeenCalledWith(
        "https://test.auth0.com/userinfo",
        expect.objectContaining({ headers: { Authorization: "Bearer valid-token" } })
      );
      expect(userService.findOrCreate).toHaveBeenCalledWith(
        expect.objectContaining({ email: "test@example.com" })
      );
      vi.unstubAllGlobals();
    });

    // Identity here is keyed on the JWT email (findOrCreate upsert), so an
    // unverified email must never resolve or create a user record.
    it.each([
      ["false", { email_verified: false }],
      ["absent", { email_verified: undefined }],
    ])(
      "returns 403 without touching the service when email_verified is %s",
      async (_label, claim) => {
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: { ...nonAdminPayload, ...claim },
          protectedHeader: { alg: "RS256" },
        } as never);

        const response = await app.inject({
          method: "GET",
          url: "/api/v1/users/me",
          headers: { authorization: "Bearer valid-token" },
        });

        expect(response.statusCode).toBe(403);
        const body = JSON.parse(response.body);
        expect(body).toMatchObject({
          type: "about:blank",
          status: 403,
          title: "Forbidden",
          detail: "Email address must be verified",
        });
        expect(userService.findOrCreate).not.toHaveBeenCalled();
        expect(userService.getByEmail).not.toHaveBeenCalled();
      }
    );
  });

  // ── PATCH /api/v1/users/me/preferences ───────────────────────────

  describe("PATCH /api/v1/users/me/preferences", () => {
    it("updates preferences for authenticated user", async () => {
      const updatedUser = makeUser({
        email: "test@example.com",
        preferences: { theme: "dark", emailNotifications: true, marketingEmails: false },
      });
      vi.mocked(userService.updatePreferencesByEmail).mockResolvedValueOnce(updatedUser);

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/users/me/preferences",
        headers: { authorization: "Bearer valid-token" },
        payload: { theme: "dark" },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body.data.preferences.theme).toBe("dark");
    });

    it("returns 401 when auth user has no email and userinfo has none either", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: { ...nonAdminPayload, email: undefined },
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({}) })
      );

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/users/me/preferences",
        headers: { authorization: "Bearer valid-token" },
        payload: { theme: "dark" },
      });

      expect(response.statusCode).toBe(401);
      vi.unstubAllGlobals();
    });

    it("falls back to the userinfo endpoint when the token has no email claim", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: { ...nonAdminPayload, email: undefined, email_verified: undefined },
        protectedHeader: { alg: "RS256" },
      } as never);
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({
          ok: true,
          json: async () => ({ email: "test@example.com", email_verified: true }),
        })
      );
      const updatedUser = makeUser({
        email: "test@example.com",
        preferences: { theme: "dark", emailNotifications: true, marketingEmails: false },
      });
      vi.mocked(userService.updatePreferencesByEmail).mockResolvedValueOnce(updatedUser);

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/users/me/preferences",
        headers: { authorization: "Bearer valid-token" },
        payload: { theme: "dark" },
      });

      expect(response.statusCode).toBe(200);
      expect(userService.updatePreferencesByEmail).toHaveBeenCalledWith("test@example.com", {
        theme: "dark",
      });
      vi.unstubAllGlobals();
    });

    it.each([
      ["false", { email_verified: false }],
      ["absent", { email_verified: undefined }],
    ])(
      "returns 403 without writing preferences when email_verified is %s",
      async (_label, claim) => {
        vi.mocked(jwtVerify).mockResolvedValueOnce({
          payload: { ...nonAdminPayload, ...claim },
          protectedHeader: { alg: "RS256" },
        } as never);

        const response = await app.inject({
          method: "PATCH",
          url: "/api/v1/users/me/preferences",
          headers: { authorization: "Bearer valid-token" },
          payload: { theme: "dark" },
        });

        expect(response.statusCode).toBe(403);
        const body = JSON.parse(response.body);
        expect(body).toMatchObject({
          type: "about:blank",
          status: 403,
          title: "Forbidden",
          detail: "Email address must be verified",
        });
        expect(userService.updatePreferencesByEmail).not.toHaveBeenCalled();
      }
    );

    it("returns 404 when user not found", async () => {
      vi.mocked(userService.updatePreferencesByEmail).mockResolvedValueOnce(null);

      const response = await app.inject({
        method: "PATCH",
        url: "/api/v1/users/me/preferences",
        headers: { authorization: "Bearer valid-token" },
        payload: { theme: "dark" },
      });

      expect(response.statusCode).toBe(404);
    });
  });
});
