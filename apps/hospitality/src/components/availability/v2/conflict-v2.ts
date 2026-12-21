import type { SharedBlockTarget } from "@mbe/availability";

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
        message: issue.message ?? "These dates overlap an existing exception.",
      };
    }
    if (issue.code === "block_conflict" && Array.isArray(issue.blockIds)) {
      return {
        kind: "block_conflict",
        blockIds: issue.blockIds,
        ...(issue.sharedTarget ? { sharedTarget: issue.sharedTarget } : {}),
        ...(issue.firstConflictDate ? { firstConflictDate: issue.firstConflictDate } : {}),
        ...(issue.overlapWindow ? { overlapWindow: issue.overlapWindow } : {}),
        message: issue.message ?? "This block overlaps an existing block on the same target.",
      };
    }
    if (issue.code === "cannot_modify_closed_date") {
      return {
        kind: "cannot_modify_closed_date",
        message: issue.message ?? "Cannot modify hours on a closed date.",
      };
    }
  }
  return null;
}

/** Extracts a concise human-readable error message from a V2 API refusal. */
export function describeV2Refusal(error: unknown, fallback: string): string {
  const details = (
    error as { problemDetails?: { detail?: string; issues?: Array<{ message?: string }> } } | null
  )?.problemDetails;
  const issueMessage = details?.issues?.[0]?.message;
  if (issueMessage) return issueMessage;
  if (details?.detail) return details.detail;
  return error instanceof Error ? error.message : fallback;
}
