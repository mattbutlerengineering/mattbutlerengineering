import { describe, it, expect, vi, beforeEach } from "vitest";
import type { FastifyReply, FastifyRequest } from "fastify";

const { mockResolveVenueId } = vi.hoisted(() => ({
  mockResolveVenueId: vi.fn(),
}));

vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: mockResolveVenueId,
}));

import {
  DepositAlreadyCapturedError,
  DepositConcurrentUpdateError,
  DepositTransitionError,
  DepositWrittenOffUncollectableError,
  type DepositService,
} from "../services/deposit.js";
import { getCurrentVenueId } from "../services/venue-context-store.js";
import { depositTransitionHandler } from "./deposit-transition-handler.js";

/** The injected DepositService fake the handler loads the deposit through. */
const depositService = { getById: vi.fn() };
const deposits = depositService as unknown as DepositService;

/** A full deposit row, as the transition returns it before the wire mapping. */
const APPLIED_DEPOSIT = {
  id: "dep-1",
  reservationId: "res-1",
  amountCents: 5000,
  currency: "usd",
  status: "applied",
  stripePaymentIntentId: null,
  stripeCustomerId: null,
  heldAt: null,
  appliedAt: new Date("2026-01-26T10:00:00.000Z"),
  refundedAt: null,
  forfeitedAt: null,
  forfeitOrigin: null,
  upgradeFeeCents: null,
  upgradeFeeChargedCents: null,
  upgradeFeeCheckedAt: null,
  refundOwedCents: null,
  refundSettledCents: null,
  refundRetriedAt: null,
  uncollectableAt: null,
  feeAmountCents: null,
  refundAmountCents: null,
  postCaptureRefundCents: null,
  createdAt: new Date("2026-01-25T00:00:00.000Z"),
  updatedAt: new Date("2026-01-25T00:00:00.000Z"),
};

type DepositTransitionRequest = FastifyRequest<{ Params: { id: string } }>;

/**
 * What the capture/refund/forfeit routes deliver to the handler: their
 * `[requireAuth, requireAdmin]` preHandler has admitted a platform admin, so
 * `venueScoped`'s membership step passes without a lookup.
 */
function makeRequest(id: string): DepositTransitionRequest {
  return {
    params: { id },
    method: "POST",
    routeOptions: { url: "/api/v1/deposits/:id/capture" },
    user: { id: "admin-1", raw: { sub: "auth0|admin", permissions: ["admin"] } },
    server: { venueMembershipLookup: vi.fn() },
  } as unknown as DepositTransitionRequest;
}

/** The route handler, invoked the way Fastify does (bound to the instance). */
const handlerFor = (transition: (id: string) => Promise<never>) =>
  depositTransitionHandler(deposits, transition).bind({} as never) as (
    request: DepositTransitionRequest,
    reply: FastifyReply
  ) => Promise<unknown>;

function makeReply() {
  const reply = {
    code: vi.fn().mockReturnThis(),
    send: vi.fn().mockReturnThis(),
  };
  return reply as unknown as FastifyReply & {
    code: ReturnType<typeof vi.fn>;
    send: ReturnType<typeof vi.fn>;
  };
}

describe("depositTransitionHandler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // ADR-026 §3.3 item 6 / #5369 PR 7: the handler resolves the deposit's
    // venue through `app_resolve_venue_id("deposit", id)` before loading it.
    // Default to a resolvable venue.
    mockResolveVenueId.mockResolvedValue("venue-1");
  });

  it.each([
    ["deposit-changed", 409, new DepositConcurrentUpdateError("dep-1", "refund")],
    ["deposit-already-done", 409, new DepositTransitionError("applied", "applied", [])],
    ["deposit-not-possible", 422, new DepositTransitionError("refunded", "applied", [])],
    ["deposit-not-possible", 422, new DepositWrittenOffUncollectableError("dep-1")],
    [
      "deposit-already-charged",
      409,
      new DepositAlreadyCapturedError("dep-1", "pi_1", "succeeded", new Error("x")),
    ],
  ])("says why it refused with the code %s (#15144)", async (code, status, error) => {
    vi.mocked(depositService.getById).mockResolvedValueOnce(APPLIED_DEPOSIT as never);
    const reply = makeReply();

    await handlerFor(vi.fn().mockRejectedValueOnce(error))(makeRequest("dep-1"), reply);

    expect(reply.code).toHaveBeenCalledWith(status);
    expect(reply.send).toHaveBeenCalledWith(expect.objectContaining({ status, code }));
  });

  describe("money kept from a party that sat down (#15086)", () => {
    const keep = vi.fn();
    const send = async (query: { despiteSeating?: "true" }, came = true) => {
      vi.mocked(depositService.getById).mockResolvedValueOnce(APPLIED_DEPOSIT as never);
      keep.mockResolvedValueOnce(APPLIED_DEPOSIT);
      const partyCame = vi.fn().mockResolvedValue(came);
      const reply = makeReply();
      const handler = depositTransitionHandler(deposits, keep, partyCame).bind({} as never) as (
        request: DepositTransitionRequest,
        reply: FastifyReply
      ) => Promise<unknown>;
      await handler(Object.assign(makeRequest("dep-1"), { query }), reply);
      return { reply, partyCame };
    };

    it("asks staff to confirm first", async () => {
      const { reply, partyCame } = await send({});
      expect(partyCame).toHaveBeenCalledWith("res-1");
      expect(reply.code).toHaveBeenCalledWith(409);
      expect(reply.send).toHaveBeenCalledWith(
        expect.objectContaining({ code: "party-was-seated" })
      );
      expect(keep).not.toHaveBeenCalled();
    });

    it("goes ahead once they do, or when the party never sat down", async () => {
      await send({ despiteSeating: "true" });
      expect(keep).toHaveBeenCalledTimes(1);
      await send({}, false);
      expect(keep).toHaveBeenCalledTimes(2);
    });
  });

  it("returns 404 without calling the transition when the venue cannot be resolved", async () => {
    const transition = vi.fn();
    mockResolveVenueId.mockResolvedValueOnce(null);
    const reply = makeReply();

    await handlerFor(transition)(makeRequest("dep-missing"), reply);

    expect(mockResolveVenueId).toHaveBeenCalledWith("deposit", "dep-missing");
    expect(reply.code).toHaveBeenCalledWith(404);
    expect(reply.send).toHaveBeenCalledWith(
      expect.objectContaining({ status: 404, title: "Not Found", detail: "Deposit not found" })
    );
    // Unresolvable venue short-circuits before the deposit is ever loaded.
    expect(depositService.getById).not.toHaveBeenCalled();
    expect(transition).not.toHaveBeenCalled();
  });

  it("returns 404 without calling the transition when the deposit does not exist", async () => {
    vi.mocked(depositService.getById).mockResolvedValueOnce(null as never);
    const transition = vi.fn();
    const reply = makeReply();

    await handlerFor(transition)(makeRequest("dep-missing"), reply);

    expect(reply.code).toHaveBeenCalledWith(404);
    expect(reply.send).toHaveBeenCalledWith(
      expect.objectContaining({ status: 404, title: "Not Found", detail: "Deposit not found" })
    );
    expect(transition).not.toHaveBeenCalled();
  });

  it("returns 404 without calling the transition when the deposit belongs to an unconfirmed hold (#13332)", async () => {
    vi.mocked(depositService.getById).mockResolvedValueOnce({
      id: "dep-hold",
      reservationId: null,
      holdId: "hold-1",
    } as never);
    const transition = vi.fn();
    const reply = makeReply();

    await handlerFor(transition)(makeRequest("dep-hold"), reply);

    expect(reply.code).toHaveBeenCalledWith(404);
    expect(reply.send).toHaveBeenCalledWith(
      expect.objectContaining({ status: 404, title: "Not Found", detail: "Deposit not found" })
    );
    expect(transition).not.toHaveBeenCalled();
  });

  it("runs the load and the transition inside the resolved venue context", async () => {
    vi.mocked(depositService.getById).mockResolvedValueOnce({
      id: "dep-1",
      reservationId: "res-1",
    } as never);
    let observed: string | null | undefined;
    const transition = vi.fn().mockImplementation(async () => {
      observed = getCurrentVenueId();
      return APPLIED_DEPOSIT as never;
    });

    await handlerFor(transition)(makeRequest("dep-1"), makeReply());

    expect(observed).toBe("venue-1");
  });

  it("returns 422 when the transition throws DepositTransitionError", async () => {
    vi.mocked(depositService.getById).mockResolvedValueOnce({
      id: "dep-1",
      reservationId: "res-1",
    } as never);
    const transitionError = new DepositTransitionError("held", "applied", ["refunded"], "Deposit");
    const transition = vi.fn().mockRejectedValueOnce(transitionError);
    const reply = makeReply();

    await handlerFor(transition)(makeRequest("dep-1"), reply);

    expect(reply.code).toHaveBeenCalledWith(422);
    expect(reply.send).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 422,
        title: "Unprocessable Entity",
        detail: transitionError.message,
      })
    );
  });

  it("returns 409 when refunding an already refunded deposit (#11899)", async () => {
    vi.mocked(depositService.getById).mockResolvedValueOnce({
      id: "dep-1",
      reservationId: "res-1",
    } as never);
    const transitionError = new DepositTransitionError("refunded", "refunded", [], "Deposit");
    const transition = vi.fn().mockRejectedValueOnce(transitionError);
    const reply = makeReply();

    await handlerFor(transition)(makeRequest("dep-1"), reply);

    expect(reply.code).toHaveBeenCalledWith(409);
    expect(reply.send).toHaveBeenCalledWith(
      expect.objectContaining({ status: 409, title: "Conflict", detail: transitionError.message })
    );
  });

  it("returns 409 when capturing an already applied deposit (same class as #11899)", async () => {
    vi.mocked(depositService.getById).mockResolvedValueOnce({
      id: "dep-1",
      reservationId: "res-1",
    } as never);
    const transitionError = new DepositTransitionError("applied", "applied", [], "Deposit");
    const transition = vi.fn().mockRejectedValueOnce(transitionError);
    const reply = makeReply();

    await handlerFor(transition)(makeRequest("dep-1"), reply);

    expect(reply.code).toHaveBeenCalledWith(409);
    expect(reply.send).toHaveBeenCalledWith(
      expect.objectContaining({ status: 409, title: "Conflict", detail: transitionError.message })
    );
  });

  it("returns 409 when forfeiting an already forfeited deposit (same class as #11899)", async () => {
    vi.mocked(depositService.getById).mockResolvedValueOnce({
      id: "dep-1",
      reservationId: "res-1",
    } as never);
    const transitionError = new DepositTransitionError("forfeited", "forfeited", [], "Deposit");
    const transition = vi.fn().mockRejectedValueOnce(transitionError);
    const reply = makeReply();

    await handlerFor(transition)(makeRequest("dep-1"), reply);

    expect(reply.code).toHaveBeenCalledWith(409);
    expect(reply.send).toHaveBeenCalledWith(
      expect.objectContaining({ status: 409, title: "Conflict", detail: transitionError.message })
    );
  });

  it("returns 409 when the transition throws DepositConcurrentUpdateError", async () => {
    vi.mocked(depositService.getById).mockResolvedValueOnce({
      id: "dep-1",
      reservationId: "res-1",
    } as never);
    const raceError = new DepositConcurrentUpdateError("dep-1", "capture");
    const transition = vi.fn().mockRejectedValueOnce(raceError);
    const reply = makeReply();

    await handlerFor(transition)(makeRequest("dep-1"), reply);

    expect(reply.code).toHaveBeenCalledWith(409);
    expect(reply.send).toHaveBeenCalledWith(
      expect.objectContaining({ status: 409, title: "Conflict", detail: raceError.message })
    );
  });

  it("returns 409 when the transition throws DepositAlreadyCapturedError (#13332)", async () => {
    vi.mocked(depositService.getById).mockResolvedValueOnce({
      id: "dep-1",
      reservationId: "res-1",
    } as never);
    const capturedError = new DepositAlreadyCapturedError(
      "dep-1",
      "pi_1",
      "succeeded",
      new Error("already captured")
    );
    const transition = vi.fn().mockRejectedValueOnce(capturedError);
    const reply = makeReply();

    await handlerFor(transition)(makeRequest("dep-1"), reply);

    expect(reply.code).toHaveBeenCalledWith(409);
    expect(reply.send).toHaveBeenCalledWith(
      expect.objectContaining({ status: 409, title: "Conflict", detail: capturedError.message })
    );
  });

  it("rethrows errors that are not DepositTransitionError", async () => {
    vi.mocked(depositService.getById).mockResolvedValueOnce({
      id: "dep-1",
      reservationId: "res-1",
    } as never);
    const transition = vi.fn().mockRejectedValueOnce(new Error("boom"));
    const reply = makeReply();

    await expect(handlerFor(transition)(makeRequest("dep-1"), reply)).rejects.toThrow("boom");
  });

  it("returns the transitioned deposit on success", async () => {
    vi.mocked(depositService.getById).mockResolvedValueOnce({
      id: "dep-1",
      reservationId: "res-1",
    } as never);
    const transition = vi.fn().mockResolvedValueOnce(APPLIED_DEPOSIT as never);
    const reply = makeReply();

    const result = await handlerFor(transition)(makeRequest("dep-1"), reply);

    expect(transition).toHaveBeenCalledWith(
      "dep-1",
      { type: "staff", id: "admin-1" },
      expect.anything()
    );
    expect(result).toEqual({
      data: {
        id: "dep-1",
        reservationId: "res-1",
        amountCents: 5000,
        currency: "usd",
        status: "applied",
        stripePaymentIntentId: null,
        stripeCustomerId: null,
        heldAt: null,
        appliedAt: "2026-01-26T10:00:00.000Z",
        refundedAt: null,
        forfeitedAt: null,
        uncollectableAt: null,
        postCaptureRefundCents: null,
        refundOwedCents: null,
        refundSettledCents: null,
        createdAt: "2026-01-25T00:00:00.000Z",
        updatedAt: "2026-01-25T00:00:00.000Z",
      },
    });
  });
});
