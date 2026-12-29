import type { FastifyBaseLogger } from "fastify";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  GUEST_AGENT_AUDIT_PATH,
  GUEST_AGENT_HOLDS_CONFIRM_PATH,
  GUEST_AGENT_HOLDS_PATH,
  GUEST_AGENT_RESERVATION_MODIFY_OR_CANCEL_PATH,
  GUEST_AGENT_RESERVATION_PREVIEW_PATH,
  GUEST_AGENT_SLOT_ALERTS_PATH,
  GUEST_AGENT_TOKEN_SERVICE_HEADER,
  OccasionSchema,
  SeatingPreferenceSchema,
  isRealServiceDate,
  type GuestAgentConfirmHoldResponseData,
  type GuestAgentCreateHoldResponseData,
  type GuestAgentPreviewReservationResponseData,
  type GuestAgentReservationProjection,
  type GuestAgentSlotAlertResponseData,
  type VerifiedGuestAgentToken,
} from "@mbe/types";
import { signConfirm, verifyConfirm } from "./mcp-confirm.js";
import { defaultFetchPublicConfig, localTimes } from "./guest-mcp-read-tools.js";
import { priceText, withPriceTexts } from "./gen-tool-support.js";
import { startMcpCall } from "./mcp-call-log.js";
import { mcpResult, mcpToolTitle } from "./mcp-result.js";
import { agentApiOrigin } from "./venue-access.js";

/**
 * Guest-scoped MCP write tools registered on the guest MCP endpoint (#13693).
 *
 * Security invariants:
 * - Two-step preview -> signed `confirmNonce` (HMAC-SHA256 keyed by the
 *   presented bearer `mbe_gat_` token) for booking, modify/cancel and slot-alert writes.
 * - `confirmNonce` is single-use: `services/reservations` claims `verdict.nonce`
 *   in `guest_agent_audit` (unique constraint on `confirm_nonce`).
 * - Caller-supplied `venueId`/`guestId` are rejected by `.strict()` schemas;
 *   every request to `services/reservations` carries the verified `mbe_gat_`
 *   bearer token plus `x-internal-service-token`.
 * - Every write attempt (allowed or refused) records a non-PII `GuestAgentAudit` row.
 */
export const GUEST_MCP_WRITE_TOOL_NAMES = [
  "preview_and_hold",
  "confirm_booking",
  "modify_or_cancel_reservation",
  "join_slot_alert",
] as const;

export type GuestMcpWriteToolName = (typeof GUEST_MCP_WRITE_TOOL_NAMES)[number];

type SlotAlertInput = {
  readonly date: string;
  readonly windowStartMin: number;
  readonly windowEndMin: number;
  readonly partySize: number;
};

const WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
} as const;

const UPSTREAM_TIMEOUT_MS = 10_000;
const MAX_PARTY_INPUT = 100;

export type InternalResult<T> =
  | { readonly ok: true; readonly status: number; readonly data: T }
  | {
      readonly ok: false;
      readonly status: number;
      readonly code?: string;
      readonly error: string;
      /** Hosted PaymentElement checkout for a deposit (#13694); card data never travels here. */
      readonly checkoutUrl?: string;
    };

export interface GuestMcpWriteClient {
  createHold(
    bearerToken: string,
    input: {
      date: string;
      time: string;
      partySize: number;
      tableId?: string;
      combinationId?: string;
      sectionId?: string;
      experienceId?: string;
      acceptedDeparture?: string;
      holdDurationMinutes?: number;
    }
  ): Promise<InternalResult<GuestAgentCreateHoldResponseData>>;
  confirmHold(
    bearerToken: string,
    input: {
      holdId: string;
      sessionId: string;
      confirmNonce: string;
      notes?: string;
      occasion?: z.infer<typeof OccasionSchema>;
      seatingPreference?: z.infer<typeof SeatingPreferenceSchema>;
    }
  ): Promise<InternalResult<GuestAgentConfirmHoldResponseData>>;
  previewReservation(
    bearerToken: string,
    reservationId: string,
    input: {
      action: "cancel" | "modify";
      partySize?: number;
      notes?: string;
      occasion?: z.infer<typeof OccasionSchema>;
      seatingPreference?: z.infer<typeof SeatingPreferenceSchema>;
      holdId?: string;
      sessionId?: string;
    }
  ): Promise<InternalResult<GuestAgentPreviewReservationResponseData>>;
  modifyOrCancelReservation(
    bearerToken: string,
    reservationId: string,
    input: {
      action: "cancel" | "modify";
      confirmNonce: string;
      reason?: string;
      note?: string;
      partySize?: number;
      notes?: string;
      occasion?: z.infer<typeof OccasionSchema>;
      seatingPreference?: z.infer<typeof SeatingPreferenceSchema>;
      holdId?: string;
      sessionId?: string;
    }
  ): Promise<
    InternalResult<{ action: "cancel" | "modify"; reservation: GuestAgentReservationProjection }>
  >;
  createSlotAlert(
    bearerToken: string,
    input: {
      date: string;
      windowStartMin: number;
      windowEndMin: number;
      partySize: number;
      confirmNonce: string;
    }
  ): Promise<InternalResult<GuestAgentSlotAlertResponseData>>;
  recordAudit(
    bearerToken: string,
    input: { tool: GuestMcpWriteToolName; statusCode: number }
  ): Promise<void>;
}

export interface GuestMcpWriteDeps {
  readonly client?: GuestMcpWriteClient;
  readonly now?: () => number;
  readonly venueTimeZone?: (venueSlug: string) => Promise<string | null>;
}

export interface RegisterGuestWriteToolsContext {
  readonly token: VerifiedGuestAgentToken;
  readonly bearerToken: string;
  readonly log: FastifyBaseLogger;
  readonly deps?: GuestMcpWriteDeps;
}

async function callInternalJson<T>(
  bearerToken: string,
  path: string,
  body: unknown
): Promise<InternalResult<T>> {
  const serviceToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
  if (!serviceToken) {
    return {
      ok: false,
      status: 503,
      code: "NOT_AVAILABLE",
      error: "This action isn't available right now.",
    };
  }
  const url = `${agentApiOrigin(process.env.API_BASE_URL)}${path}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${bearerToken}`,
        [GUEST_AGENT_TOKEN_SERVICE_HEADER]: serviceToken,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, status: 503, error: "Couldn't reach the reservations service right now." };
  }

  if (response.status === 204) {
    return { ok: true, status: 204, data: undefined as T };
  }

  let json: Record<string, unknown> | null;
  try {
    json = (await response.json()) as Record<string, unknown>;
  } catch {
    json = null;
  }

  if (!response.ok) {
    const code = typeof json?.code === "string" ? json.code : undefined;
    const detail =
      typeof json?.detail === "string"
        ? json.detail
        : typeof json?.title === "string"
          ? json.title
          : "Request could not be completed.";
    const checkoutUrl =
      typeof json?.checkoutUrl === "string" && json.checkoutUrl.startsWith("https://")
        ? json.checkoutUrl
        : undefined;
    return {
      ok: false,
      status: response.status,
      ...(code ? { code } : {}),
      error: detail,
      ...(checkoutUrl ? { checkoutUrl } : {}),
    };
  }

  const data = json && "data" in json ? (json.data as T) : (json as T);
  return { ok: true, status: response.status, data };
}

const defaultGuestMcpWriteClient: GuestMcpWriteClient = {
  createHold: (bearerToken, input) =>
    callInternalJson<GuestAgentCreateHoldResponseData>(bearerToken, GUEST_AGENT_HOLDS_PATH, input),
  confirmHold: (bearerToken, input) =>
    callInternalJson<GuestAgentConfirmHoldResponseData>(
      bearerToken,
      GUEST_AGENT_HOLDS_CONFIRM_PATH,
      input
    ),
  previewReservation: (bearerToken, reservationId, input) =>
    callInternalJson<GuestAgentPreviewReservationResponseData>(
      bearerToken,
      GUEST_AGENT_RESERVATION_PREVIEW_PATH.replace(":id", encodeURIComponent(reservationId)),
      input
    ),
  modifyOrCancelReservation: (bearerToken, reservationId, input) =>
    callInternalJson<{ action: "cancel" | "modify"; reservation: GuestAgentReservationProjection }>(
      bearerToken,
      GUEST_AGENT_RESERVATION_MODIFY_OR_CANCEL_PATH.replace(
        ":id",
        encodeURIComponent(reservationId)
      ),
      input
    ),
  createSlotAlert: (bearerToken, input) =>
    callInternalJson<GuestAgentSlotAlertResponseData>(
      bearerToken,
      GUEST_AGENT_SLOT_ALERTS_PATH,
      input
    ),
  async recordAudit(bearerToken, input) {
    await callInternalJson<void>(bearerToken, GUEST_AGENT_AUDIT_PATH, input).catch(() => undefined);
  },
};

const PREVIEW_AND_HOLD_INPUT_SCHEMA = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD"),
    time: z.string().min(1),
    partySize: z.number().int().min(1).max(MAX_PARTY_INPUT),
    tableId: z.string().min(1).max(64).optional(),
    combinationId: z.string().min(1).max(64).optional(),
    sectionId: z.string().min(1).max(64).optional(),
    experienceId: z.string().min(1).max(64).optional(),
    acceptedDeparture: z.string().min(1).optional(),
    notes: z.string().max(500).optional(),
    occasion: OccasionSchema.optional(),
    seatingPreference: SeatingPreferenceSchema.optional(),
  })
  .strict();

const CONFIRM_BOOKING_INPUT_SCHEMA = z
  .object({
    confirmNonce: z.string().min(1).max(4096),
  })
  .strict();

const MODIFY_OR_CANCEL_INPUT_SCHEMA = z
  .object({
    reservationId: z.string().min(1).max(64),
    action: z.enum(["cancel", "modify"]),
    reason: z.string().max(200).optional(),
    note: z.string().max(500).optional(),
    partySize: z.number().int().min(1).max(MAX_PARTY_INPUT).optional(),
    notes: z.string().max(500).optional(),
    occasion: OccasionSchema.optional(),
    seatingPreference: SeatingPreferenceSchema.optional(),
    holdNonce: z.string().min(1).max(4096).optional(),
    confirmNonce: z.string().min(1).max(4096).optional(),
  })
  .strict();

const JOIN_SLOT_ALERT_INPUT_SCHEMA = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD"),
    windowStartMin: z.number().int().min(0).max(1439),
    windowEndMin: z.number().int().min(1).max(1440),
    partySize: z.number().int().min(1).max(MAX_PARTY_INPUT),
    confirmNonce: z.string().min(1).max(4096).optional(),
  })
  .strict();

/**
 * A confirm that failed with no answer from our own service (a timeout, a gateway error) may
 * still have been saved. Told that it failed, a guest books a second table (#14601).
 */
const confirmFailure = (res: { status: number; code?: string; error: string }) =>
  res.status >= 500 && !res.code
    ? {
        status: res.status,
        code: "OUTCOME_UNKNOWN",
        error:
          "This may or may not have gone through. Check the guest's reservations with list_my_reservations before trying again.",
      }
    : { status: res.status, ...(res.code ? { code: res.code } : {}), error: res.error };

const CONFIRM_NEXT_STEP =
  "Show the guest this preview (including any deposit or cancellation fee) and ask them to confirm. Only after they agree, call the confirming tool with the exact confirmNonce. Never confirm on your own.";

/** Added when the table has an upgrade fee: the guest agrees to it before booking (#14805). */
const UPGRADE_FEE_STEP =
  "Tell the guest that upgradeFee is charged to their card when they dine, and that the rest of the deposit is then released.";

const refuseWithAudit = async (
  client: GuestMcpWriteClient,
  bearerToken: string,
  tool: GuestMcpWriteToolName,
  status: number,
  code: string,
  error: string
) => {
  await client.recordAudit(bearerToken, { tool, statusCode: status });
  return mcpResult({ status, code, error, nothingChanged: true }, true);
};

const defaultVenueTimeZone = async (venueSlug: string): Promise<string | null> => {
  const config = await defaultFetchPublicConfig(venueSlug).catch(() => null);
  return config?.ianaTimezone ?? null;
};

/** `booking` with its times on the venue's clock added, or unchanged when it carries none. */
const withLocalTimes = <T extends { readonly startTime?: string; readonly endTime?: string }>(
  booking: T,
  timeZone: string | null
) => {
  const { startTime, endTime } = booking;
  return startTime && endTime
    ? { ...booking, ...localTimes({ startTime, endTime }, timeZone) }
    : booking;
};

/** `en-CA` formats a date as YYYY-MM-DD. */
const dateInTimeZone = (instant: number, timeZone: string): string =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);

/**
 * Registers the 4 guest MCP write tools on `server`, scoped strictly to
 * `ctx.token` (`{ tokenId, venueId, guestId, scopes }`).
 */
export function registerGuestWriteTools(
  server: McpServer,
  ctx: RegisterGuestWriteToolsContext
): void {
  const { token, bearerToken, log } = ctx;
  const client = ctx.deps?.client ?? defaultGuestMcpWriteClient;
  const now = ctx.deps?.now ?? Date.now;
  const readTimeZone = ctx.deps?.venueTimeZone ?? defaultVenueTimeZone;
  // An unreadable zone must never make a change that was saved look failed.
  const venueTimeZone = (venueSlug: string) => readTimeZone(venueSlug).catch(() => null);

  server.registerTool(
    "preview_and_hold",
    {
      title: mcpToolTitle("preview_and_hold"),
      description:
        "Create a timed table hold and return a booking preview with a signed confirmNonce. Enforces the token's maxPartySize and maxDepositCents mandates. " +
        CONFIRM_NEXT_STEP,
      inputSchema: PREVIEW_AND_HOLD_INPUT_SCHEMA,
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      const call = startMcpCall(log, {
        tool: "preview_and_hold",
        tokenId: token.tokenId,
        venueId: token.venueId,
      });

      if (!isRealServiceDate(args.date)) {
        call.end("refused");
        return refuseWithAudit(
          client,
          bearerToken,
          "preview_and_hold",
          400,
          "INVALID_DATE",
          "`date` must be a real calendar date, YYYY-MM-DD."
        );
      }

      // Checked here, not in the input schema: an SDK schema rejection leaves no audit row.
      if (!z.iso.datetime({ offset: true }).safeParse(args.time).success) {
        call.end("refused");
        return refuseWithAudit(
          client,
          bearerToken,
          "preview_and_hold",
          400,
          "INVALID_TIME",
          "`time` must be an ISO 8601 datetime with a zone, for example 2026-12-30T19:00:00Z."
        );
      }

      if (args.partySize > token.scopes.maxPartySize) {
        call.end("refused");
        return refuseWithAudit(
          client,
          bearerToken,
          "preview_and_hold",
          403,
          "PARTY_SIZE_EXCEEDED",
          `Party size ${args.partySize} exceeds this token's mandate limit of ${token.scopes.maxPartySize} guests.`
        );
      }

      const res = await client.createHold(bearerToken, {
        date: args.date,
        time: args.time,
        partySize: args.partySize,
        ...(args.tableId ? { tableId: args.tableId } : {}),
        ...(args.combinationId ? { combinationId: args.combinationId } : {}),
        ...(args.sectionId ? { sectionId: args.sectionId } : {}),
        ...(args.experienceId ? { experienceId: args.experienceId } : {}),
        ...(args.acceptedDeparture ? { acceptedDeparture: args.acceptedDeparture } : {}),
      });

      if (!res.ok) {
        call.end(res.status >= 500 ? "error" : "refused");
        return mcpResult(
          {
            status: res.status,
            ...(res.code ? { code: res.code } : {}),
            error: res.error,
            nothingChanged: true,
          },
          true
        );
      }

      if (res.data.totalDepositCents > token.scopes.maxDepositCents) {
        call.end("refused");
        return refuseWithAudit(
          client,
          bearerToken,
          "preview_and_hold",
          403,
          "DEPOSIT_EXCEEDED",
          `Estimated deposit ${priceText(res.data.totalDepositCents, res.data.currencyCode)} ${res.data.currencyCode} exceeds this token's mandate limit of ${priceText(token.scopes.maxDepositCents, res.data.currencyCode)} ${res.data.currencyCode}.`
        );
      }

      const signed = signConfirm(
        bearerToken,
        {
          tool: "confirm_booking",
          venueId: token.venueId,
          input: {
            guestId: token.guestId,
            holdId: res.data.hold.id,
            sessionId: res.data.sessionId,
            date: res.data.hold.date,
            startTime: res.data.hold.startTime,
            endTime: res.data.hold.endTime,
            partySize: res.data.hold.partySize,
            ...(args.notes !== undefined ? { notes: args.notes } : {}),
            ...(args.occasion !== undefined ? { occasion: args.occasion } : {}),
            ...(args.seatingPreference !== undefined
              ? { seatingPreference: args.seatingPreference }
              : {}),
          },
        },
        now()
      );

      const holdExpiresMs = new Date(res.data.hold.expiresAt).getTime();
      const confirmExpiresAt = Math.min(
        signed.expiresAt,
        Number.isFinite(holdExpiresMs) ? holdExpiresMs : signed.expiresAt
      );

      const timeZone = await venueTimeZone(token.venueSlug);

      call.end("ok");
      return mcpResult({
        status: "preview",
        preview: withPriceTexts(
          {
            holdId: res.data.hold.id,
            date: res.data.hold.date,
            startTime: res.data.hold.startTime,
            endTime: res.data.hold.endTime,
            ...(timeZone ? { ianaTimezone: timeZone } : {}),
            ...localTimes(res.data.hold, timeZone),
            partySize: res.data.hold.partySize,
            holdExpiresAt: res.data.hold.expiresAt,
            estimatedDepositCents: res.data.estimatedDepositCents,
            upgradeFeeCents: res.data.upgradeFeeCents,
            totalDepositCents: res.data.totalDepositCents,
            currencyCode: res.data.currencyCode,
            freeCancellationHours: res.data.freeCancellationHours,
            lateCancellationFeePercent: res.data.lateCancellationFeePercent,
            noShowFeePercent: res.data.noShowFeePercent,
            dietaryWillBeShared: token.scopes.shareDietary,
          },
          res.data.currencyCode
        ),
        confirmNonce: signed.confirmToken,
        expiresAt: new Date(confirmExpiresAt).toISOString(),
        next:
          res.data.upgradeFeeCents > 0
            ? `${UPGRADE_FEE_STEP} ${CONFIRM_NEXT_STEP}`
            : CONFIRM_NEXT_STEP,
      });
    }
  );

  server.registerTool(
    "confirm_booking",
    {
      title: mcpToolTitle("confirm_booking"),
      description:
        "Confirm a held booking using the signed confirmNonce returned by preview_and_hold. If a deposit is due and no saved card can cover it, returns code DEPOSIT_CHECKOUT_REQUIRED with a checkoutUrl: give that link to the guest so they pay and finish the booking in their browser (never ask for card details; the confirmNonce is NOT spent on this refusal, so it may be retried). Records source='guest_agent' and attaches guest dietary preferences only when shareDietary is true.",
      inputSchema: CONFIRM_BOOKING_INPUT_SCHEMA,
      annotations: WRITE_ANNOTATIONS,
    },
    async ({ confirmNonce }) => {
      const call = startMcpCall(log, {
        tool: "confirm_booking",
        tokenId: token.tokenId,
        venueId: token.venueId,
      });

      const verdict = verifyConfirm(
        bearerToken,
        confirmNonce,
        "confirm_booking",
        token.venueId,
        now()
      );
      if (!verdict.ok) {
        call.end("refused");
        return refuseWithAudit(
          client,
          bearerToken,
          "confirm_booking",
          verdict.reason === "expired" ? 410 : 400,
          verdict.reason === "expired" ? "CONFIRM_NONCE_EXPIRED" : "CONFIRM_NONCE_INVALID",
          verdict.reason === "expired"
            ? "That confirmNonce has expired. Please call preview_and_hold again."
            : "That confirmNonce is invalid for this tool and venue. Please call preview_and_hold again."
        );
      }

      const signedInput = verdict.input;
      if (signedInput.guestId !== token.guestId) {
        call.end("refused");
        return refuseWithAudit(
          client,
          bearerToken,
          "confirm_booking",
          403,
          "CONFIRM_NONCE_INVALID",
          "That confirmNonce does not belong to this guest."
        );
      }

      const holdId = typeof signedInput.holdId === "string" ? signedInput.holdId : "";
      const sessionId = typeof signedInput.sessionId === "string" ? signedInput.sessionId : "";
      if (!holdId || !sessionId) {
        call.end("refused");
        return refuseWithAudit(
          client,
          bearerToken,
          "confirm_booking",
          400,
          "CONFIRM_NONCE_INVALID",
          "That confirmNonce is missing hold details."
        );
      }

      const res = await client.confirmHold(bearerToken, {
        holdId,
        sessionId,
        confirmNonce: verdict.nonce,
        ...(typeof signedInput.notes === "string" ? { notes: signedInput.notes } : {}),
        ...(typeof signedInput.occasion === "string"
          ? { occasion: signedInput.occasion as z.infer<typeof OccasionSchema> }
          : {}),
        ...(typeof signedInput.seatingPreference === "string"
          ? {
              seatingPreference: signedInput.seatingPreference as z.infer<
                typeof SeatingPreferenceSchema
              >,
            }
          : {}),
      });

      if (!res.ok) {
        call.end(res.status >= 500 ? "error" : "refused");
        return mcpResult(
          {
            ...confirmFailure(res),
            ...(res.checkoutUrl ? { checkoutUrl: res.checkoutUrl } : {}),
          },
          true
        );
      }

      const timeZone = await venueTimeZone(token.venueSlug);

      call.end("ok");
      return mcpResult({
        status: "confirmed",
        source: "guest_agent",
        ...(timeZone ? { ianaTimezone: timeZone } : {}),
        reservation: withLocalTimes(res.data.reservation, timeZone),
        dietaryShared: res.data.dietaryShared,
        ...(res.data.dietaryRestrictions && res.data.dietaryRestrictions.length > 0
          ? { dietaryRestrictions: res.data.dietaryRestrictions }
          : {}),
      });
    }
  );

  server.registerTool(
    "modify_or_cancel_reservation",
    {
      title: mcpToolTitle("modify_or_cancel_reservation"),
      description:
        "Preview and confirm a modification or cancellation of one of the linked guest's reservations. Enforces allowCancel for cancellations and the token's mandate for slot changes. To change the date, time or party size, first call preview_and_hold for the new slot and pass its confirmNonce here as holdNonce (do not call confirm_booking with it). Two steps: first call without confirmNonce returns the preview (including any cancellation fee) and a signed confirmNonce; second call with confirmNonce executes it.",
      inputSchema: MODIFY_OR_CANCEL_INPUT_SCHEMA,
      annotations: WRITE_ANNOTATIONS,
    },
    async (args) => {
      const call = startMcpCall(log, {
        tool: "modify_or_cancel_reservation",
        tokenId: token.tokenId,
        venueId: token.venueId,
      });

      if (args.confirmNonce !== undefined) {
        const verdict = verifyConfirm(
          bearerToken,
          args.confirmNonce,
          "modify_or_cancel_reservation",
          token.venueId,
          now()
        );
        if (!verdict.ok) {
          call.end("refused");
          return refuseWithAudit(
            client,
            bearerToken,
            "modify_or_cancel_reservation",
            verdict.reason === "expired" ? 410 : 400,
            verdict.reason === "expired" ? "CONFIRM_NONCE_EXPIRED" : "CONFIRM_NONCE_INVALID",
            verdict.reason === "expired"
              ? "That confirmNonce has expired. Start again without confirmNonce."
              : "That confirmNonce is invalid for this tool and venue. Start again without confirmNonce."
          );
        }

        const signed = verdict.input;
        if (signed.guestId !== token.guestId || typeof signed.reservationId !== "string") {
          call.end("refused");
          return refuseWithAudit(
            client,
            bearerToken,
            "modify_or_cancel_reservation",
            403,
            "CONFIRM_NONCE_INVALID",
            "That confirmNonce does not match this guest."
          );
        }

        const action = signed.action === "cancel" ? "cancel" : "modify";
        if (action === "cancel" && !token.scopes.allowCancel) {
          call.end("refused");
          return refuseWithAudit(
            client,
            bearerToken,
            "modify_or_cancel_reservation",
            403,
            "CANCEL_NOT_ALLOWED",
            "This linked token does not permit cancellations (allowCancel is false)."
          );
        }

        const res = await client.modifyOrCancelReservation(bearerToken, signed.reservationId, {
          action,
          confirmNonce: verdict.nonce,
          ...(typeof signed.reason === "string" ? { reason: signed.reason } : {}),
          ...(typeof signed.note === "string" ? { note: signed.note } : {}),
          ...(typeof signed.partySize === "number" ? { partySize: signed.partySize } : {}),
          ...(typeof signed.notes === "string" ? { notes: signed.notes } : {}),
          ...(typeof signed.occasion === "string"
            ? { occasion: signed.occasion as z.infer<typeof OccasionSchema> }
            : {}),
          ...(typeof signed.seatingPreference === "string"
            ? {
                seatingPreference: signed.seatingPreference as z.infer<
                  typeof SeatingPreferenceSchema
                >,
              }
            : {}),
          ...(typeof signed.holdId === "string" ? { holdId: signed.holdId } : {}),
          ...(typeof signed.sessionId === "string" ? { sessionId: signed.sessionId } : {}),
        });

        if (!res.ok) {
          call.end(res.status >= 500 ? "error" : "refused");
          return mcpResult(confirmFailure(res), true);
        }

        const timeZone = await venueTimeZone(token.venueSlug);

        call.end("ok");
        return mcpResult({
          status: action === "cancel" ? "cancelled" : "modified",
          action,
          ...(timeZone ? { ianaTimezone: timeZone } : {}),
          reservation: withLocalTimes(res.data.reservation, timeZone),
        });
      }

      if (args.action === "cancel" && !token.scopes.allowCancel) {
        call.end("refused");
        return refuseWithAudit(
          client,
          bearerToken,
          "modify_or_cancel_reservation",
          403,
          "CANCEL_NOT_ALLOWED",
          "This linked token does not permit cancellations (allowCancel is false)."
        );
      }

      if (
        args.action === "modify" &&
        args.partySize !== undefined &&
        args.partySize > token.scopes.maxPartySize
      ) {
        call.end("refused");
        return refuseWithAudit(
          client,
          bearerToken,
          "modify_or_cancel_reservation",
          403,
          "PARTY_SIZE_EXCEEDED",
          `Party size ${args.partySize} exceeds this token's mandate limit of ${token.scopes.maxPartySize} guests.`
        );
      }

      let held: { holdId: string; sessionId: string } | undefined;
      if (args.action === "modify" && args.holdNonce !== undefined) {
        const verdict = verifyConfirm(
          bearerToken,
          args.holdNonce,
          "confirm_booking",
          token.venueId,
          now()
        );
        const claims = verdict.ok ? verdict.input : {};
        if (
          claims.guestId !== token.guestId ||
          typeof claims.holdId !== "string" ||
          typeof claims.sessionId !== "string"
        ) {
          call.end("refused");
          return refuseWithAudit(
            client,
            bearerToken,
            "modify_or_cancel_reservation",
            400,
            "CONFIRM_NONCE_INVALID",
            "That holdNonce is invalid or expired. Call preview_and_hold for the new slot again."
          );
        }
        held = { holdId: claims.holdId, sessionId: claims.sessionId };
      }

      const preview = await client.previewReservation(bearerToken, args.reservationId, {
        action: args.action,
        ...(args.partySize !== undefined ? { partySize: args.partySize } : {}),
        ...(args.notes !== undefined ? { notes: args.notes } : {}),
        ...(args.occasion !== undefined ? { occasion: args.occasion } : {}),
        ...(args.seatingPreference !== undefined
          ? { seatingPreference: args.seatingPreference }
          : {}),
        ...held,
      });

      if (!preview.ok) {
        call.end(preview.status >= 500 ? "error" : "refused");
        return mcpResult(
          {
            status: preview.status,
            ...(preview.code ? { code: preview.code } : {}),
            error: preview.error,
            nothingChanged: true,
          },
          true
        );
      }

      const signed = signConfirm(
        bearerToken,
        {
          tool: "modify_or_cancel_reservation",
          venueId: token.venueId,
          input: {
            guestId: token.guestId,
            reservationId: args.reservationId,
            action: args.action,
            ...(args.reason !== undefined ? { reason: args.reason } : {}),
            ...(args.note !== undefined ? { note: args.note } : {}),
            ...(args.partySize !== undefined ? { partySize: args.partySize } : {}),
            ...(args.notes !== undefined ? { notes: args.notes } : {}),
            ...(args.occasion !== undefined ? { occasion: args.occasion } : {}),
            ...(args.seatingPreference !== undefined
              ? { seatingPreference: args.seatingPreference }
              : {}),
            ...held,
          },
        },
        now()
      );

      const timeZone = await venueTimeZone(token.venueSlug);
      const { reservation, proposedChanges, cancellationFee: fee } = preview.data;
      const shown = {
        ...preview.data,
        ...(timeZone ? { ianaTimezone: timeZone } : {}),
        reservation: withLocalTimes(reservation, timeZone),
        ...(proposedChanges ? { proposedChanges: withLocalTimes(proposedChanges, timeZone) } : {}),
      };
      call.end("ok");
      return mcpResult({
        status: "preview",
        preview: fee ? withPriceTexts(shown, fee.currencyCode) : shown,
        confirmNonce: signed.confirmToken,
        expiresAt: new Date(signed.expiresAt).toISOString(),
        next: CONFIRM_NEXT_STEP,
      });
    }
  );

  server.registerTool(
    "join_slot_alert",
    {
      title: mcpToolTitle("join_slot_alert"),
      description:
        "Subscribe the linked guest to cancellation backfill alerts for a date and time window when preferred slots are full. Uses the guest's contact info on file and enforces maxPartySize. Two steps: first call without confirmNonce returns the preview and a signed confirmNonce; second call with confirmNonce subscribes. " +
        CONFIRM_NEXT_STEP,
      inputSchema: JOIN_SLOT_ALERT_INPUT_SCHEMA,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      const call = startMcpCall(log, {
        tool: "join_slot_alert",
        tokenId: token.tokenId,
        venueId: token.venueId,
      });

      if (args.confirmNonce !== undefined) {
        const verdict = verifyConfirm(
          bearerToken,
          args.confirmNonce,
          "join_slot_alert",
          token.venueId,
          now()
        );
        if (!verdict.ok || verdict.input.guestId !== token.guestId) {
          const expired = !verdict.ok && verdict.reason === "expired";
          call.end("refused");
          return refuseWithAudit(
            client,
            bearerToken,
            "join_slot_alert",
            expired ? 410 : 400,
            expired ? "CONFIRM_NONCE_EXPIRED" : "CONFIRM_NONCE_INVALID",
            "That confirmNonce is invalid or expired. Start again without confirmNonce."
          );
        }

        // Run exactly what was previewed, not what this call carries.
        const { date, windowStartMin, windowEndMin, partySize } =
          verdict.input as unknown as SlotAlertInput;
        if (partySize > token.scopes.maxPartySize) {
          call.end("refused");
          return refuseWithAudit(
            client,
            bearerToken,
            "join_slot_alert",
            403,
            "PARTY_SIZE_EXCEEDED",
            `Party size ${partySize} exceeds this token's mandate limit of ${token.scopes.maxPartySize} guests.`
          );
        }

        const res = await client.createSlotAlert(bearerToken, {
          date,
          windowStartMin,
          windowEndMin,
          partySize,
          confirmNonce: verdict.nonce,
        });
        if (!res.ok) {
          call.end(res.status >= 500 ? "error" : "refused");
          return mcpResult(
            {
              status: res.status,
              ...(res.code ? { code: res.code } : {}),
              error: res.error,
            },
            true
          );
        }

        call.end("ok");
        return mcpResult({
          status: res.data.deduplicated ? "already_subscribed" : "subscribed",
          alert: res.data,
        });
      }

      if (!isRealServiceDate(args.date)) {
        call.end("refused");
        return refuseWithAudit(
          client,
          bearerToken,
          "join_slot_alert",
          400,
          "INVALID_DATE",
          "`date` must be a real calendar date, YYYY-MM-DD."
        );
      }

      if (args.windowEndMin <= args.windowStartMin) {
        call.end("refused");
        return refuseWithAudit(
          client,
          bearerToken,
          "join_slot_alert",
          400,
          "INVALID_WINDOW",
          "`windowEndMin` must be greater than `windowStartMin`."
        );
      }

      if (args.partySize > token.scopes.maxPartySize) {
        call.end("refused");
        return refuseWithAudit(
          client,
          bearerToken,
          "join_slot_alert",
          403,
          "PARTY_SIZE_EXCEEDED",
          `Party size ${args.partySize} exceeds this token's mandate limit of ${token.scopes.maxPartySize} guests.`
        );
      }

      // Without a time zone the preview goes ahead; the reservations service refuses at confirm.
      const timeZone = await venueTimeZone(token.venueSlug);
      if (timeZone && args.date < dateInTimeZone(now(), timeZone)) {
        call.end("refused");
        return refuseWithAudit(
          client,
          bearerToken,
          "join_slot_alert",
          400,
          "PAST_DATE",
          "Cannot create a slot alert for a past date."
        );
      }

      const slot = {
        date: args.date,
        windowStartMin: args.windowStartMin,
        windowEndMin: args.windowEndMin,
        partySize: args.partySize,
      };
      const signed = signConfirm(
        bearerToken,
        {
          tool: "join_slot_alert",
          venueId: token.venueId,
          input: { guestId: token.guestId, ...slot },
        },
        now()
      );
      await client.recordAudit(bearerToken, { tool: "join_slot_alert", statusCode: 200 });
      call.end("ok");
      return mcpResult({
        status: "preview",
        preview: slot,
        confirmNonce: signed.confirmToken,
        expiresAt: new Date(signed.expiresAt).toISOString(),
        next: CONFIRM_NEXT_STEP,
      });
    }
  );
}
