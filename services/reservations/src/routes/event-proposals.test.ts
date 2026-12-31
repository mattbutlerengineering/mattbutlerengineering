import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import type { VenueMembershipLookup, VenueRole, VenueRoleLookup } from "@mbe/auth/fastify";
import { buildApp } from "../app.js";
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
const URL_BASE = "/api/v1/event-requests/evr-1/proposals";

const svc = { save: vi.fn(), send: vi.fn(), listByRequest: vi.fn(), reissueLink: vi.fn() };

const sendClosureEmail = vi.fn();
const email = { enabled: true };
const notificationPort = {
  sendClosureEmail,
  get emailEnabled() {
    return email.enabled;
  },
};

const isMember: VenueMembershipLookup = async () => true;
const noRole: VenueRoleLookup = async () => {
  throw new Error("signInAs(role) was not called for this test");
};
let roleLookup: VenueRoleLookup = noRole;

function signInAs(role: VenueRole): void {
  vi.mocked(jwtVerify).mockResolvedValue({
    payload: {
      sub: `auth0|${role}`,
      iss: "https://test.auth0.com/",
      aud: "https://api.example.com",
      permissions: [],
    },
    protectedHeader: { alg: "RS256" },
  } as never);
  roleLookup = async () => role;
}

const BEARER = { authorization: "Bearer token" };

describe("Owner event proposal routes", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;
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
      venueMembershipLookup: isMember,
      venueRoleLookup: delegatingLookup(() => roleLookup),
      services: { eventProposalService: svc as never },
      notificationPort: notificationPort as never,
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
    email.enabled = true;
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  const proposal = {
    id: "evp-1",
    requestId: "evr-1",
    tableIds: ["t1", "t2"],
    seatCount: 16,
    pricePerHeadCents: 9000,
    minimumSpendCents: null,
    depositCents: 50000,
    status: "DRAFT",
    createdAt: "2026-12-12T10:00:00.000Z",
  };
  const goodBody = { tableIds: ["t1", "t2"], pricePerHeadCents: 9000, depositCents: 50000 };
  const post = (url: string, payload?: unknown) =>
    app.inject({ method: "POST", url, headers: BEARER, payload: payload as never });

  it("creates or revises a proposal for the venue", async () => {
    signInAs("owner");
    svc.save.mockResolvedValueOnce({ ok: true, proposal });
    const res = await post(`${URL_BASE}?venueId=${VENUE}`, goodBody);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ data: proposal });
    expect(svc.save).toHaveBeenCalledWith(VENUE, "evr-1", goodBody);
  });

  it("is 403 for staff", async () => {
    signInAs("staff");
    const res = await post(`${URL_BASE}?venueId=${VENUE}`, goodBody);
    expect(res.statusCode).toBe(403);
    expect(svc.save).not.toHaveBeenCalled();
  });

  it("is 400 for a malformed body", async () => {
    signInAs("owner");
    const res = await post(`${URL_BASE}?venueId=${VENUE}`, { tableIds: [], depositCents: 0 });
    expect(res.statusCode).toBe(400);
    expect(svc.save).not.toHaveBeenCalled();
  });

  it.each([
    ["request_not_found", 404],
    ["invalid_tables", 422],
    ["deposit_exceeds_total", 422],
    ["deposit_currency_unsupported", 422],
    ["already_accepted", 409],
  ])("maps %s to %i", async (reason, code) => {
    signInAs("owner");
    svc.save.mockResolvedValueOnce({ ok: false, reason });
    const res = await post(`${URL_BASE}?venueId=${VENUE}`, goodBody);
    expect(res.statusCode).toBe(code);
  });

  const notice = {
    guestEmail: "ada@example.com",
    guestName: "Ada <b>",
    venueName: "Demo Bistro",
    requestedDate: "2027-03-14",
    partySize: 24,
  };
  const sent = {
    ok: true,
    proposal: { ...proposal, status: "SENT" },
    link: "https://x/p/tok",
    notice,
  };
  const send = () => post(`${URL_BASE}/evp-1/send?venueId=${VENUE}`);

  it("sends a proposal, emails the guest the link and returns it", async () => {
    signInAs("owner");
    svc.send.mockResolvedValueOnce(sent);
    const res = await send();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      data: { proposal: sent.proposal, link: sent.link, emailSent: true },
    });
    expect(svc.send).toHaveBeenCalledWith(VENUE, "evr-1", "evp-1");
    expect(sendClosureEmail).toHaveBeenCalledOnce();
    const mail = sendClosureEmail.mock.calls[0]?.[0];
    expect(mail.to).toBe("ada@example.com");
    expect(mail.subject).toBe("Your event proposal from Demo Bistro");
    expect(mail.html).toContain('href="https://x/p/tok"');
    expect(mail.html).toContain("Ada &lt;b&gt;");
  });

  it("reports a failed email and still returns the link", async () => {
    signInAs("owner");
    svc.send.mockResolvedValueOnce(sent);
    sendClosureEmail.mockRejectedValueOnce(new Error("provider down"));
    const res = await send();
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ link: sent.link, emailSent: false });
  });

  it("reports the email as not sent when email is not configured", async () => {
    signInAs("owner");
    email.enabled = false;
    svc.send.mockResolvedValueOnce(sent);
    const res = await send();
    expect(res.json().data).toMatchObject({ emailSent: false });
    expect(sendClosureEmail).not.toHaveBeenCalled();
  });

  it("emails nothing for a replayed send", async () => {
    signInAs("owner");
    svc.send.mockResolvedValueOnce({ ok: false, reason: "already_sent" });
    expect((await send()).statusCode).toBe(409);
    expect(sendClosureEmail).not.toHaveBeenCalled();
  });

  it.each([
    ["proposal_not_found", 404],
    ["already_accepted", 409],
    ["already_sent", 409],
    ["request_closed", 409],
    ["invalid_tables", 422],
  ])("send maps %s to %i", async (reason, code) => {
    signInAs("owner");
    svc.send.mockResolvedValueOnce({ ok: false, reason });
    const res = await post(`${URL_BASE}/evp-1/send?venueId=${VENUE}`);
    expect(res.statusCode).toBe(code);
  });

  it("lists proposals for a request", async () => {
    signInAs("owner");
    svc.listByRequest.mockResolvedValueOnce([proposal]);
    const res = await app.inject({
      method: "GET",
      url: `${URL_BASE}?venueId=${VENUE}`,
      headers: BEARER,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ data: [proposal] });
  });

  it("reissues a shareable link for a SENT proposal", async () => {
    signInAs("owner");
    const sent = { ok: true, proposal: { ...proposal, status: "SENT" }, link: "https://x/p/fresh" };
    svc.reissueLink.mockResolvedValueOnce(sent);
    const res = await post(`${URL_BASE}/evp-1/reissue-link?venueId=${VENUE}`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ data: { proposal: sent.proposal, link: sent.link } });
  });

  it("maps acceptance_in_progress on reissue-link to 409", async () => {
    signInAs("owner");
    svc.reissueLink.mockResolvedValueOnce({ ok: false, reason: "acceptance_in_progress" });
    const res = await post(`${URL_BASE}/evp-1/reissue-link?venueId=${VENUE}`);
    expect(res.statusCode).toBe(409);
  });
});
