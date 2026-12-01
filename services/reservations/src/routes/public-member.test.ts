import { describe, expect, it, vi, beforeEach } from "vitest";
import type { FastifyRequest } from "fastify";

const { verifyMemberToken } = vi.hoisted(() => ({ verifyMemberToken: vi.fn() }));
vi.mock("../services/member-token.js", () => ({ verifyMemberToken }));

import { verifiedMember } from "./public-member.js";

const request = (headers: Record<string, unknown>): FastifyRequest =>
  ({ headers }) as unknown as FastifyRequest;

describe("verifiedMember", () => {
  beforeEach(() => {
    verifyMemberToken.mockReset();
  });

  it.each([
    ["missing", {}],
    ["empty string", { "x-member-token": "" }],
    ["sent twice (array)", { "x-member-token": ["a", "b"] }],
  ])("returns null when the header is %s", async (_label, headers) => {
    expect(await verifiedMember(request(headers), "venue-1")).toBeNull();
    expect(verifyMemberToken).not.toHaveBeenCalled();
  });

  it("returns the email for a token valid at this venue", async () => {
    verifyMemberToken.mockResolvedValue({
      valid: true,
      venueId: "venue-1",
      email: "ana@example.com",
    });
    const result = await verifiedMember(request({ "x-member-token": "tok" }), "venue-1");
    expect(result).toEqual({ email: "ana@example.com" });
    expect(verifyMemberToken).toHaveBeenCalledWith("tok");
  });

  it("returns null for a token that verifies, but at a different venue (#9625: never leak another venue's membership)", async () => {
    verifyMemberToken.mockResolvedValue({
      valid: true,
      venueId: "venue-1",
      email: "ana@example.com",
    });
    expect(await verifiedMember(request({ "x-member-token": "tok" }), "venue-2")).toBeNull();
  });

  it("returns null for an invalid, expired or revoked token", async () => {
    verifyMemberToken.mockResolvedValue({ valid: false, expired: false });
    expect(await verifiedMember(request({ "x-member-token": "tok" }), "venue-1")).toBeNull();
  });
});
