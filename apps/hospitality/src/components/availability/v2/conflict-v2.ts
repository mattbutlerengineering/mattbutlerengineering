import type { ConfigIssueCodeV2, SharedBlockTarget } from "@mbe/availability";
import type { TFunction } from "i18next";
import { describeApiError } from "../../../lib/describe-api-error.js";

/** Parsed ADR-044 conflict details returned by V2 endpoints on `422 invalid-config`. */
export type V2Conflict =
  | {
      readonly kind: "exception_conflict";
      readonly exceptionIds: readonly [string, string];
      readonly firstConflictDate?: string;
      readonly message: string;
    }
  | {
      readonly kind: "block_conflict";
      readonly blockIds: readonly [string, string];
      readonly sharedTarget?: SharedBlockTarget;
      readonly firstConflictDate?: string;
      readonly overlapWindow?: { readonly from: number; readonly to: number };
      readonly message: string;
    }
  | {
      readonly kind: "cannot_modify_closed_date";
      readonly message: string;
    };

interface RawProblemDetails {
  status?: number;
  code?: string;
  issues?: Array<{
    code?: string;
    message?: string;
    exceptionIds?: [string, string];
    blockIds?: [string, string];
    sharedTarget?: SharedBlockTarget;
    firstConflictDate?: string;
    overlapWindow?: { from: number; to: number };
    limit?: number;
  }>;
}

/** Extracts the first actionable ADR-044 V2 conflict from an API error, or `null`. */
export function parseV2Conflict(error: unknown): V2Conflict | null {
  const details = (error as { problemDetails?: RawProblemDetails } | null)?.problemDetails;
  if (!details || details.code !== "invalid-config" || !Array.isArray(details.issues)) {
    return null;
  }
  for (const issue of details.issues) {
    if (issue.code === "exception_conflict" && Array.isArray(issue.exceptionIds)) {
      return {
        kind: "exception_conflict",
        exceptionIds: issue.exceptionIds,
        ...(issue.firstConflictDate ? { firstConflictDate: issue.firstConflictDate } : {}),
        message: issue.message ?? "",
      };
    }
    if (issue.code === "block_conflict" && Array.isArray(issue.blockIds)) {
      return {
        kind: "block_conflict",
        blockIds: issue.blockIds,
        ...(issue.sharedTarget ? { sharedTarget: issue.sharedTarget } : {}),
        ...(issue.firstConflictDate ? { firstConflictDate: issue.firstConflictDate } : {}),
        ...(issue.overlapWindow ? { overlapWindow: issue.overlapWindow } : {}),
        message: issue.message ?? "",
      };
    }
    if (issue.code === "cannot_modify_closed_date") {
      return {
        kind: "cannot_modify_closed_date",
        message: issue.message ?? "",
      };
    }
  }
  return null;
}

/** Rules a save can break, each with its sentence in `availabilityV2.refusal`. */
const REFUSAL_COPY: Readonly<
  Record<ConfigIssueCodeV2 | "unknown_reference" | "strands_booking" | "cannot_cancel", true>
> = {
  invalid: true,
  no_default_schedule: true,
  multiple_default_schedules: true,
  unknown_schedule: true,
  close_before_open: true,
  last_seating_after_close: true,
  last_seating_before_open: true,
  seating_outside_service: true,
  duplicate_service_weekday: true,
  overlap: true,
  ends_before_start: true,
  window_ends_before_start: true,
  exception_conflict: true,
  cannot_modify_closed_date: true,
  different_hours_empty: true,
  pacing_cap_single_date_only: true,
  pacing_cap_different_hours_only: true,
  block_conflict: true,
  party_range_exceeds_venue_max: true,
  unknown_reference: true,
  strands_booking: true,
  cannot_cancel: true,
};

function hasRefusalCopy(code: string | undefined): code is keyof typeof REFUSAL_COPY {
  return code !== undefined && Object.hasOwn(REFUSAL_COPY, code);
}

/**
 * Why the server refused an availability save, or what every other page says about the failure.
 * `editing`: the save replaces a stored rule. The server refuses it as long as that rule isn't the
 * one the editor opened, so reading the latest is not enough.
 */
export function describeV2Refusal(
  error: unknown,
  t: TFunction,
  { editing = false }: { readonly editing?: boolean } = {}
): string {
  const details = (error as { problemDetails?: RawProblemDetails } | null)?.problemDetails;
  if (details?.code === "version-conflict") {
    return editing
      ? t("availabilityV2.common.ruleChanged")
      : t("availability.close.versionConflict");
  }
  if (details?.code === "stranded-bookings") return t("availabilityV2.refusal.strands_booking");
  const issue = details?.issues?.[0];
  if (issue?.code === "party_range_exceeds_venue_max") {
    // A server that doesn't send the limit apart names it in its own sentence.
    return issue.limit === undefined && issue.message
      ? issue.message
      : t("availabilityV2.refusal.party_range_exceeds_venue_max", { limit: issue.limit });
  }
  if (hasRefusalCopy(issue?.code)) return t(`availabilityV2.refusal.${issue.code}`);
  return issue?.message ?? describeApiError(error, t).detail;
}
