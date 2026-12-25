import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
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
  type GuestAgentReservationScope,
  type GuestAgentToken,
  type Reservation,
} from "@mbe/types";
import { registerEndpoint } from "@mbe/service-bootstrap";
import { validateDateString } from "@mbe/database";
import { evaluateCancellationFee } from "../services/cancellation-policy.js";
import {
  DuplicateGuestAgentConfirmNonceError,
  hashGuestAgentToken,
  isGuestAgentToken,
  validateMandate,
} from "../services/guest-agent-token.js";
import { createHoldDepositVoider } from "../services/hold-deposit.js";
import { rebookRequiresDeposit } from "../services/manage-rebook-deps.js";
import { guestActor } from "../services/reservation-events.js";
import { resolveVenueId } from "../services/resolve-venue.js";
import { runWithVenueContext } from "../services/venue-context-store.js";
import type { VenuePolicy } from "../services/venue.js";
import { generateManageToken } from "./public-reservations.js";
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

const TERMINAL_STATUSES = new Set(["CANCELLED", "COMPLETED", "NO_SHOW"]);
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

function filterByScope(
  rows: readonly Reservation[],
  scope: GuestAgentReservationScope,
  limit: number,
  nowMs: number
): Reservation[] {
  if (scope === "upcoming") {
    return rows
      .filter(
        (row) => !TERMINAL_STATUSES.has(row.status) && new Date(row.endTime).getTime() >= nowMs
      )
      .sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime())
      .slice(0, limit);
  }
  if (scope === "recent") {
    return rows
      .filter((row) => TERMINAL_STATUSES.has(row.status) || new Date(row.endTime).getTime() < nowMs)
      .sort((a, b) => new Date(b.startTime).getTime() - new Date(a.startTime).getTime())
      .slice(0, limit);
  }
  return [...rows]
    .sort((a, b) => new Date(b.startTime).getTime() - new Date(a.startTime).getTime())
    .slice(0, limit);
}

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
      const fetched = await reservationService.list({
        venueId,
        guestId,
        page: 1,
        limit: Math.max(limit, 50),
      });
      const scoped = fetched.data.filter((r) => r.venueId === venueId && r.guestId === guestId);
      const selected = filterByScope(scoped, scope, limit, Date.now());
      return reply.code(200).send({ data: selected.map((r) => projectReservation(r)) });
    });
  Object.defineProperty(listHandler, VENUE_SCOPE, { value: "token:guest-agent/internal" });

  registerEndpoint(fastify, listEndpoint, {
    docs: {
      summary: "List reservations scoped to the verified guest agent token",
      tags: ["Internal"],
    },
    config: { rateLimit: { max: 60, timeWindow: "1 minute" } },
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

      const sessionId = randomUUID();
      const result = await holdService.create(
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

      if (!result.success) {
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
    config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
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

      const hold = await holdService.getById(parsed.data.holdId);
      if (!hold || hold.venueId !== venueId) {
        return finish(
          404,
          createProblemDetails(404, "Hold Not Found", "Hold not found.", "about:blank", undefined, {
            code: "HOLD_NOT_FOUND",
          })
        );
      }
      if (hold.sessionId !== parsed.data.sessionId) {
        return finish(
          403,
          createProblemDetails(
            403,
            "Forbidden",
            "Hold session does not match.",
            "about:blank",
            undefined,
            { code: "HOLD_SESSION_MISMATCH" }
          )
        );
      }
      if (new Date(hold.expiresAt).getTime() <= Date.now()) {
        return finish(
          410,
          createProblemDetails(
            410,
            "Hold Expired",
            "That reservation hold has expired. Please preview and hold a new time.",
            "about:blank",
            undefined,
            { code: "HOLD_EXPIRED" }
          )
        );
      }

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

      const depositRequired = await rebookRequiresDeposit(venueId, {
        guestEmail: guest.email ?? null,
        guestPhone: guest.phone ?? null,
      });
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

      // Attach dietary preferences ONLY when the guest explicitly granted `shareDietary`.
      const dietaryRestrictions =
        token.shareDietary && Array.isArray(guest.dietaryRestrictions)
          ? guest.dietaryRestrictions.filter(
              (item): item is string => typeof item === "string" && item.trim().length > 0
            )
          : [];
      const dietaryLine =
        dietaryRestrictions.length > 0
          ? `Dietary restrictions: ${dietaryRestrictions.join(", ")}`
          : null;
      const mergedNotes =
        [parsed.data.notes?.trim(), dietaryLine].filter(Boolean).join("\n") || undefined;

      const result = await fastify.transitions.confirmHold(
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

      if (!result.success) {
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
    config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
    handler: confirmHoldHandler as never,
  });

  // POST /api/v1/internal/guest-agent/reservations/:id/preview
  const previewEndpoint = guestAgentInternalEndpoints.previewReservation;
  const previewHandler = async (
    request: FastifyRequest<EndpointRouteGeneric<typeof previewEndpoint>>,
    reply: FastifyReply
  ) =>
    withInternalGuestAgent(request, reply, async ({ venueId, guestId, token, mandate }) => {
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

      if (TERMINAL_STATUSES.has(reservation.status)) {
        await recordAuditSafe(venueId, token.id, "modify_or_cancel_reservation", 409);
        return auth.sendProblem(
          reply,
          409,
          "Reservation Closed",
          `Reservation cannot be changed from status ${reservation.status}.`,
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

        const [deposit, policy] = await Promise.all([
          depositService.getByReservationId(reservation.id),
          venueService.getPolicyById(venueId),
        ]);
        const fee = evaluateCancellationFee(
          deposit && policy?.freeCancellationHours != null
            ? {
                depositAmountCents: deposit.amountCents,
                freeCancellationHours: policy.freeCancellationHours,
                lateCancellationFeePercent: policy.lateCancellationFeePercent ?? null,
                noShowFeePercent: policy.noShowFeePercent ?? null,
              }
            : null,
          new Date(reservation.startTime),
          new Date()
        );

        await recordAuditSafe(venueId, token.id, "modify_or_cancel_reservation", 200);
        return reply.code(200).send({
          data: {
            action: "cancel",
            reservation: projectReservation(reservation, deposit?.status ?? null),
            cancellationFee: {
              feeType: fee.feeType,
              feeAmountCents: fee.feeAmountCents,
              refundAmountCents: fee.refundAmountCents,
              depositAction: fee.depositAction,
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

      await recordAuditSafe(venueId, token.id, "modify_or_cancel_reservation", 200);
      return reply.code(200).send({
        data: {
          action: "modify",
          reservation: projectReservation(reservation),
          proposedChanges: {
            ...(parsed.data.partySize !== undefined ? { partySize: parsed.data.partySize } : {}),
            ...(parsed.data.notes !== undefined ? { notes: parsed.data.notes } : {}),
            ...(parsed.data.occasion !== undefined ? { occasion: parsed.data.occasion } : {}),
            ...(parsed.data.seatingPreference !== undefined
              ? { seatingPreference: parsed.data.seatingPreference }
              : {}),
            ...(parsed.data.holdId !== undefined ? { holdId: parsed.data.holdId } : {}),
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
    config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
    handler: previewHandler as never,
  });

  // POST /api/v1/internal/guest-agent/reservations/:id/modify-or-cancel
  const modifyOrCancelEndpoint = guestAgentInternalEndpoints.modifyOrCancelReservation;
  const modifyOrCancelHandler = async (
    request: FastifyRequest<EndpointRouteGeneric<typeof modifyOrCancelEndpoint>>,
    reply: FastifyReply
  ) =>
    withInternalGuestAgent(request, reply, async ({ venueId, guestId, token, mandate }) => {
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

      if (TERMINAL_STATUSES.has(reservation.status)) {
        return finish(
          409,
          createProblemDetails(
            409,
            "Reservation Closed",
            `Reservation cannot be changed from status ${reservation.status}.`,
            "about:blank",
            undefined,
            { code: "RESERVATION_CLOSED" }
          )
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

      const hold =
        parsed.data.holdId && parsed.data.sessionId
          ? { holdId: parsed.data.holdId, sessionId: parsed.data.sessionId }
          : undefined;

      const result = await fastify.transitions.modifyByGuest(
        reservation,
        {
          ...(parsed.data.partySize !== undefined ? { partySize: parsed.data.partySize } : {}),
          ...(parsed.data.notes !== undefined ? { specialRequests: parsed.data.notes } : {}),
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
    config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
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

      const dateCheck = validateDateString(parsed.data.date);
      if (!dateCheck.valid) {
        await recordAuditSafe(venueId, token.id, "join_slot_alert", 400);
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
        await recordAuditSafe(venueId, token.id, "join_slot_alert", 400);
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
        await recordAuditSafe(venueId, token.id, "join_slot_alert", 403);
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
        await recordAuditSafe(venueId, token.id, "join_slot_alert", 404);
        return auth.sendProblem(reply, 404, "Not Found", "Guest not found.");
      }
      if (!guest.email && !guest.phone) {
        await recordAuditSafe(venueId, token.id, "join_slot_alert", 400);
        return auth.sendProblem(
          reply,
          400,
          "Contact Required",
          "Your guest profile needs an email or phone number to receive slot alerts.",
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
        await recordAuditSafe(venueId, token.id, "join_slot_alert", status);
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
      await recordAuditSafe(venueId, token.id, "join_slot_alert", status);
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
    config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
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
    config: { rateLimit: { max: 120, timeWindow: "1 minute" } },
    handler: auditHandler as never,
  });
}
