import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import type { VenueMembershipLookup, VenueRole, VenueRoleLookup } from "@mbe/auth/fastify";
import { buildApp } from "../app.js";
import { LastManagerError, OwnerProtectedError } from "../services/venue-team.js";
import { delegatingLookup } from "../test/delegating-lookup.js";
import { perTestClientIp } from "../test/per-test-client-ip.js";

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));

import { jwtVerify } from "jose";

const VENUE = "venue-1";
const TEAM_URL = `/api/v1/venues/${VENUE}/team`;
const MEMBER_URL = `${TEAM_URL}/members/${encodeURIComponent("auth0|host")}`;
const OWNER_URL = `${TEAM_URL}/members/${encodeURIComponent("auth0|other-owner")}`;

const team = {
  members: [
    {
      userSub: "auth0|manager",
      displayName: null,
      role: "manager",
      isViewer: false,
      isOwner: true,
    },
    {
      userSub: "auth0|host",
      displayName: null,
      role: "host",
      isViewer: true,
      isOwner: false,
    },
  ],
  hostEmergencyClose: false,
  viewerRole: "host",
  viewerCanChangeOwners: false,
};

const svc = { get: vi.fn(), setRole: vi.fn(), setHostEmergencyClose: vi.fn() };

const alwaysMember: VenueMembershipLookup = async () => true;
let activeMembership: VenueMembershipLookup = alwaysMember;
/** Fails loudly if a request reaches the role lookup before a test signed in. */
const noRole: VenueRoleLookup = async () => {
  throw new Error("signInAs(role) was not called for this test");
};
let roleLookup: VenueRoleLookup = noRole;

/** Signs the next request in as `auth0|<role>`, holding `role` at VENUE. */
function signInAs(role: VenueRole, extraPayload: Record<string, unknown> = {}): void {
  vi.mocked(jwtVerify).mockResolvedValue({
    payload: {
      sub: `auth0|${role}`,
      iss: "https://test.auth0.com/",
      aud: "https://api.example.com",
      permissions: [],
      ...extraPayload,
    },
    protectedHeader: { alg: "RS256" },
  } as never);
  roleLookup = async () => role;
}

const BEARER = { authorization: "Bearer token" };

describe("Venue team routes", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;

  // One app for the file. Its role lookup is a delegate to the current test's
  // role (set by signInAs, reset in beforeEach), and perTestClientIp gives each
  // test its own rate-limit bucket, so nothing carries over between tests.
  let nextTest: () => void;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
      AUTH_BYPASS_IN_TESTS: "true",
    };
    app = await buildApp({
      logger: false,
      venueMembershipLookup: delegatingLookup(() => activeMembership),
      venueRoleLookup: delegatingLookup(() => roleLookup),
      services: { venueTeamService: svc as never },
    });
    await app.ready();
    ({ nextTest } = perTestClientIp(app));
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  beforeEach(() => {
    nextTest();
    roleLookup = noRole;
    activeMembership = alwaysMember;
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  it("lets a Host read the team, with the caller's sub, admin flag, and sign-in name", async () => {
    signInAs("staff", { name: "Sam Rivera" });
    svc.get.mockResolvedValueOnce(team);

    const res = await app.inject({ method: "GET", url: TEAM_URL, headers: BEARER });

    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual(team);
    expect(svc.get).toHaveBeenCalledWith(VENUE, "auth0|staff", false, "Sam Rivera");
  });

  it("ignores spoofed displayName query params or headers and reads only from the verified JWT", async () => {
    signInAs("staff");
    svc.get.mockResolvedValueOnce(team);

    const res = await app.inject({
      method: "GET",
      url: `${TEAM_URL}?displayName=Spoofed+Name`,
      headers: { ...BEARER, "x-display-name": "Spoofed Header" },
    });

    expect(res.statusCode).toBe(200);
    expect(svc.get).toHaveBeenCalledWith(VENUE, "auth0|staff", false, null);
  });

  it("never passes a display name on a PAT-authenticated request", async () => {
    signInAs("staff", { mbePat: true, name: "Should Be Ignored" });
    svc.get.mockResolvedValueOnce(team);

    const res = await app.inject({ method: "GET", url: TEAM_URL, headers: BEARER });

    expect(res.statusCode).toBe(200);
    expect(svc.get).toHaveBeenCalledWith(VENUE, "auth0|staff", false, null);
  });

  it("forbids a non-member of another venue from reading the team (tenancy)", async () => {
    signInAs("manager", { name: "Other Venue Manager" });
    activeMembership = async () => false;

    const res = await app.inject({ method: "GET", url: TEAM_URL, headers: BEARER });

    expect(res.statusCode).toBe(403);
    expect(svc.get).not.toHaveBeenCalled();
  });

  it("answers 404 when the venue is gone", async () => {
    signInAs("manager");
    svc.get.mockResolvedValueOnce(null);

    const res = await app.inject({ method: "GET", url: TEAM_URL, headers: BEARER });

    expect(res.statusCode).toBe(404);
  });

  it("lets a Manager change a member's role", async () => {
    signInAs("manager");
    svc.setRole.mockResolvedValueOnce({ userSub: "auth0|host", role: "manager" });

    const res = await app.inject({
      method: "PATCH",
      url: MEMBER_URL,
      headers: BEARER,
      payload: { role: "manager" },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({ userSub: "auth0|host", role: "manager" });
    expect(svc.setRole).toHaveBeenCalledWith(VENUE, "auth0|host", "manager", {
      isAdmin: false,
      role: "manager",
    });
  });

  it("refuses a manager changing an owner's role with 403", async () => {
    signInAs("manager");
    svc.setRole.mockRejectedValueOnce(new OwnerProtectedError());

    const res = await app.inject({
      method: "PATCH",
      url: OWNER_URL,
      headers: BEARER,
      payload: { role: "host" },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json().detail).toBe("Only an owner can change an owner's role");
  });

  it("passes an owner caller's role through so an owner can change an owner", async () => {
    signInAs("owner");
    svc.setRole.mockResolvedValueOnce({ userSub: "auth0|other-owner", role: "host" });

    const res = await app.inject({
      method: "PATCH",
      url: OWNER_URL,
      headers: BEARER,
      payload: { role: "host" },
    });

    expect(res.statusCode).toBe(200);
    expect(svc.setRole).toHaveBeenCalledWith(VENUE, "auth0|other-owner", "host", {
      isAdmin: false,
      role: "owner",
    });
  });

  it("passes a platform admin through as an admin caller", async () => {
    signInAs("manager");
    svc.setRole.mockResolvedValueOnce({ userSub: "auth0|other-owner", role: "host" });

    const res = await app.inject({
      method: "PATCH",
      url: OWNER_URL,
      headers: { "x-auth-bypass": "true" },
      payload: { role: "host" },
    });

    expect(res.statusCode).toBe(200);
    expect(svc.setRole).toHaveBeenCalledWith(VENUE, "auth0|other-owner", "host", {
      isAdmin: true,
      role: null,
    });
  });

  it("refuses a Host changing a role with 403", async () => {
    signInAs("staff");

    const res = await app.inject({
      method: "PATCH",
      url: MEMBER_URL,
      headers: BEARER,
      payload: { role: "manager" },
    });

    expect(res.statusCode).toBe(403);
    expect(svc.setRole).not.toHaveBeenCalled();
  });

  it("rejects a role outside Manager and Host", async () => {
    signInAs("owner");

    const res = await app.inject({
      method: "PATCH",
      url: MEMBER_URL,
      headers: BEARER,
      payload: { role: "owner" },
    });

    expect(res.statusCode).toBe(400);
  });

  it("answers 404 for a user who is not a member", async () => {
    signInAs("manager");
    svc.setRole.mockResolvedValueOnce(null);

    const res = await app.inject({
      method: "PATCH",
      url: MEMBER_URL,
      headers: BEARER,
      payload: { role: "host" },
    });

    expect(res.statusCode).toBe(404);
  });

  it("answers 409 when the change would leave no Manager", async () => {
    signInAs("manager");
    svc.setRole.mockRejectedValueOnce(new LastManagerError());

    const res = await app.inject({
      method: "PATCH",
      url: MEMBER_URL,
      headers: BEARER,
      payload: { role: "host" },
    });

    expect(res.statusCode).toBe(409);
    expect(res.json().detail).toBe("A venue needs at least one Manager");
  });

  it("lets a Manager set the Host emergency-close grant", async () => {
    signInAs("owner");
    svc.setHostEmergencyClose.mockResolvedValueOnce(true);

    const res = await app.inject({
      method: "PATCH",
      url: TEAM_URL,
      headers: BEARER,
      payload: { hostEmergencyClose: true },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({ hostEmergencyClose: true });
    expect(svc.setHostEmergencyClose).toHaveBeenCalledWith(VENUE, true);
  });

  it("refuses a Host setting the grant with 403", async () => {
    signInAs("staff");

    const res = await app.inject({
      method: "PATCH",
      url: TEAM_URL,
      headers: BEARER,
      payload: { hostEmergencyClose: true },
    });

    expect(res.statusCode).toBe(403);
    expect(svc.setHostEmergencyClose).not.toHaveBeenCalled();
  });

  // Wire-contract pins for the GET's move onto a typed endpoint definition
  // (#9657): exact bodies, so a serializer or status change cannot pass unnoticed.
  describe("GET wire contract", () => {
    it("answers the exact team body and drops keys outside the team allowlist", async () => {
      signInAs("staff");
      svc.get.mockResolvedValueOnce({
        ...team,
        venueId: VENUE,
        members: team.members.map((member) => ({ ...member, email: "x@example.com" })),
      });

      const res = await app.inject({ method: "GET", url: TEAM_URL, headers: BEARER });

      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toBe("application/json; charset=utf-8");
      expect(res.body).toBe(JSON.stringify({ data: team }));
    });

    it("answers the 401 problem body", async () => {
      const res = await app.inject({ method: "GET", url: TEAM_URL });

      expect(res.statusCode).toBe(401);
      expect(res.json()).toMatchInlineSnapshot(`
        {
          "detail": "Missing or invalid authorization header",
          "status": 401,
          "title": "Unauthorized",
          "type": "about:blank",
        }
      `);
      expect(svc.get).not.toHaveBeenCalled();
    });

    it("answers the 403 problem body to a non-member", async () => {
      signInAs("staff");
      activeMembership = async () => false;

      const res = await app.inject({ method: "GET", url: TEAM_URL, headers: BEARER });

      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchInlineSnapshot(`
        {
          "detail": "You do not have access to this venue",
          "status": 403,
          "title": "Forbidden",
          "type": "about:blank",
        }
      `);
      expect(svc.get).not.toHaveBeenCalled();
    });

    it("answers the 404 problem body when the venue is gone", async () => {
      signInAs("manager");
      svc.get.mockResolvedValueOnce(null);

      const res = await app.inject({ method: "GET", url: TEAM_URL, headers: BEARER });

      expect(res.statusCode).toBe(404);
      expect(res.json()).toMatchInlineSnapshot(`
        {
          "detail": "Venue not found",
          "status": 404,
          "title": "Not Found",
          "type": "about:blank",
        }
      `);
    });
  });

  // Wire-contract pins for the two writes' move onto typed endpoint
  // definitions (#9657): exact bodies and problem bodies, pinned on the
  // hand-written routes first.
  describe("PATCH wire contract", () => {
    it("answers the exact member-role body", async () => {
      signInAs("manager");
      svc.setRole.mockResolvedValueOnce({ userSub: "auth0|host", role: "manager" });

      const res = await app.inject({
        method: "PATCH",
        url: MEMBER_URL,
        headers: BEARER,
        payload: { role: "manager" },
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toBe("application/json; charset=utf-8");
      expect(res.body).toBe(JSON.stringify({ data: { userSub: "auth0|host", role: "manager" } }));
    });

    it("answers the exact emergency-close body", async () => {
      signInAs("owner");
      svc.setHostEmergencyClose.mockResolvedValueOnce(true);

      const res = await app.inject({
        method: "PATCH",
        url: TEAM_URL,
        headers: BEARER,
        payload: { hostEmergencyClose: false },
      });

      expect(res.statusCode).toBe(200);
      expect(res.body).toBe(JSON.stringify({ data: { hostEmergencyClose: false } }));
    });

    it("answers the 404 problem body when the venue is gone", async () => {
      signInAs("owner");
      svc.setHostEmergencyClose.mockResolvedValueOnce(false);

      const res = await app.inject({
        method: "PATCH",
        url: TEAM_URL,
        headers: BEARER,
        payload: { hostEmergencyClose: true },
      });

      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({
        type: "about:blank",
        title: "Not Found",
        status: 404,
        detail: "Venue not found",
      });
    });

    it("answers the 404 problem body for a non-member", async () => {
      signInAs("manager");
      svc.setRole.mockResolvedValueOnce(null);

      const res = await app.inject({
        method: "PATCH",
        url: MEMBER_URL,
        headers: BEARER,
        payload: { role: "host" },
      });

      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({
        type: "about:blank",
        title: "Not Found",
        status: 404,
        detail: "This person is not a member of this venue",
      });
    });

    it("answers the 403 and 409 problem bodies", async () => {
      signInAs("manager");
      svc.setRole.mockRejectedValueOnce(new OwnerProtectedError());
      const forbidden = await app.inject({
        method: "PATCH",
        url: OWNER_URL,
        headers: BEARER,
        payload: { role: "host" },
      });
      svc.setRole.mockRejectedValueOnce(new LastManagerError());
      const conflict = await app.inject({
        method: "PATCH",
        url: MEMBER_URL,
        headers: BEARER,
        payload: { role: "host" },
      });

      expect(forbidden.statusCode).toBe(403);
      expect(forbidden.json()).toEqual({
        type: "about:blank",
        title: "Forbidden",
        status: 403,
        detail: "Only an owner can change an owner's role",
      });
      expect(conflict.statusCode).toBe(409);
      expect(conflict.json()).toEqual({
        type: "about:blank",
        title: "Conflict",
        status: 409,
        detail: "A venue needs at least one Manager",
        code: "team-last-manager",
      });
    });

    it("answers 401 without a token and 400 for a body outside the schema", async () => {
      const anon = await app.inject({
        method: "PATCH",
        url: TEAM_URL,
        payload: { hostEmergencyClose: true },
      });
      signInAs("owner");
      const bad = await app.inject({
        method: "PATCH",
        url: TEAM_URL,
        headers: BEARER,
        payload: { hostEmergencyClose: "yes" },
      });

      expect(anon.statusCode).toBe(401);
      expect(bad.statusCode).toBe(400);
      expect(svc.setHostEmergencyClose).not.toHaveBeenCalled();
    });
  });
});
