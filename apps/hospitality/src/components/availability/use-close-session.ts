import { useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  AvailabilityBlock,
  ClosureAlongsideV2,
  ClosureImpact,
  ClosureResult,
} from "@mbe/types";
import { useCreateClosure, useCreateClosures } from "../../hooks/useClosures.js";
import { useRefreshAvailability } from "../../hooks/useRefreshAvailability.js";
import { useVenueFormat } from "../../hooks/useVenueFormat.js";
import { refusalOf } from "./step-two-refusal.js";
import { useDecisionsSession } from "./use-decisions-session.js";

/** What a Close save sent back: the outcomes (summed over several dates) and, for one, its result. */
export interface CloseSaved {
  readonly outcomes: ClosureResult["outcomes"];
  readonly result: ClosureResult | null;
}

export interface CloseSessionOptions {
  readonly venueId: string;
  readonly rules: readonly { readonly id: string }[];
  readonly version: number;
  /** One block per date (the Several dates form) or exactly one. */
  readonly several: boolean;
  /** The impacts the dialog shows, one per closure, `undefined` while they load. */
  readonly impacts: readonly ClosureImpact[] | undefined;
  readonly refetch: () => Promise<unknown>;
  /** The blocks the form describes, with ids from `idFor` (a date's own, for several). */
  readonly blocksOf: (idFor: (date: string) => string) => readonly AvailabilityBlock[];
  readonly alongside?: ClosureAlongsideV2;
  /** Set when an edit gives back dates holding cancelled guests: whether to tell them. */
  readonly tellGivenBack?: boolean;
  readonly onSaved: (saved: CloseSaved) => void;
  readonly onClose: () => void;
}

const sumOutcomes = (results: readonly ClosureResult[]): ClosureResult["outcomes"] =>
  results.reduce(
    (total, r) => ({
      cancel: total.cancel + r.outcomes.cancel,
      move: total.move + r.outcomes.move,
      keep_notify: total.keep_notify + r.outcomes.keep_notify,
      keep_silent: total.keep_silent + r.outcomes.keep_silent,
    }),
    { cancel: 0, move: 0, keep_notify: 0, keep_silent: 0 }
  );

/**
 * The decisions session of Close (ux.md F5): one V2 block, or one per date in a single command.
 */
export function useCloseSession(options: CloseSessionOptions) {
  const { venueId, several, blocksOf, alongside, tellGivenBack } = options;
  const { t } = useTranslation();
  const format = useVenueFormat();
  const refresh = useRefreshAvailability();
  const createOne = useCreateClosure();
  const createMany = useCreateClosures();
  const [committedKey, setCommittedKey] = useState<string | null>(null);

  const session = useDecisionsSession<CloseSaved>({
    rules: options.rules,
    impact: { data: options.impacts, refetch: options.refetch },
    format,
    reload: refresh,
    onLeave: options.onClose,
    attemptOf: (ruleIdFor, ruleId) => {
      const blocks = blocksOf((date) => (several ? ruleIdFor(date) : ruleId));
      return { ruleIds: blocks.map((b) => b.id), dates: blocks.map((b) => b.startsOn) };
    },
    send: async (attempt) => {
      const blocks = blocksOf((date) => (several ? attempt.ruleIdFor(date) : attempt.ruleId));
      const [only] = blocks;
      if (!only) throw new Error("A closure is sent from a dialog that has its dates.");
      try {
        if (several) {
          const result = await createMany.mutateAsync({
            venueId,
            idempotencyKey: attempt.idempotencyKey,
            body: {
              expectedVersion: options.version,
              items: blocks.map((block, i) => ({
                target: { kind: "block" as const, block },
                decisions: attempt.decisions[i] ?? [],
              })),
            },
          });
          return { outcomes: sumOutcomes(result.results), result: null };
        }
        const result = await createOne.mutateAsync({
          venueId,
          idempotencyKey: attempt.idempotencyKey,
          body: {
            expectedVersion: options.version,
            target: { kind: "block", block: only },
            ...(alongside ? { alongside } : {}),
            decisions: attempt.decisions[0] ?? [],
            ...(tellGivenBack !== undefined ? { tellGivenBackGuests: tellGivenBack } : {}),
          },
        });
        return { outcomes: result.outcomes, result };
      } catch (error) {
        const { kind } = refusalOf(error);
        if (kind === "version-conflict" || kind === "closure-exists") refresh();
        if (kind === "closure-exists") setCommittedKey(attempt.idempotencyKey);
        throw error;
      }
    },
    onSaved: options.onSaved,
  });

  const { state } = session;
  const maybeSaved = state.kind === "settled" && state.reason === "maybeSaved";
  const failure =
    session.unconfirmed || (maybeSaved && session.failure === null)
      ? t("availabilitySpecial.add.maybeSaved")
      : session.failure;

  const committed = committedKey !== null && committedKey !== session.attempts.idempotencyKey;

  return {
    ...session,
    failure,
    submit: () => (committed ? Promise.resolve() : session.submit()),
    reset: () => {
      setCommittedKey(null);
      session.reset();
    },
    committed,
    isPending: createOne.isPending || createMany.isPending,
  };
}
