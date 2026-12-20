import type { ClosureResult, ClosuresResult, ReopenResult } from "@mbe/types";
import type { AvailabilityRefusal } from "./availability-refusal.js";
import type { GivenBackGuests } from "./closure-given-back.js";
import type { ActedVia } from "./reservation-events.js";

export interface ClosureCaller {
  /** Owner, manager or platform admin. Anyone else is a Host. */
  isManager: boolean;
  actorId: string;
  /** Display name snapshotted on the audit row; absent or `null` when the token has none. */
  actorName?: string | null;
  /** `"agent"` when the agent made the call with the staff member's token (#12050). */
  actedVia?: ActedVia | null;
}

/**
 * The work a saved closure owes once its transaction commits (`closure-effects.ts` runs it): SSE
 * and reminder re-timing for its cancels and moves, refund jobs, guest notices. Decided here, from
 * what the save stores on its audit row, so a fresh save, its replay and a retried post-commit
 * step do the same work. Internal to this service: never part of an HTTP answer.
 */
export interface ClosurePostCommit {
  venueId: string;
  ruleId: string;
  /** Outcomes carried in from the series this save replaced: that save told and refunded them. */
  carried: string[];
  /** The save cancelled a booking, so its deposits may be owed back. */
  refunds: boolean;
  /** Guests an edit gave their date back to and chose to tell (#8413), on the removed closure. */
  givenBack: GivenBackGuests | null;
}

/** The reopen notice a reopen owes once it commits (#7523), to the guests the closure cancelled. */
export interface ReopenNotice {
  venueId: string;
  ruleId: string;
  /** A one-date reopen: only the guests on this date. */
  date?: string;
}

export type CreateClosureOutcome =
  | { kind: "saved"; result: ClosureResult; postCommit: ClosurePostCommit | null }
  | Extract<
      AvailabilityRefusal,
      {
        kind:
          | "not_found"
          | "forbidden"
          | "too_long"
          | "version_conflict"
          | "key_reused"
          | "closure_exists"
          | "invalid"
          | "decision_required"
          | "invalid_decision"
          | "move_unavailable";
      }
    >;

export type CreateClosuresOutcome =
  | { kind: "saved"; result: ClosuresResult; postCommit: ClosurePostCommit[] }
  | Exclude<CreateClosureOutcome, { kind: "saved" }>;

export type ReopenOutcome =
  | { kind: "reopened"; result: ReopenResult; notice: ReopenNotice | null }
  | { kind: "not_found" }
  | { kind: "forbidden" }
  | Extract<
      Exclude<CreateClosureOutcome, { kind: "saved" }>,
      { kind: "invalid" | "version_conflict" }
    >;
