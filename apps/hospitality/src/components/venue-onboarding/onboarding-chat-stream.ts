import type { ChatStreamFn } from "@mattbutlerengineering/rialto";
import {
  changedFields,
  isAbort,
  isRecord,
  withTrimmedHistory,
  type FallbackReason,
} from "../form-chat/form-chat-stream.js";
import {
  applyOnboardingPatch,
  onboardingDraftOf,
  withApplied,
  type OnboardingPatchResult,
  type OnboardingPatchTarget,
} from "./onboarding-chat-patch.js";

/**
 * The chat transport for the onboarding wizard (#9474). It wraps the app's NDJSON stream and
 * turns the two onboarding-specific lines into wizard effects, so rialto's `ChatPanel` stays
 * untouched:
 *
 * - `onboarding_patch` goes through `applyOnboardingPatch` with the wizard's current data. Only
 *   an `applied` result reaches `onApplied`; a `rejected` one becomes chat text; `malformed`
 *   is dropped and reported. A patch for another step than the request's applies to that step.
 * - `onboarding_ceiling`, or any stream failure other than an abort, steps the chat aside via
 *   `onFallback` — the owner carries on with the form, so it is never shown as an error.
 *
 * History is also trimmed here, to the server's contract: at most 6 messages of at most 600
 * characters, starting on a user turn.
 */

type AppliedResult = Extract<OnboardingPatchResult, { kind: "applied" }>;
type RejectedResult = Extract<OnboardingPatchResult, { kind: "rejected" }>;

/** An applied patch, discriminated on `step`, with the field names whose value actually changed. */
export type AppliedPatch = AppliedResult & { changed: string[] };

export type { FallbackReason };

export interface OnboardingChatStreamDeps {
  base: ChatStreamFn;
  /** The wizard's data at the moment a patch arrives (read lazily, never captured). */
  getTarget: () => OnboardingPatchTarget;
  onApplied: (patch: AppliedPatch) => void;
  /** `ceiling` retires the chat for good; `error` (network, 429, a stream error) may be retried. */
  onFallback: (reason: FallbackReason) => void;
  onMalformed: () => void;
  describeRejection: (result: RejectedResult) => string;
}

/** Per-response state: the data patches merge over, and whether text has been streamed yet. */
interface ResponseState {
  working: OnboardingPatchTarget | null;
  textSeen: boolean;
}

export function createOnboardingChatStream(deps: OnboardingChatStreamDeps): ChatStreamFn {
  // `state.working` is a copy that every applied patch is merged into, so a second patch in the
  // same response builds on the first instead of on the wizard data from before the response.
  // A patch may target another step than the request's (#11223): one sentence can carry facts
  // for two steps. It still passes that step's own validator, and lands only in the draft.
  function* handlePatch(line: Record<string, unknown>, state: ResponseState): Generator<unknown> {
    const base = state.working ?? deps.getTarget();
    const result = applyOnboardingPatch(base, line.patch);
    if (result.kind === "malformed") {
      deps.onMalformed();
      return;
    }
    if (result.kind === "rejected") {
      // Streamed text has no trailing break; the rejection starts its own paragraph.
      const note = deps.describeRejection(result);
      yield { type: "text", content: state.textSeen ? `\n\n${note}` : note };
      state.textSeen = true;
      return;
    }
    const next = withApplied(base, result);
    const changed = changedFields(
      onboardingDraftOf(result.step, base),
      onboardingDraftOf(result.step, next)
    );
    state.working = next;
    deps.onApplied({ ...result, changed });
  }

  return async function* (request) {
    const trimmed = withTrimmedHistory(request);
    const state: ResponseState = { working: null, textSeen: false };
    try {
      for await (const raw of deps.base(trimmed)) {
        if (isRecord(raw) && raw.type === "onboarding_ceiling") {
          deps.onFallback("ceiling");
          return;
        }
        if (isRecord(raw) && raw.type === "onboarding_patch") {
          yield* handlePatch(raw, state);
          continue;
        }
        if (isRecord(raw) && raw.type === "text") state.textSeen = true;
        yield raw;
      }
    } catch (error) {
      if (isAbort(error)) throw error;
      deps.onFallback("error");
    }
  };
}
