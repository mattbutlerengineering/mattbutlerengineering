/**
 * Recovery Desk chat tools (#13686): load a `RecoveryCase` with its night-of
 * evidence snapshot and venue `remedyPolicy`, fence untrusted guest complaint
 * text with `mcpResult` (ADR-052), draft a strictly grounded reply, and stage a
 * reply + optional refund proposal behind preview-then-confirm (`GenConfirmedRun`
 * idempotency). Never auto-sends outbound email.
 */
import { tool } from "ai";
import type { ToolSet } from "ai";
import { z } from "zod";
import type { FastifyBaseLogger } from "fastify";
import {
  recoveryCaseEndpoints,
  RemedyPolicySchema,
  type CommunicationPreference,
  type RecoveryCase,
  type RecoveryCaseEvidenceSnapshot,
  type RemedyPolicy,
} from "@mbe/types";
import { mcpResult } from "./mcp-result.js";
import {
  NO_VENUE,
  failureLog,
  notExecuted,
  readFailure,
  refusalOf,
  type ApiClient,
} from "./gen-tool-support.js";
import { runWrite } from "./gen-write-outcome.js";

const TERMINAL_CASE_STATUSES: ReadonlySet<string> = new Set(["RESOLVED", "DISMISSED"]);
const DOUBLE_REFUND_BLOCKED_STATUSES: ReadonlySet<string> = new Set(["refunded", "forfeited"]);
const REFUNDABLE_STATUSES: ReadonlySet<string> = new Set(["held", "applied", "partial_refunded"]);
const MAX_REPLY_BODY_CHARS = 2_000;

export interface RecoveryContactPolicyResult {
  readonly emailAllowed: boolean;
  readonly reason: "allowed" | "unsubscribed" | "transactional_only" | "no_email" | "unknown";
  readonly explanation: string;
}

export interface RecoveryRefundEligibility {
  readonly eligible: boolean;
  readonly status: number;
  readonly depositStatus: string | null;
  readonly depositId: string | null;
  readonly amountCents: number | null;
  readonly remainingCents: number | null;
  readonly currency: string | null;
  readonly reason:
    | "eligible_held"
    | "eligible_captured"
    | "no_deposit"
    | "already_refunded"
    | "already_forfeited"
    | "uncollectable"
    | "pending";
  readonly explanation: string;
}

/**
 * Mirrors `services/reservations/src/services/contact-policy.ts` consent rules
 * for recovery/outreach email (services/agent cannot import reservations directly).
 */
export function evaluateRecoveryContactPolicy(
  guest: {
    readonly email?: string | null;
    readonly unsubscribed?: boolean | null;
    readonly communicationPreference?: CommunicationPreference | null;
  } | null
): RecoveryContactPolicyResult {
  if (!guest) {
    return {
      emailAllowed: false,
      reason: "unknown",
      explanation:
        "No guest profile is linked to this recovery case, so outbound email is blocked. Review the draft and follow up manually.",
    };
  }
  if (guest.unsubscribed === true) {
    return {
      emailAllowed: false,
      reason: "unsubscribed",
      explanation:
        "Blocked: this guest has unsubscribed from outreach emails. Do not send outbound email; review the draft for manual phone or in-person follow-up if appropriate.",
    };
  }
  if (guest.communicationPreference === "transactional_only") {
    return {
      emailAllowed: false,
      reason: "transactional_only",
      explanation:
        "Blocked: this guest's communication preference is transactional_only. Do not send outbound email; review the draft for manual follow-up if appropriate.",
    };
  }
  if (!guest.email || guest.email.trim() === "") {
    return {
      emailAllowed: false,
      reason: "no_email",
      explanation:
        "Blocked: this guest has no email address on file. Review the draft for manual follow-up.",
    };
  }
  return {
    emailAllowed: true,
    reason: "allowed",
    explanation:
      "Outbound email is permitted by contact policy, but drafts are never auto-sent. Review and confirm before sending.",
  };
}

/** Evaluates whether a deposit can be refunded without risking a double-refund. */
export function evaluateRecoveryRefundEligibility(
  snapshotDeposit: RecoveryCaseEvidenceSnapshot["deposit"],
  liveDeposit?: {
    readonly status: string;
    readonly amountCents: number;
    readonly currency: string;
    readonly refundAmountCents?: number | null;
    readonly postCaptureRefundCents?: number | null;
  } | null
): RecoveryRefundEligibility {
  const effectiveStatus = liveDeposit?.status ?? snapshotDeposit?.status ?? null;
  if (!snapshotDeposit && !liveDeposit) {
    return {
      eligible: false,
      status: 200,
      depositStatus: null,
      depositId: null,
      amountCents: null,
      remainingCents: null,
      currency: null,
      reason: "no_deposit",
      explanation: "This reservation has no deposit on file.",
    };
  }

  const amountCents = liveDeposit?.amountCents ?? snapshotDeposit?.amountCents ?? 0;
  const currency = liveDeposit?.currency ?? snapshotDeposit?.currency ?? null;
  const depositId = snapshotDeposit?.id ?? null;
  const refundedSoFar =
    (liveDeposit?.refundAmountCents ?? snapshotDeposit?.refundAmountCents ?? 0) +
    (liveDeposit?.postCaptureRefundCents ?? snapshotDeposit?.postCaptureRefundCents ?? 0);
  const remainingCents = Math.max(0, amountCents - refundedSoFar);

  if (effectiveStatus === "refunded") {
    return {
      eligible: false,
      status: 409,
      depositStatus: effectiveStatus,
      depositId,
      amountCents,
      remainingCents: 0,
      currency,
      reason: "already_refunded",
      explanation:
        "Refused (409 Conflict): this deposit has already been refunded. No second refund will be issued.",
    };
  }

  if (effectiveStatus === "forfeited") {
    return {
      eligible: false,
      status: 409,
      depositStatus: effectiveStatus,
      depositId,
      amountCents,
      remainingCents: 0,
      currency,
      reason: "already_forfeited",
      explanation:
        "Refused (409 Conflict): this deposit has already been forfeited. No refund can be issued here.",
    };
  }

  if (effectiveStatus === "uncollectable") {
    return {
      eligible: false,
      status: 409,
      depositStatus: effectiveStatus,
      depositId,
      amountCents,
      remainingCents: 0,
      currency,
      reason: "uncollectable",
      explanation: "No refund needed: this deposit was marked uncollectable and never captured.",
    };
  }

  if (effectiveStatus === "held") {
    return {
      eligible: true,
      status: 200,
      depositStatus: effectiveStatus,
      depositId,
      amountCents,
      remainingCents,
      currency,
      reason: "eligible_held",
      explanation: "Deposit authorization is held and eligible for a confirmed full release.",
    };
  }

  if (effectiveStatus && REFUNDABLE_STATUSES.has(effectiveStatus)) {
    return {
      eligible: remainingCents > 0,
      status: remainingCents > 0 ? 200 : 409,
      depositStatus: effectiveStatus,
      depositId,
      amountCents,
      remainingCents,
      currency,
      reason: remainingCents > 0 ? "eligible_captured" : "already_refunded",
      explanation:
        remainingCents > 0
          ? "Deposit has refundable balance remaining. Partial or post-capture refunds are recorded as proposals for operator confirmation."
          : "Refused (409 Conflict): no refundable balance remains on this deposit.",
    };
  }

  return {
    eligible: false,
    status: 409,
    depositStatus: effectiveStatus,
    depositId,
    amountCents,
    remainingCents,
    currency,
    reason: "pending",
    explanation: `Deposit is in '${effectiveStatus ?? "unknown"}' state and cannot be refunded now.`,
  };
}

function formatCents(amountCents: number, currency: string | null): string {
  const code = (currency ?? "USD").toUpperCase();
  return `${code} ${(amountCents / 100).toFixed(2)}`;
}

/** Parses `Venue.settings.remedyPolicy` safely; fails closed to `{}` when absent/invalid. */
function parseRemedyPolicy(settings: unknown): RemedyPolicy {
  if (typeof settings !== "object" || settings === null || Array.isArray(settings)) {
    return {};
  }
  const raw = (settings as Record<string, unknown>)["remedyPolicy"];
  const parsed = RemedyPolicySchema.safeParse(raw);
  return parsed.success ? parsed.data : {};
}

/**
 * Deterministic factual reply grounded strictly in `evidenceSnapshot` and
 * `remedyPolicy`. Quotes only recorded facts and venue policy — never invents
 * concessions or copies raw untrusted guest complaint text as instructions.
 */
export function buildGroundedRecoveryDraft(input: {
  readonly recoveryCase: RecoveryCase;
  readonly remedyPolicy: RemedyPolicy;
  readonly contactPolicy: RecoveryContactPolicyResult;
  readonly refundEligibility: RecoveryRefundEligibility;
}): string {
  const { recoveryCase, remedyPolicy, contactPolicy, refundEligibility } = input;
  const { timing, reservation, deposit, feedback } = recoveryCase.evidenceSnapshot;
  const lines: string[] = [
    "Thank you for sharing feedback about your visit. We reviewed the record from your reservation:",
  ];

  if (reservation) {
    lines.push(
      `- Reservation on ${reservation.date} for a party of ${reservation.partySize} (status: ${reservation.status}).`
    );
  }

  const seatedDelay = timing?.seatedDelayMinutes ?? null;
  const lateThreshold = remedyPolicy.lateSeatingThresholdMinutes;
  if (seatedDelay !== null) {
    lines.push(`- Recorded seating delta vs scheduled time: ${seatedDelay} minutes.`);
    if (
      lateThreshold !== undefined &&
      seatedDelay >= lateThreshold &&
      remedyPolicy.lateSeatingRemedy
    ) {
      lines.push(
        `- Under our late seating policy (${lateThreshold}+ min delay): ${remedyPolicy.lateSeatingRemedy}`
      );
    }
  }

  if (deposit) {
    lines.push(
      `- Recorded deposit status: ${deposit.status} (${formatCents(deposit.amountCents, deposit.currency)}).`
    );
    if (remedyPolicy.depositDisputeRemedy && refundEligibility.eligible) {
      lines.push(`- Under our deposit dispute policy: ${remedyPolicy.depositDisputeRemedy}`);
    }
  }

  if (feedback) {
    lines.push(`- Recorded feedback rating: ${feedback.rating}/5.`);
  }

  if (remedyPolicy.generalRemedy) {
    lines.push(`- Policy remedy: ${remedyPolicy.generalRemedy}`);
  }

  if (remedyPolicy.toneGuidelines) {
    lines.push(`(Tone guideline for operator review: ${remedyPolicy.toneGuidelines})`);
  }

  if (!contactPolicy.emailAllowed) {
    lines.push(`(Outbound email blocked: ${contactPolicy.explanation})`);
  }

  return lines.join("\n");
}

/**
 * Strips raw Stripe identifiers and PII, keeping only the factual audit fields
 * needed to ground a reply.
 */
function sanitizeEvidenceForModel(snapshot: RecoveryCaseEvidenceSnapshot) {
  return {
    version: snapshot.version,
    assembledAt: snapshot.assembledAt,
    reservation: snapshot.reservation
      ? {
          id: snapshot.reservation.id,
          date: snapshot.reservation.date,
          startTime: snapshot.reservation.startTime,
          endTime: snapshot.reservation.endTime,
          partySize: snapshot.reservation.partySize,
          status: snapshot.reservation.status,
          tableName: snapshot.reservation.tableName,
          cancellationReason: snapshot.reservation.cancellationReason,
          overrideReason: snapshot.reservation.overrideReason,
          overrideLimits: snapshot.reservation.overrideLimits,
        }
      : null,
    timing: snapshot.timing,
    waitlistCount: snapshot.waitlistEntries.length,
    reservationEventCount: snapshot.reservationEvents.length,
    tableEventCount: snapshot.tableEvents.length,
    deposit: snapshot.deposit
      ? {
          amountCents: snapshot.deposit.amountCents,
          currency: snapshot.deposit.currency,
          status: snapshot.deposit.status,
          forfeitOrigin: snapshot.deposit.forfeitOrigin,
          feeAmountCents: snapshot.deposit.feeAmountCents,
          refundAmountCents: snapshot.deposit.refundAmountCents,
          postCaptureRefundCents: snapshot.deposit.postCaptureRefundCents,
          heldAt: snapshot.deposit.heldAt,
          appliedAt: snapshot.deposit.appliedAt,
          refundedAt: snapshot.deposit.refundedAt,
          forfeitedAt: snapshot.deposit.forfeitedAt,
          uncollectableAt: snapshot.deposit.uncollectableAt,
        }
      : null,
    feedback: snapshot.feedback
      ? {
          rating: snapshot.feedback.rating,
          tags: snapshot.feedback.tags,
          submittedAt: snapshot.feedback.submittedAt,
        }
      : null,
  };
}

/** Wraps ALL untrusted guest complaint text inside `mcpResult` boundary fences (ADR-052). */
function fenceGuestComplaint(recoveryCase: RecoveryCase): string {
  const untrusted = {
    summary: recoveryCase.summary,
    feedbackComment: recoveryCase.evidenceSnapshot.feedback?.comment ?? null,
    feedbackTags: recoveryCase.evidenceSnapshot.feedback?.tags ?? [],
    cancellationNote: recoveryCase.evidenceSnapshot.reservation?.cancellationNote ?? null,
  };
  return mcpResult(untrusted).content[0]?.text ?? "";
}

async function loadContactPolicy(
  api: ApiClient,
  venueId: string,
  reservationId: string | null
): Promise<RecoveryContactPolicyResult> {
  if (!reservationId) return evaluateRecoveryContactPolicy(null);
  try {
    const reservation = await api.reservations.get(reservationId);
    if (reservation.venueId !== venueId || !reservation.guestId) {
      return evaluateRecoveryContactPolicy(null);
    }
    const guest = await api.guests.get(reservation.guestId);
    if (guest.venueId !== venueId) {
      return evaluateRecoveryContactPolicy(null);
    }
    return evaluateRecoveryContactPolicy({
      email: guest.email,
      unsubscribed: guest.unsubscribed ?? false,
      communicationPreference: guest.communicationPreference ?? null,
    });
  } catch {
    return evaluateRecoveryContactPolicy(null);
  }
}

async function loadLiveDepositStatus(api: ApiClient, reservationId: string | null) {
  if (!reservationId) return null;
  try {
    return await api.deposits.getStatusByReservation(reservationId);
  } catch {
    return null;
  }
}

async function fetchRecoveryCase(
  api: ApiClient,
  venueId: string,
  caseId: string
): Promise<{ recoveryCase: RecoveryCase } | { error: string; refused?: true }> {
  const response = await api.client.call(recoveryCaseEndpoints.get, {
    params: { id: caseId },
    query: { venueId },
  });
  if (response.data.venueId !== venueId) {
    return { refused: true, error: "Recovery case was not found in this venue." };
  }
  return { recoveryCase: response.data };
}

const ProposeRecoveryReplyInputSchema = z.object({
  caseId: z.string().min(1).describe("Recovery case ID"),
  replyBody: z
    .string()
    .trim()
    .min(1)
    .max(MAX_REPLY_BODY_CHARS)
    .describe("Factual draft reply grounded in evidenceSnapshot and remedyPolicy"),
  sendEmail: z
    .boolean()
    .default(false)
    .describe("Whether the operator plans to send this draft by email (never auto-sent)"),
  refundAction: z
    .enum(["none", "partial", "full"])
    .default("none")
    .describe("Optional refund proposal for the linked reservation deposit"),
  refundAmountCents: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("Required when refundAction is 'partial'"),
});

export function createRecoveryTools(
  log: FastifyBaseLogger,
  api: ApiClient,
  { venueId }: { readonly venueId?: string | undefined }
): ToolSet {
  return {
    get_recovery_case: tool({
      description:
        "Load a recovery case with its night-of evidence snapshot, venue remedy policy, contact policy check, refund eligibility, fenced guest complaint text (untrusted data), and a grounded reply draft.",
      inputSchema: z.object({
        caseId: z.string().min(1).describe("Recovery case ID"),
      }),
      execute: async ({ caseId }) => {
        if (!venueId) return NO_VENUE;
        log.info({ venueId, caseId }, "get_recovery_case tool called");
        try {
          const loaded = await fetchRecoveryCase(api, venueId, caseId);
          if ("error" in loaded) return loaded;
          const { recoveryCase } = loaded;
          const [venue, contactPolicy, liveDeposit] = await Promise.all([
            api.venues.get(venueId),
            loadContactPolicy(api, venueId, recoveryCase.reservationId),
            loadLiveDepositStatus(api, recoveryCase.reservationId),
          ]);
          const remedyPolicy = parseRemedyPolicy(venue.settings);
          const refundEligibility = evaluateRecoveryRefundEligibility(
            recoveryCase.evidenceSnapshot.deposit,
            liveDeposit
          );
          const groundedDraft = buildGroundedRecoveryDraft({
            recoveryCase,
            remedyPolicy,
            contactPolicy,
            refundEligibility,
          });
          return {
            caseId: recoveryCase.id,
            status: recoveryCase.status,
            source: recoveryCase.source,
            reservationId: recoveryCase.reservationId,
            evidence: sanitizeEvidenceForModel(recoveryCase.evidenceSnapshot),
            remedyPolicy,
            contactPolicy,
            refundEligibility,
            fencedComplaint: fenceGuestComplaint(recoveryCase),
            groundedDraft,
            autoSent: false,
          };
        } catch (err) {
          log.error({ ...failureLog(err), venueId, caseId }, "get_recovery_case failed");
          return readFailure(err, "the recovery case");
        }
      },
    }),

    propose_recovery_reply: tool({
      description:
        "Stage a factual recovery reply draft and optional refund proposal on a recovery case. Requires confirmation (preview-then-confirm), never auto-sends outbound email, enforces contact policy, and refuses double-refunds with 409.",
      inputSchema: ProposeRecoveryReplyInputSchema,
      execute: async ({ caseId, replyBody, sendEmail, refundAction, refundAmountCents }) =>
        runWrite(
          {
            action: "stage the recovery reply",
            onError: (err) =>
              log.error({ ...failureLog(err), venueId, caseId }, "propose_recovery_reply failed"),
          },
          async (steps) => {
            if (!venueId) return NO_VENUE;
            log.info(
              { venueId, caseId, sendEmail, refundAction },
              "propose_recovery_reply tool called"
            );

            let recoveryCase: RecoveryCase;
            try {
              const loaded = await fetchRecoveryCase(api, venueId, caseId);
              if ("error" in loaded) return notExecuted(loaded);
              recoveryCase = loaded.recoveryCase;
            } catch (err) {
              const refusal = refusalOf(err);
              if (refusal) {
                return notExecuted({
                  refused: true,
                  status: refusal.status,
                  error: refusal.detail,
                });
              }
              return notExecuted({
                error: "Couldn't load the recovery case right now. Nothing was changed.",
              });
            }

            if (TERMINAL_CASE_STATUSES.has(recoveryCase.status)) {
              return notExecuted({
                refused: true,
                status: 409,
                error: `Recovery case is already ${recoveryCase.status}. Nothing was changed.`,
              });
            }

            const [contactPolicy, liveDeposit] = await Promise.all([
              loadContactPolicy(api, venueId, recoveryCase.reservationId),
              loadLiveDepositStatus(api, recoveryCase.reservationId),
            ]);

            if (sendEmail && !contactPolicy.emailAllowed) {
              return notExecuted({
                refused: true,
                blockedByContactPolicy: true,
                reason: contactPolicy.reason,
                error: contactPolicy.explanation,
                autoSent: false,
              });
            }

            const eligibility = evaluateRecoveryRefundEligibility(
              recoveryCase.evidenceSnapshot.deposit,
              liveDeposit
            );

            let refundOutcome: "none" | "refunded" | "partial_proposal_saved" = "none";
            let manualRefundRequired = false;

            if (refundAction !== "none") {
              if (
                eligibility.depositStatus &&
                DOUBLE_REFUND_BLOCKED_STATUSES.has(eligibility.depositStatus)
              ) {
                return notExecuted({
                  refused: true,
                  status: 409,
                  reason: eligibility.reason,
                  error: eligibility.explanation,
                  autoSent: false,
                });
              }
              if (!eligibility.eligible) {
                return notExecuted({
                  refused: true,
                  status: eligibility.status,
                  reason: eligibility.reason,
                  error: eligibility.explanation,
                  autoSent: false,
                });
              }

              if (refundAction === "partial") {
                if (
                  refundAmountCents === undefined ||
                  !Number.isInteger(refundAmountCents) ||
                  refundAmountCents <= 0 ||
                  eligibility.remainingCents === null ||
                  refundAmountCents > eligibility.remainingCents
                ) {
                  return notExecuted({
                    refused: true,
                    status: 400,
                    error: `Partial refund amount must be between 1 and ${eligibility.remainingCents ?? 0} cents.`,
                    autoSent: false,
                  });
                }
                refundOutcome = "partial_proposal_saved";
                manualRefundRequired = true;
              } else {
                // Full refund: only direct release when authorization is still `held`.
                if (eligibility.depositStatus !== "held" || !eligibility.depositId) {
                  return notExecuted({
                    refused: true,
                    status: 409,
                    error:
                      "Full automated release is only available for a held deposit. Record a partial proposal or finish the refund on the Timeline page.",
                    autoSent: false,
                  });
                }
                steps.sending("get_recovery_case");
                await api.deposits.refund(eligibility.depositId);
                refundOutcome = "refunded";
                steps.saved("Releasing the deposit", {});
              }
            }

            const noteParts = [replyBody];
            if (refundOutcome === "refunded") {
              noteParts.push(
                `[Refund issued: full (${formatCents(eligibility.amountCents ?? 0, eligibility.currency)})]`
              );
            } else if (refundOutcome === "partial_proposal_saved" && refundAmountCents) {
              noteParts.push(
                `[Partial refund proposed: ${formatCents(refundAmountCents, eligibility.currency)} — operator completion required on Timeline]`
              );
            }
            const emailStatus = sendEmail ? "ready_for_operator_send" : "draft_only";
            noteParts.push(`[Email status: ${emailStatus}; never auto-sent]`);

            steps.sending("get_recovery_case");
            const updated = await api.client.call(recoveryCaseEndpoints.update, {
              params: { id: caseId },
              query: { venueId },
              body: {
                status: "DRAFTED",
                resolutionNote: noteParts.join("\n\n"),
              },
            });

            return {
              staged: true,
              autoSent: false,
              caseId: updated.data.id,
              status: updated.data.status,
              emailStatus,
              refundOutcome,
              manualRefundRequired,
              ...(refundOutcome === "partial_proposal_saved" && refundAmountCents
                ? { proposedRefundAmountCents: refundAmountCents }
                : {}),
              note: manualRefundRequired
                ? "Draft saved with partial refund proposal. Complete the partial refund on the Timeline page; no email was sent automatically."
                : "Draft saved on the recovery case. No email was sent automatically.",
            };
          }
        ),
    }),
  };
}
