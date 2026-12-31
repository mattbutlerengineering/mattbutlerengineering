import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  CreateHoldBodySchema,
  GUEST_AGENT_TOKEN_SERVICE_HEADER,
  GuestAgentConfirmHoldBodySchema,
  GuestAgentCreateHoldBodySchema,
  GuestAgentCreateSlotAlertBodySchema,
  GuestAgentModifyOrCancelBodySchema,
  GuestAgentPreviewReservationBodySchema,
  GuestAgentRecordAuditBodySchema,
  GuestAgentReservationListQuerySchema,
  createProblemDetails,
  guestAgentInternalEndpoints,
  type EndpointRouteGeneric,
  type GuestAgentMandate,
  type GuestAgentReservationProjection,
  type GuestAgentToken,
  type Reservation,
  type ReservationHold,
} from "@mbe/types";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { validateDateString } from "@mbe/database";
import type { CancellationFeeResult } from "@mbe/cancellation-policy";
import type { Deposit } from "../generated/prisma/index.js";
import { evaluateCancellationFee, feeAfterRefunds } from "../services/cancellation-policy.js";
import { partyCame } from "../services/party-came.js";
import {
  DuplicateGuestAgentConfirmNonceError,
  hashGuestAgentToken,
  isGuestAgentToken,
  validateMandate,
} from "../services/guest-agent-token.js";
import {
  MAX_ACTIVE_HOLDS,
  decrementHoldCount,
  getActiveHoldCount,
  incrementHoldCount,
} from "../middleware/public-rate-limit.js";
import { missingRequiredContact } from "../services/booking-contact.js";
import { initiateGuestAgentDeposit } from "../services/guest-agent-deposit.js";
import { createHoldDepositVoider } from "../services/hold-deposit.js";
import { rebookRequiresDeposit } from "../services/manage-rebook-deps.js";
import { guestActor } from "../services/reservation-events.js";
import { resolveVenueId } from "../services/resolve-venue.js";
import { runWithVenueContext } from "../services/venue-context-store.js";
import type { VenuePolicy } from "../services/venue.js";
import { generateGuestCheckoutToken } from "../services/guest-checkout-token.js";
import { generateManageToken } from "../services/manage-token.js";
import { RESERVATION_OVER_DETAIL, isReservationOver } from "./load-reservation-for-manage.js";
import { VENUE_SCOPE } from "./venue-scope.js";

export interface InternalAuthHelpers {
  readonly secretsMatch: (presented: string, expected: string) => boolean;
  readonly extractBearer: (authorization: string | string[] | undefined) => string | null;
  readonly sendProblem: (
    reply: FastifyReply,
    status: number,
    title: string,
    detail: string,
    type?: string,
    code?: string
  ) => FastifyReply;
}

interface InternalGuestAgentContext {
  readonly venueId: string;
  readonly guestId: string;
  readonly token: GuestAgentToken;
  readonly mandate: GuestAgentMandate;
}

/**
 * Hosted PaymentElement checkout for a guest-agent hold (#13694). The hold's session id and the
 * signed guest token (#13902) ride in the URL fragment, so they reach the guest's browser but
 * never a server log. Null (fail closed) when no checkout origin is configured or the venue is
 * unknown.
 */
function guestCheckoutUrl(
  slug: string | undefined,
  holdId: string,
  sessionId: string,
  guestToken: string
): string | null {
  const base = process.env.GUEST_AGENT_CHECKOUT_BASE_URL?.trim().replace(/\/+$/, "");
  if (!base || !slug) return null;
  const fragment = new URLSearchParams({ session: sessionId, guest: guestToken });
  return `${base}/book/${encodeURIComponent(slug)}/checkout?holdId=${encodeURIComponent(holdId)}#${fragment}`;
}

const TERMINAL_STATUSES = new Set(["CANCELLED", "COMPLETED", "NO_SHOW"]);

/** Why the guest's booking can no longer be changed or cancelled, or null while it can. */
function closedDetail(reservation: Reservation): string | null {
  if (TERMINAL_STATUSES.has(reservation.status)) {
    return `Reservation cannot be changed from status ${reservation.status}.`;
  }
  return isReservationOver(reservation) ? RESERVATION_OVER_DETAIL : null;
}
const DEFAULT_CURRENCY_CODE = "USD";

const projectReservation = (
  row: Reservation,
  depositStatus?: string | null
): GuestAgentReservationProjection => ({
  id: row.id,
  venueId: row.venueId ?? "",
  guestId: row.guestId ?? "",
  date: row.date,
  startTime: row.startTime,
  endTime: row.endTime,
  partySize: row.partySize,
  status: row.status,
  occasion: row.occasion ?? null,
  seatingPreference: row.seatingPreference ?? null,
  notes: row.notes ?? null,
  tableName: row.table?.name ?? null,
  ...(depositStatus !== undefined ? { depositStatus } : {}),
});

function computeBaseDepositCents(
  policy: VenuePolicy | null,
  partySize: number,
  depositNeeded: boolean
): number {
  if (!depositNeeded || !policy || policy.depositAmountCents == null) return 0;
  return policy.depositType === "per_person"
    ? policy.depositAmountCents * partySize
    : policy.depositAmountCents;
}

/** The fee and refund a guest's cancel would really make now, as `resolveDeposit` decides them. */
function quoteCancellation(
  deposit: Deposit | null,
  policy: VenuePolicy | null,
  came: boolean,
  startTime: Date
): CancellationFeeResult {
  // A late fee whose refund never went out: cancelling again sends the saved amount. A visit that
  // paid its upgrade fee has the same status, and nothing left to send.
  if (
    deposit?.status === "partial_refunded" &&
    !deposit.upgradeFeeChargedCents &&
    deposit.refundAmountCents !== null
  ) {
    return {
      feeType: "late",
      feeAmountCents: deposit.amountCents - deposit.refundAmountCents,
      refundAmountCents: deposit.refundAmountCents,
      depositAction: "refund_partial",
    };
  }
  const isLive = deposit?.status === "held" || deposit?.status === "applied";
  if (!isLive || came) return evaluateCancellationFee(null, startTime, new Date());
  const fee = evaluateCancellationFee(
    {
      depositAmountCents: deposit.amountCents,
      freeCancellationHours: policy?.freeCancellationHours ?? null,
      lateCancellationFeePercent: policy?.lateCancellationFeePercent ?? null,
      noShowFeePercent: policy?.noShowFeePercent ?? null,
    },
    startTime,
    new Date()
  );
  return feeAfterRefunds(fee, deposit.amountCents, deposit.postCaptureRefundCents ?? 0);
}

const DIETARY_PREFIX = "Dietary restrictions:";

/** A notes edit replaces the guest's text, never the dietary line added at booking. */
function keepDietaryLine(notes: string, existing: string | null | undefined): string {
  const line = existing?.split("\n").find((entry) => entry.startsWith(DIETARY_PREFIX));
  if (!line || notes.includes(line)) return notes;
  return [notes.trim(), line].filter(Boolean).join("\n");
}

const activeHoldKey = (guestId: string): string => `guest-agent:${guestId}`;

interface Refusal {
  readonly status: number;
  readonly title: string;
  readonly detail: string;
  readonly code: string;
  readonly type?: string;
}

const HOLD_EXPIRED: Refusal = {
  status: 410,
  title: "Hold Expired",
  detail: "That reservation hold has expired. Please preview and hold a new time.",
  code: "HOLD_EXPIRED",
};

const HOLD_NOT_FOUND: Refusal = {
  status: 404,
  title: "Hold Not Found",
  detail: "Hold not found.",
  code: "HOLD_NOT_FOUND",
};

const HOLD_SESSION_MISMATCH: Refusal = {
  status: 403,
  title: "Forbidden",
  detail: "Hold session does not match.",
  code: "HOLD_SESSION_MISMATCH",
};

const HOLD_REQUIRED: Refusal = {
  status: 400,
  title: "Hold Required",
  detail:
    "Changing the party size or time needs a held slot: call preview_and_hold for the new slot, " +
    "then pass its confirmNonce as holdNonce.",
  code: "HOLD_REQUIRED",
};

const mandateRefusal = (check: { message: string; reason: string }): Refusal => ({
  status: 403,
  title: "Mandate Limit Exceeded",
  detail: check.message,
  code: check.reason,
  type: "urn:mbe:problem:mandate-exceeded",
});

const toProblem = (refusal: Refusal) =>
  createProblemDetails(
    refusal.status,
    refusal.title,
    refusal.detail,
    refusal.type ?? "about:blank",
    undefined,
    { code: refusal.code }
  );

function mapConfirmRefusal(kind: string): {
  status: number;
  title: string;
  detail: string;
  code: string;
} {
  switch (kind) {
    case "payment_required":
      return {
        status: 402,
        title: "Payment Required",
        detail: "This booking requires an authorized deposit before confirmation.",
        code: "PAYMENT_REQUIRED",
      };
    case "hold_expired":
      return {
        status: 410,
        title: "Hold Expired",
        detail: "That reservation hold has expired. Please preview and hold a new time.",
        code: "HOLD_EXPIRED",
      };
    case "hold_not_found":
      return {
        status: 404,
        title: "Hold Not Found",
        detail: "That reservation hold could not be found.",
        code: "HOLD_NOT_FOUND",
      };
    case "hold_session_mismatch":
      return {
        status: 403,
        title: "Forbidden",
        detail: "Hold session does not match.",
        code: "HOLD_SESSION_MISMATCH",
      };
    case "gate_rejected":
      return {
        status: 422,
        title: "Outside Availability",
        detail: "That slot is no longer available under current venue rules.",
        code: "NOT_BOOKABLE",
      };
    default:
      return {
        status: 409,
        title: "Slot Unavailable",
        detail: "That time slot is no longer available.",
        code: "SLOT_UNAVAILABLE",
      };
  }
}

/**
 * Registers the internal guest-agent routes used by `services/agent` (#13692, #13693).
 *
 * Every route requires both `x-internal-service-token` and a live `Bearer mbe_gat_...`
 * token, resolves `{ venueId, guestId, scopes }` strictly from the token hash, runs
 * inside `runWithVenueContext(venueId, ...)`, enforces token mandates, and records
 * non-PII `GuestAgentAudit` rows on every write attempt (allowed or refused).
 */
/** Keyed by token so guests do not share the agent service's IP bucket. */
export const guestAgentRateLimitKey =
  (auth: Pick<InternalAuthHelpers, "secretsMatch" | "extractBearer">) =>
  (request: FastifyRequest): string => {
    const presented = request.headers[GUEST_AGENT_TOKEN_SERVICE_HEADER];
    const expected = process.env.INTERNAL_SERVICE_TOKEN;
    const token = auth.extractBearer(request.headers.authorization);
    const trusted =
      expected && typeof presented === "string" && auth.secretsMatch(presented, expected);
    // An untrusted caller stays keyed by IP, so rotating made-up tokens buys no new bucket.
    return trusted && token && isGuestAgentToken(token)
      ? `guest-agent:${hashGuestAgentToken(token)}`
      : request.ip;
  };

export function registerInternalGuestAgentRoutes(
  fastify: FastifyInstance,
  auth: InternalAuthHelpers
): void {
  const {
    guestAgentTokenService,
    reservationService,
    venueService,
    guestService,
    holdService,
    depositService,
    slotAlertService,
  } = fastify.services;

  const holdDepositVoider = createHoldDepositVoider({
    deposits: depositService,
    payments: fastify.payments,
    logger: fastify.log,
  });

  async function withInternalGuestAgent<T>(
    request: FastifyRequest,
    reply: FastifyReply,
    handler: (ctx: InternalGuestAgentContext) => Promise<T>
  ): Promise<unknown> {
    const expectedSecret = process.env.INTERNAL_SERVICE_TOKEN;
    if (!expectedSecret) {
      return auth.sendProblem(
        reply,
        503,
        "Service Unavailable",
        "Internal guest agent service is not configured."
      );
    }

    const presentedSecret = request.headers[GUEST_AGENT_TOKEN_SERVICE_HEADER];
    if (
      typeof presentedSecret !== "string" ||
      !auth.secretsMatch(presentedSecret, expectedSecret)
    ) {
      return auth.sendProblem(reply, 401, "Unauthorized", "Invalid internal service token.");
    }

    const token = auth.extractBearer(request.headers.authorization);
    if (!token || !isGuestAgentToken(token)) {
      return auth.sendProblem(
        reply,
        401,
        "Invalid Token",
        "A valid guest agent bearer token is required.",
        "about:blank",
        "INVALID_PREFIX"
      );
    }

    const tokenHash = hashGuestAgentToken(token);
    const venueId = await resolveVenueId("guest_agent_token_hash", tokenHash);
    if (!venueId) {
      return auth.sendProblem(
        reply,
        401,
        "Invalid Token",
        "Guest agent token is invalid, revoked, or expired.",
        "about:blank",
        "NOT_FOUND"
      );
    }

    const verified = await guestAgentTokenService.verify(venueId, token);
    if (!verified.ok) {
      return auth.sendProblem(
        reply,
        401,
        "Invalid Token",
        "Guest agent token is invalid, revoked, or expired.",
        "about:blank",
        verified.reason
      );
    }

    const mandate: GuestAgentMandate = {
      maxPartySize: verified.token.maxPartySize,
      maxDepositCents: verified.token.maxDepositCents,
      shareDietary: verified.token.shareDietary,
      allowCancel: verified.token.allowCancel,
    };

    return runWithVenueContext(venueId, () =>
      handler({ venueId, guestId: verified.token.guestId, token: verified.token, mandate })
    );
  }

  /**
   * The token's hold, checked for venue and session. `holdService.getById` answers null for an
   * expired hold, and every holdId here came out of a nonce we signed, so null means expired.
   */
  async function findGuestHold(
    venueId: string,
    holdId: string,
    sessionId: string
  ): Promise<{ ok: true; hold: ReservationHold } | { ok: false; refusal: Refusal }> {
    const hold = await holdService.getById(holdId);
    if (hold && hold.venueId !== venueId) return { ok: false, refusal: HOLD_NOT_FOUND };
    if (!hold || new Date(hold.expiresAt).getTime() <= Date.now()) {
      return { ok: false, refusal: HOLD_EXPIRED };
    }
    if (hold.sessionId !== sessionId) return { ok: false, refusal: HOLD_SESSION_MISMATCH };
    return { ok: true, hold };
  }

  /** The held slot a modification would move onto, with the mandate applied to it. */
  async function checkHeldSlot(
    { venueId, guestId, mandate }: InternalGuestAgentContext,
    holdId: string | undefined,
    sessionId: string | undefined
  ): Promise<{ ok: true; hold: ReservationHold } | { ok: false; refusal: Refusal }> {
    if (!holdId || !sessionId) return { ok: false, refusal: HOLD_REQUIRED };
    const found = await findGuestHold(venueId, holdId, sessionId);
    if (!found.ok) return found;

    const [policy, guest] = await Promise.all([
      venueService.getPolicyById(venueId),
      guestService.getById(guestId),
    ]);
    const depositRequired = await rebookRequiresDeposit(venueId, {
      guestEmail: guest?.email ?? null,
      guestPhone: guest?.phone ?? null,
    });
    const check = validateMandate(mandate, {
      partySize: found.hold.partySize,
      depositCents:
        computeBaseDepositCents(policy, found.hold.partySize, depositRequired) +
        (found.hold.upgradeFeeCents ?? 0),
    });
    return check.ok ? found : { ok: false, refusal: mandateRefusal(check) };
  }

  const rateLimitKey = guestAgentRateLimitKey(auth);
  const perToken = (max: number) => ({
    max,
    timeWindow: "1 minute",
    keyGenerator: rateLimitKey,
  });

  async function recordAuditSafe(
    venueId: string,
    tokenId: string,
    tool: string,
    statusCode: number
  ): Promise<void> {
    await guestAgentTokenService.recordAudit({
      tokenId,
      venueId,
      tool,
      confirmNonce: null,
      statusCode,
    });
  }

  // GET /api/v1/internal/guest-agent/reservations
  const listEndpoint = guestAgentInternalEndpoints.listReservations;
  const listHandler = async (
    request: FastifyRequest<EndpointRouteGeneric<typeof listEndpoint>>,
    reply: FastifyReply
  ) =>
    withInternalGuestAgent(request, reply, async ({ venueId, guestId }) => {
      const parsed = GuestAgentReservationListQuerySchema.safeParse(request.query ?? {});
      const scope = parsed.success ? parsed.data.scope : "all";
      const limit = parsed.success ? parsed.data.limit : 20;
      const selected = await reservationService.listForGuestScope({
        venueId,
        guestId,
        scope,
        limit,
        now: new Date(),
      });
      return reply.code(200).send({ data: selected.map((r) => projectReservation(r)) });
    });
  Object.defineProperty(listHandler, VENUE_SCOPE, { value: "token:guest-agent/internal" });

  registerEndpoint(fastify, listEndpoint, {
    docs: {
      summary: "List reservations scoped to the verified guest agent token",
      tags: ["Internal"],
    },
    config: { rateLimit: perToken(60) },
    handler: listHandler as never,
  });

  // POST /api/v1/internal/guest-agent/holds
  const createHoldEndpoint = guestAgentInternalEndpoints.createHold;
  const createHoldHandler = async (
    request: FastifyRequest<EndpointRouteGeneric<typeof createHoldEndpoint>>,
    reply: FastifyReply
  ) =>
    withInternalGuestAgent(request, reply, async ({ venueId, guestId, token, mandate }) => {
      const parsed = GuestAgentCreateHoldBodySchema.safeParse(request.body);
      if (!parsed.success) {
        await recordAuditSafe(venueId, token.id, "preview_and_hold", 400);
        return auth.sendProblem(
          reply,
          400,
          "Invalid Request",
          parsed.error.issues[0]?.message ?? "Invalid hold request.",
          "about:blank",
          "INVALID_REQUEST"
        );
      }

      const dateCheck = validateDateString(parsed.data.date);
      if (!dateCheck.valid) {
        await recordAuditSafe(venueId, token.id, "preview_and_hold", 400);
        return auth.sendProblem(
          reply,
          400,
          "Invalid Date",
          dateCheck.error ?? "Invalid date.",
          "about:blank",
          "INVALID_DATE"
        );
      }

      // Checked here, not in the body schema: Fastify would answer 400 with no audit row.
      if (!CreateHoldBodySchema.shape.time.safeParse(parsed.data.time).success) {
        await recordAuditSafe(venueId, token.id, "preview_and_hold", 400);
        return auth.sendProblem(
          reply,
          400,
          "Invalid Time",
          "`time` must be an ISO 8601 datetime with a zone.",
          "about:blank",
          "INVALID_TIME"
        );
      }

      const partyCheck = validateMandate(mandate, { partySize: parsed.data.partySize });
      if (!partyCheck.ok) {
        await recordAuditSafe(venueId, token.id, "preview_and_hold", 403);
        return auth.sendProblem(
          reply,
          403,
          "Mandate Limit Exceeded",
          partyCheck.message,
          "urn:mbe:problem:mandate-exceeded",
          partyCheck.reason
        );
      }

      const [policy, guest] = await Promise.all([
        venueService.getPolicyById(venueId),
        guestService.getById(guestId),
      ]);
      const depositNeeded = await rebookRequiresDeposit(venueId, {
        guestEmail: guest?.email ?? null,
        guestPhone: guest?.phone ?? null,
      });
      const estimatedDepositCents = computeBaseDepositCents(
        policy,
        parsed.data.partySize,
        depositNeeded
      );

      const baseDepositCheck = validateMandate(mandate, { depositCents: estimatedDepositCents });
      if (!baseDepositCheck.ok) {
        await recordAuditSafe(venueId, token.id, "preview_and_hold", 403);
        return auth.sendProblem(
          reply,
          403,
          "Mandate Limit Exceeded",
          baseDepositCheck.message,
          "urn:mbe:problem:mandate-exceeded",
          baseDepositCheck.reason
        );
      }

      const holdKey = activeHoldKey(guestId);
      if (getActiveHoldCount(holdKey) >= MAX_ACTIVE_HOLDS) {
        await recordAuditSafe(venueId, token.id, "preview_and_hold", 429);
        return auth.sendProblem(
          reply,
          429,
          "Too Many Holds",
          `Maximum ${MAX_ACTIVE_HOLDS} active holds per guest.`,
          "about:blank",
          "TOO_MANY_HOLDS"
        );
      }
      // Counted before the await, so parallel calls cannot all pass the check.
      const { holdDurationMinutes } = parsed.data;
      incrementHoldCount(
        holdKey,
        holdDurationMinutes === undefined ? undefined : holdDurationMinutes * 60_000
      );

      const sessionId = randomUUID();
      let result: Awaited<ReturnType<typeof holdService.create>>;
      try {
        result = await holdService.create(
          {
            venueId,
            date: parsed.data.date,
            time: parsed.data.time,
            partySize: parsed.data.partySize,
            tableId: parsed.data.tableId,
            combinationId: parsed.data.combinationId,
            sectionId: parsed.data.sectionId,
            experienceId: parsed.data.experienceId,
            acceptedDeparture: parsed.data.acceptedDeparture,
            holdDurationMinutes: parsed.data.holdDurationMinutes,
          },
          sessionId
        );
      } catch (error) {
        decrementHoldCount(holdKey);
        throw error;
      }

      if (!result.success) {
        decrementHoldCount(holdKey);
        const status =
          result.refusal.kind === "venue_not_found"
            ? 404
            : result.refusal.kind === "gate_rejected"
              ? 422
              : 409;
        await recordAuditSafe(venueId, token.id, "preview_and_hold", status);
        return auth.sendProblem(
          reply,
          status,
          status === 404
            ? "Not Found"
            : status === 422
              ? "Outside Availability"
              : "Slot Unavailable",
          "Could not hold that time slot.",
          "about:blank",
          result.refusal.kind.toUpperCase()
        );
      }

      const upgradeFeeCents = result.hold.upgradeFeeCents ?? 0;
      const totalDepositCents = estimatedDepositCents + upgradeFeeCents;
      const totalDepositCheck = validateMandate(mandate, { depositCents: totalDepositCents });
      if (!totalDepositCheck.ok) {
        await holdService.release(result.hold.id, sessionId);
        decrementHoldCount(holdKey);
        await recordAuditSafe(venueId, token.id, "preview_and_hold", 403);
        return auth.sendProblem(
          reply,
          403,
          "Mandate Limit Exceeded",
          totalDepositCheck.message,
          "urn:mbe:problem:mandate-exceeded",
          totalDepositCheck.reason
        );
      }

      await recordAuditSafe(venueId, token.id, "preview_and_hold", 201);
      return reply.code(201).send({
        data: {
          hold: result.hold,
          sessionId,
          estimatedDepositCents,
          upgradeFeeCents,
          totalDepositCents,
          currencyCode: policy?.currencyCode ?? DEFAULT_CURRENCY_CODE,
          freeCancellationHours: policy?.freeCancellationHours ?? null,
          lateCancellationFeePercent: policy?.lateCancellationFeePercent ?? null,
          noShowFeePercent: policy?.noShowFeePercent ?? null,
        },
      });
    });
  Object.defineProperty(createHoldHandler, VENUE_SCOPE, { value: "token:guest-agent/internal" });

  registerEndpoint(fastify, createHoldEndpoint, {
    docs: {
      summary: "Create a timed hold for a verified guest agent token (mandate-enforced)",
      tags: ["Internal"],
    },
    config: { rateLimit: perToken(30) },
    handler: createHoldHandler as never,
  });

  // POST /api/v1/internal/guest-agent/holds/confirm
  const confirmHoldEndpoint = guestAgentInternalEndpoints.confirmHold;
  const confirmHoldHandler = async (
    request: FastifyRequest<EndpointRouteGeneric<typeof confirmHoldEndpoint>>,
    reply: FastifyReply
  ) =>
    withInternalGuestAgent(request, reply, async ({ venueId, guestId, token, mandate }) => {
      const parsed = GuestAgentConfirmHoldBodySchema.safeParse(request.body);
      if (!parsed.success) {
        await recordAuditSafe(venueId, token.id, "confirm_booking", 400);
        return auth.sendProblem(
          reply,
          400,
          "Invalid Request",
          parsed.error.issues[0]?.message ?? "Invalid confirm request.",
          "about:blank",
          "INVALID_REQUEST"
        );
      }

      let auditId: string;
      try {
        auditId = await guestAgentTokenService.recordAudit({
          tokenId: token.id,
          venueId,
          tool: "confirm_booking",
          confirmNonce: parsed.data.confirmNonce,
          statusCode: null,
        });
      } catch (error) {
        if (error instanceof DuplicateGuestAgentConfirmNonceError) {
          await recordAuditSafe(venueId, token.id, "confirm_booking", 409);
          return auth.sendProblem(
            reply,
            409,
            "Confirmation Already Used",
            error.message,
            "urn:mbe:problem:confirm-nonce-reused",
            "CONFIRM_NONCE_REUSED"
          );
        }
        throw error;
      }

      const finish = async (status: number, body: ReturnType<typeof createProblemDetails>) => {
        await guestAgentTokenService.recordAuditStatus(venueId, auditId, status);
        return reply.code(status).send(body);
      };

      const finishAndReleaseNonce = async (
        status: number,
        body: ReturnType<typeof createProblemDetails>
      ) => {
        await guestAgentTokenService.releaseConfirmNonce(venueId, auditId, status);
        return reply.code(status).send(body);
      };

      const found = await findGuestHold(venueId, parsed.data.holdId, parsed.data.sessionId);
      if (!found.ok) {
        return finish(found.refusal.status, toProblem(found.refusal));
      }
      const { hold } = found;

      const [policy, guest] = await Promise.all([
        venueService.getPolicyById(venueId),
        guestService.getById(guestId),
      ]);
      if (!guest || guest.venueId !== venueId) {
        return finish(
          404,
          createProblemDetails(404, "Guest Not Found", "Guest profile not found.", "about:blank")
        );
      }

      const depositRequired = await rebookRequiresDeposit(
        venueId,
        { guestEmail: guest.email ?? null, guestPhone: guest.phone ?? null },
        guest
      );
      const baseDepositCents = computeBaseDepositCents(policy, hold.partySize, depositRequired);
      const totalDepositCents = baseDepositCents + (hold.upgradeFeeCents ?? 0);

      const mandateCheck = validateMandate(mandate, {
        partySize: hold.partySize,
        depositCents: totalDepositCents,
      });
      if (!mandateCheck.ok) {
        return finish(
          403,
          createProblemDetails(
            403,
            "Mandate Limit Exceeded",
            mandateCheck.message,
            "urn:mbe:problem:mandate-exceeded",
            undefined,
            { code: mandateCheck.reason }
          )
        );
      }

      const depositDue = totalDepositCents > 0 && !(await depositService.getByHoldId(hold.id));
      const savedCard = depositDue
        ? await depositService.findGuestSavedPaymentMethod(venueId, guestId)
        : null;

      // The guest record is the contact this booking would carry (#13792). Refused before any
      // charge, and the nonce stays usable once the record is completed. A hold bound for hosted
      // checkout goes on: that page collects the contact itself.
      if (!depositDue || savedCard) {
        const contactRefusal = await missingRequiredContact(venueId, {
          guestEmail: guest.email ?? undefined,
          guestPhone: guest.phone ?? undefined,
        });
        if (contactRefusal) {
          return finishAndReleaseNonce(
            400,
            createProblemDetails(
              400,
              "Bad Request",
              `${contactRefusal} Ask the venue to add the missing contact details to your guest record, or book on the venue's booking page.`,
              "about:blank",
              undefined,
              { code: "CONTACT_REQUIRED" }
            )
          );
        }
      }

      // Tracks an authorization created in this request so any subsequent failure voids the
      // manual-capture hold without ever canceling a deposit belonging to a confirmed booking.
      let authorizedDeposit: { paymentIntentId: string; depositId?: string } | null = null;
      const voidOrphanedDeposit = async (): Promise<void> => {
        if (!authorizedDeposit) return;
        const { paymentIntentId, depositId } = authorizedDeposit;
        authorizedDeposit = null;
        try {
          if (depositId) {
            const current = await depositService.getById(depositId);
            if (current) {
              if (
                current.reservationId !== null ||
                (current.status !== "held" && current.status !== "pending")
              ) {
                return;
              }
              await holdDepositVoider.voidDeposit(depositId);
              return;
            }
          }
          await fastify.payments.cancelPaymentIntent(
            paymentIntentId,
            `guest-agent-hold-${hold.id}:confirm-rollback`
          );
        } catch (cancelErr) {
          request.log.error(
            { err: cancelErr, holdId: hold.id, paymentIntentId, depositId },
            "failed to void orphaned guest-agent deposit payment intent"
          );
        }
      };

      // Deposit mandate (#13694): authorize the saved card off-session, else hand back a hosted
      // checkout link. Card data never enters the MCP transport. A deposit already on the hold
      // (paid in the browser) is left to the confirm gate below.
      if (depositDue) {
        const deposit = await initiateGuestAgentDeposit(
          {
            findSavedPaymentMethod: () => Promise.resolve(savedCard),
            chargeOffSession: (options) => fastify.payments.chargeOffSession(options),
            cancelPaymentIntent: async (id, key) => {
              try {
                await fastify.payments.cancelPaymentIntent(id, key);
              } catch (cancelErr) {
                request.log.error(
                  { err: cancelErr, holdId: hold.id, paymentIntentId: id },
                  "failed to cancel guest-agent payment intent"
                );
                throw cancelErr;
              }
            },
            checkoutUrl: (_venueId, holdId, sessionId) =>
              guestCheckoutUrl(
                policy?.slug,
                holdId,
                sessionId,
                generateGuestCheckoutToken({ venueId, holdId, guestId }, hold.expiresAt)
              ),
          },
          {
            venueId,
            guestId,
            holdId: hold.id,
            sessionId: parsed.data.sessionId,
            amountCents: totalDepositCents,
            currency: (policy?.currencyCode ?? DEFAULT_CURRENCY_CODE).toLowerCase(),
            maxDepositCents: mandate.maxDepositCents,
          }
        );
        if (deposit.kind === "mandate_exceeded") {
          return finish(
            403,
            createProblemDetails(
              403,
              "Mandate Limit Exceeded",
              deposit.message,
              "urn:mbe:problem:mandate-exceeded",
              undefined,
              { code: deposit.code }
            )
          );
        }
        if (deposit.kind === "checkout_required") {
          return finishAndReleaseNonce(
            402,
            createProblemDetails(
              402,
              "Payment Required",
              "Pay the deposit and finish the booking through the hosted checkout link.",
              "about:blank",
              undefined,
              { code: "DEPOSIT_CHECKOUT_REQUIRED", checkoutUrl: deposit.checkoutUrl }
            )
          );
        }
        if (deposit.kind === "checkout_unavailable") {
          return finishAndReleaseNonce(
            503,
            createProblemDetails(
              503,
              "Checkout Unavailable",
              "Hosted deposit checkout is not available right now.",
              "about:blank",
              undefined,
              { code: "CHECKOUT_UNAVAILABLE" }
            )
          );
        }
        if (deposit.kind === "authorized") {
          authorizedDeposit = { paymentIntentId: deposit.paymentIntentId };
          try {
            const created = await depositService.create({
              holdId: hold.id,
              amountCents: deposit.amountCents,
              upgradeFeeCents: hold.upgradeFeeCents,
              currency: (policy?.currencyCode ?? DEFAULT_CURRENCY_CODE).toLowerCase(),
              stripePaymentIntentId: deposit.paymentIntentId,
              stripeCustomerId: deposit.customerId,
              stripePaymentMethodId: deposit.paymentMethodId,
            });
            authorizedDeposit = { paymentIntentId: deposit.paymentIntentId, depositId: created.id };
            await depositService.hold(created.id, deposit.paymentIntentId);
          } catch (error) {
            await voidOrphanedDeposit();
            throw error;
          }
        }
      }

      // Attach dietary preferences ONLY when the guest explicitly granted `shareDietary`.
      const dietaryRestrictions =
        token.shareDietary && Array.isArray(guest.dietaryRestrictions)
          ? guest.dietaryRestrictions.filter(
              (item): item is string => typeof item === "string" && item.trim().length > 0
            )
          : [];
      const dietaryLine =
        dietaryRestrictions.length > 0
          ? `${DIETARY_PREFIX} ${dietaryRestrictions.join(", ")}`
          : null;
      const mergedNotes =
        [parsed.data.notes?.trim(), dietaryLine].filter(Boolean).join("\n") || undefined;

      let result: Awaited<ReturnType<typeof fastify.transitions.confirmHold>>;
      try {
        result = await fastify.transitions.confirmHold(
          {
            holdId: parsed.data.holdId,
            sessionId: parsed.data.sessionId,
            venueId,
            guestDetails: {
              guestId: guest.id,
              guestName: guest.name,
              guestEmail: guest.email ?? undefined,
              guestPhone: guest.phone ?? undefined,
              notes: mergedNotes,
              occasion: parsed.data.occasion,
              seatingPreference: parsed.data.seatingPreference,
            },
            depositRequired,
            voidDeposit: holdDepositVoider.voidDeposit,
            actor: guestActor(guest.id),
            source: "guest_agent",
          },
          {
            door: "public-hold",
            manageToken: (reservation) =>
              guest.email ? generateManageToken(reservation.id, guest.email) : undefined,
          }
        );
      } catch (error) {
        await voidOrphanedDeposit();
        throw error;
      }

      if (!result.success) {
        await voidOrphanedDeposit();
        const mapped = mapConfirmRefusal(result.refusal.kind);
        return finish(
          mapped.status,
          createProblemDetails(
            mapped.status,
            mapped.title,
            mapped.detail,
            "about:blank",
            undefined,
            { code: mapped.code }
          )
        );
      }

      decrementHoldCount(activeHoldKey(guestId));
      await guestAgentTokenService.recordAuditStatus(venueId, auditId, 201);
      return reply.code(201).send({
        data: {
          reservation: projectReservation(result.reservation),
          dietaryShared: dietaryRestrictions.length > 0,
          ...(dietaryRestrictions.length > 0 ? { dietaryRestrictions } : {}),
        },
      });
    });
  Object.defineProperty(confirmHoldHandler, VENUE_SCOPE, { value: "token:guest-agent/internal" });

  registerEndpoint(fastify, confirmHoldEndpoint, {
    docs: {
      summary: "Confirm a guest agent hold with source=guest_agent and single-use confirmNonce",
      tags: ["Internal"],
    },
    config: { rateLimit: perToken(30) },
    handler: confirmHoldHandler as never,
  });

  // POST /api/v1/internal/guest-agent/reservations/:id/preview
  const previewEndpoint = guestAgentInternalEndpoints.previewReservation;
  const previewHandler = async (
    request: FastifyRequest<EndpointRouteGeneric<typeof previewEndpoint>>,
    reply: FastifyReply
  ) =>
    withInternalGuestAgent(request, reply, async (ctx) => {
      const { venueId, guestId, token, mandate } = ctx;
      const parsed = GuestAgentPreviewReservationBodySchema.safeParse(request.body);
      if (!parsed.success) {
        await recordAuditSafe(venueId, token.id, "modify_or_cancel_reservation", 400);
        return auth.sendProblem(
          reply,
          400,
          "Invalid Request",
          parsed.error.issues[0]?.message ?? "Invalid preview request.",
          "about:blank",
          "INVALID_REQUEST"
        );
      }

      const reservation = await reservationService.getById(request.params.id);
      if (!reservation || reservation.venueId !== venueId || reservation.guestId !== guestId) {
        await recordAuditSafe(venueId, token.id, "modify_or_cancel_reservation", 404);
        return auth.sendProblem(reply, 404, "Not Found", "Reservation not found.");
      }

      const closed = closedDetail(reservation);
      if (closed) {
        await recordAuditSafe(venueId, token.id, "modify_or_cancel_reservation", 409);
        return auth.sendProblem(
          reply,
          409,
          "Reservation Closed",
          closed,
          "about:blank",
          "RESERVATION_CLOSED"
        );
      }

      if (parsed.data.action === "cancel") {
        const cancelCheck = validateMandate(mandate, { cancel: true });
        if (!cancelCheck.ok) {
          await recordAuditSafe(venueId, token.id, "modify_or_cancel_reservation", 403);
          return auth.sendProblem(
            reply,
            403,
            "Mandate Limit Exceeded",
            cancelCheck.message,
            "urn:mbe:problem:mandate-exceeded",
            cancelCheck.reason
          );
        }

        const [deposit, policy, came] = await Promise.all([
          depositService.getByReservationId(reservation.id),
          venueService.getPolicyById(venueId),
          partyCame(reservation),
        ]);
        const fee = quoteCancellation(deposit, policy, came, new Date(reservation.startTime));

        await recordAuditSafe(venueId, token.id, "modify_or_cancel_reservation", 200);
        return reply.code(200).send({
          data: {
            action: "cancel",
            reservation: projectReservation(reservation, deposit?.status ?? null),
            cancellationFee: {
              feeType: fee.feeType,
              feeAmountCents: fee.feeAmountCents,
              refundAmountCents:
                came && deposit?.status === "held" ? deposit.amountCents : fee.refundAmountCents,
              // Money already put towards the meal stays there.
              depositAction: came && deposit?.status === "applied" ? "forfeit" : fee.depositAction,
              depositAmountCents: deposit?.amountCents ?? 0,
              depositStatus: deposit?.status ?? null,
              currencyCode: policy?.currencyCode ?? DEFAULT_CURRENCY_CODE,
              freeCancellationHours: policy?.freeCancellationHours ?? null,
            },
          },
        });
      }

      if (parsed.data.partySize !== undefined) {
        const partyCheck = validateMandate(mandate, { partySize: parsed.data.partySize });
        if (!partyCheck.ok) {
          await recordAuditSafe(venueId, token.id, "modify_or_cancel_reservation", 403);
          return auth.sendProblem(
            reply,
            403,
            "Mandate Limit Exceeded",
            partyCheck.message,
            "urn:mbe:problem:mandate-exceeded",
            partyCheck.reason
          );
        }
      }

      let held: ReservationHold | null = null;
      const { holdId, sessionId, partySize } = parsed.data;
      if (holdId || sessionId || partySize !== undefined) {
        const slot = await checkHeldSlot(ctx, holdId, sessionId);
        if (!slot.ok) {
          await recordAuditSafe(
            venueId,
            token.id,
            "modify_or_cancel_reservation",
            slot.refusal.status
          );
          return reply.code(slot.refusal.status).send(toProblem(slot.refusal));
        }
        held = slot.hold;
      }

      await recordAuditSafe(venueId, token.id, "modify_or_cancel_reservation", 200);
      return reply.code(200).send({
        data: {
          action: "modify",
          reservation: projectReservation(reservation),
          proposedChanges: {
            ...(parsed.data.notes !== undefined ? { notes: parsed.data.notes } : {}),
            ...(parsed.data.occasion !== undefined ? { occasion: parsed.data.occasion } : {}),
            ...(parsed.data.seatingPreference !== undefined
              ? { seatingPreference: parsed.data.seatingPreference }
              : {}),
            ...(held
              ? {
                  holdId: held.id,
                  date: held.date,
                  startTime: held.startTime,
                  endTime: held.endTime,
                  partySize: held.partySize,
                }
              : {}),
          },
        },
      });
    });
  Object.defineProperty(previewHandler, VENUE_SCOPE, { value: "token:guest-agent/internal" });

  registerEndpoint(fastify, previewEndpoint, {
    docs: {
      summary: "Preview a cancellation fee or reservation change for a guest agent token",
      tags: ["Internal"],
    },
    config: { rateLimit: perToken(30) },
    handler: previewHandler as never,
  });

  // POST /api/v1/internal/guest-agent/reservations/:id/modify-or-cancel
  const modifyOrCancelEndpoint = guestAgentInternalEndpoints.modifyOrCancelReservation;
  const modifyOrCancelHandler = async (
    request: FastifyRequest<EndpointRouteGeneric<typeof modifyOrCancelEndpoint>>,
    reply: FastifyReply
  ) =>
    withInternalGuestAgent(request, reply, async (ctx) => {
      const { venueId, guestId, token, mandate } = ctx;
      const parsed = GuestAgentModifyOrCancelBodySchema.safeParse(request.body);
      if (!parsed.success) {
        await recordAuditSafe(venueId, token.id, "modify_or_cancel_reservation", 400);
        return auth.sendProblem(
          reply,
          400,
          "Invalid Request",
          parsed.error.issues[0]?.message ?? "Invalid modify or cancel request.",
          "about:blank",
          "INVALID_REQUEST"
        );
      }

      let auditId: string;
      try {
        auditId = await guestAgentTokenService.recordAudit({
          tokenId: token.id,
          venueId,
          tool: "modify_or_cancel_reservation",
          confirmNonce: parsed.data.confirmNonce,
          statusCode: null,
        });
      } catch (error) {
        if (error instanceof DuplicateGuestAgentConfirmNonceError) {
          await recordAuditSafe(venueId, token.id, "modify_or_cancel_reservation", 409);
          return auth.sendProblem(
            reply,
            409,
            "Confirmation Already Used",
            error.message,
            "urn:mbe:problem:confirm-nonce-reused",
            "CONFIRM_NONCE_REUSED"
          );
        }
        throw error;
      }

      const finish = async (status: number, body: ReturnType<typeof createProblemDetails>) => {
        await guestAgentTokenService.recordAuditStatus(venueId, auditId, status);
        return reply.code(status).send(body);
      };

      const reservation = await reservationService.getById(request.params.id);
      if (!reservation || reservation.venueId !== venueId || reservation.guestId !== guestId) {
        return finish(
          404,
          createProblemDetails(404, "Not Found", "Reservation not found.", "about:blank")
        );
      }

      const closed = closedDetail(reservation);
      if (closed) {
        return finish(
          409,
          createProblemDetails(409, "Reservation Closed", closed, "about:blank", undefined, {
            code: "RESERVATION_CLOSED",
          })
        );
      }

      const manageToken = generateManageToken(reservation.id, reservation.guestEmail ?? "");

      if (parsed.data.action === "cancel") {
        const cancelCheck = validateMandate(mandate, { cancel: true });
        if (!cancelCheck.ok) {
          return finish(
            403,
            createProblemDetails(
              403,
              "Mandate Limit Exceeded",
              cancelCheck.message,
              "urn:mbe:problem:mandate-exceeded",
              undefined,
              { code: cancelCheck.reason }
            )
          );
        }

        const result = await fastify.transitions.cancel(reservation, {
          door: "guest-manage",
          initiator: "guest",
          manageToken,
          reason: parsed.data.reason,
          note: parsed.data.note,
          actor: guestActor(guestId),
          log: request.log,
        });
        if (!result.success) {
          return finish(
            result.status,
            createProblemDetails(result.status, result.title, result.detail, "about:blank")
          );
        }

        await guestAgentTokenService.recordAuditStatus(venueId, auditId, 200);
        return reply.code(200).send({
          data: {
            action: "cancel",
            reservation: projectReservation(result.reservation),
          },
        });
      }

      if (parsed.data.partySize !== undefined) {
        const partyCheck = validateMandate(mandate, { partySize: parsed.data.partySize });
        if (!partyCheck.ok) {
          return finish(
            403,
            createProblemDetails(
              403,
              "Mandate Limit Exceeded",
              partyCheck.message,
              "urn:mbe:problem:mandate-exceeded",
              undefined,
              { code: partyCheck.reason }
            )
          );
        }
      }

      const { holdId, sessionId, notes, occasion, seatingPreference } = parsed.data;
      let hold: { holdId: string; sessionId: string } | undefined;
      if (holdId || sessionId) {
        const slot = await checkHeldSlot(ctx, holdId, sessionId);
        if (!slot.ok) {
          return finish(slot.refusal.status, toProblem(slot.refusal));
        }
        hold = { holdId: slot.hold.id, sessionId: slot.hold.sessionId };
      }

      const result = await fastify.transitions.modifyByGuest(
        reservation,
        {
          ...(parsed.data.partySize !== undefined ? { partySize: parsed.data.partySize } : {}),
          ...(notes !== undefined
            ? { specialRequests: keepDietaryLine(notes, reservation.notes) }
            : {}),
          ...(occasion !== undefined ? { occasion } : {}),
          ...(seatingPreference !== undefined ? { seatingPreference } : {}),
        },
        manageToken,
        hold,
        guestActor(guestId)
      );
      if (!result.success) {
        return finish(
          result.status,
          createProblemDetails(
            result.status,
            result.title,
            result.detail,
            "about:blank",
            undefined,
            { code: result.code }
          )
        );
      }

      if (hold) decrementHoldCount(activeHoldKey(guestId));
      await guestAgentTokenService.recordAuditStatus(venueId, auditId, 200);
      return reply.code(200).send({
        data: {
          action: "modify",
          reservation: projectReservation(result.reservation),
        },
      });
    });
  Object.defineProperty(modifyOrCancelHandler, VENUE_SCOPE, {
    value: "token:guest-agent/internal",
  });

  registerEndpoint(fastify, modifyOrCancelEndpoint, {
    docs: {
      summary: "Execute a mandate-enforced modification or cancellation with confirmNonce",
      tags: ["Internal"],
    },
    config: { rateLimit: perToken(30) },
    handler: modifyOrCancelHandler as never,
  });

  // POST /api/v1/internal/guest-agent/slot-alerts
  const slotAlertEndpoint = guestAgentInternalEndpoints.createSlotAlert;
  const slotAlertHandler = async (
    request: FastifyRequest<EndpointRouteGeneric<typeof slotAlertEndpoint>>,
    reply: FastifyReply
  ) =>
    withInternalGuestAgent(request, reply, async ({ venueId, guestId, token, mandate }) => {
      const parsed = GuestAgentCreateSlotAlertBodySchema.safeParse(request.body);
      if (!parsed.success) {
        await recordAuditSafe(venueId, token.id, "join_slot_alert", 400);
        return auth.sendProblem(
          reply,
          400,
          "Invalid Request",
          parsed.error.issues[0]?.message ?? "Invalid slot alert request.",
          "about:blank",
          "INVALID_REQUEST"
        );
      }

      let auditId: string;
      try {
        auditId = await guestAgentTokenService.recordAudit({
          tokenId: token.id,
          venueId,
          tool: "join_slot_alert",
          confirmNonce: parsed.data.confirmNonce,
          statusCode: null,
        });
      } catch (error) {
        if (error instanceof DuplicateGuestAgentConfirmNonceError) {
          await recordAuditSafe(venueId, token.id, "join_slot_alert", 409);
          return auth.sendProblem(
            reply,
            409,
            "Confirmation Already Used",
            error.message,
            "urn:mbe:problem:confirm-nonce-reused",
            "CONFIRM_NONCE_REUSED"
          );
        }
        throw error;
      }
      const stamp = (status: number) =>
        guestAgentTokenService.recordAuditStatus(venueId, auditId, status);

      const dateCheck = validateDateString(parsed.data.date);
      if (!dateCheck.valid) {
        await stamp(400);
        return auth.sendProblem(
          reply,
          400,
          "Invalid Date",
          dateCheck.error ?? "Invalid date.",
          "about:blank",
          "INVALID_DATE"
        );
      }

      if (parsed.data.windowEndMin <= parsed.data.windowStartMin) {
        await stamp(400);
        return auth.sendProblem(
          reply,
          400,
          "Invalid Window",
          "windowEndMin must be greater than windowStartMin.",
          "about:blank",
          "INVALID_WINDOW"
        );
      }

      const partyCheck = validateMandate(mandate, { partySize: parsed.data.partySize });
      if (!partyCheck.ok) {
        await stamp(403);
        return auth.sendProblem(
          reply,
          403,
          "Mandate Limit Exceeded",
          partyCheck.message,
          "urn:mbe:problem:mandate-exceeded",
          partyCheck.reason
        );
      }

      const guest = await guestService.getById(guestId);
      if (!guest || guest.venueId !== venueId) {
        await stamp(404);
        return auth.sendProblem(reply, 404, "Not Found", "Guest not found.");
      }
      const smsOn = fastify.notificationPort.smsEnabled;
      if (!guest.email?.trim() && !(smsOn && guest.phone)) {
        await stamp(400);
        return auth.sendProblem(
          reply,
          400,
          "Contact Required",
          smsOn
            ? "Your guest profile needs an email or phone number to receive slot alerts."
            : "Your guest profile needs an email address to receive slot alerts.",
          "about:blank",
          "CONTACT_REQUIRED"
        );
      }

      const result = await slotAlertService.createAlert(venueId, {
        date: parsed.data.date,
        windowStartMin: parsed.data.windowStartMin,
        windowEndMin: parsed.data.windowEndMin,
        partySize: parsed.data.partySize,
        guestName: guest.name,
        guestEmail: guest.email ?? undefined,
        guestPhone: guest.phone ?? undefined,
        notificationConsentAt: new Date().toISOString(),
      });
      if (!result.ok) {
        const status = result.reason === "past_date" ? 400 : 404;
        await stamp(status);
        return auth.sendProblem(
          reply,
          status,
          status === 400 ? "Invalid Date" : "Not Found",
          status === 400 ? "Cannot create a slot alert for a past date." : "Venue not found.",
          "about:blank",
          result.reason.toUpperCase()
        );
      }

      const status = result.deduplicated ? 200 : 201;
      await stamp(status);
      return reply.code(status).send({
        data: {
          id: result.alert.id,
          date: result.alert.date,
          windowStartMin: result.alert.windowStartMin,
          windowEndMin: result.alert.windowEndMin,
          partySize: result.alert.partySize,
          status: result.alert.status,
          deduplicated: result.deduplicated,
          createdAt: result.alert.createdAt.toISOString(),
        },
      });
    });
  Object.defineProperty(slotAlertHandler, VENUE_SCOPE, { value: "token:guest-agent/internal" });

  registerEndpoint(fastify, slotAlertEndpoint, {
    docs: {
      summary: "Subscribe the verified guest to a date-specific cancellation alert",
      tags: ["Internal"],
    },
    config: { rateLimit: perToken(20) },
    handler: slotAlertHandler as never,
  });

  // POST /api/v1/internal/guest-agent/audit
  const auditEndpoint = guestAgentInternalEndpoints.recordAudit;
  const auditHandler = async (
    request: FastifyRequest<EndpointRouteGeneric<typeof auditEndpoint>>,
    reply: FastifyReply
  ) =>
    withInternalGuestAgent(request, reply, async ({ venueId, token }) => {
      const parsed = GuestAgentRecordAuditBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return auth.sendProblem(
          reply,
          400,
          "Invalid Request",
          parsed.error.issues[0]?.message ?? "Invalid audit payload."
        );
      }
      await recordAuditSafe(venueId, token.id, parsed.data.tool, parsed.data.statusCode);
      return reply.code(204).send();
    });
  Object.defineProperty(auditHandler, VENUE_SCOPE, { value: "token:guest-agent/internal" });

  registerEndpoint(fastify, auditEndpoint, {
    docs: {
      summary: "Record a zero-PII audit row for a guest agent MCP write attempt",
      tags: ["Internal"],
    },
    config: { rateLimit: perToken(120) },
    handler: auditHandler as never,
  });
}
