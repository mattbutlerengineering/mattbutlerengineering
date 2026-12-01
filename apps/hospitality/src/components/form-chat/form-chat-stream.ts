import type { ChatStreamFn, ChatStreamRequest } from "@mattbutlerengineering/rialto";

/**
 * The chat transport shared by the form chats (onboarding wizard, and the reservation-side
 * staff forms). It wraps the app's NDJSON stream so rialto's `ChatPanel` stays untouched:
 *
 * - history is trimmed to the server's contract (6 messages of at most 600 characters,
 *   starting on a user turn);
 * - a `form_patch` line goes through the injected gate against the form's latest draft. Only
 *   an `applied` result reaches `onApplied`; a `rejected` one becomes chat text; `malformed`
 *   (or a patch for another form than the request's) is dropped and reported. Each applied
 *   patch is merged into a working copy, so a second patch in the same response builds on the
 *   first;
 * - a `form_ceiling` line, or any stream failure other than an abort, steps the chat aside via
 *   `onFallback` — the user carries on with the form, so it is never shown as an error.
 *
 * The onboarding chat reuses the helpers below; its own stream keeps its patch seam.
 */

const MAX_HISTORY_MESSAGES = 6;
const MAX_MESSAGE_CHARS = 600;

export type FallbackReason = "ceiling" | "error";

/** What the patch gate decided about one untrusted patch. */
export type FormPatchOutcome =
  | { kind: "applied"; data: Record<string, string> }
  | { kind: "rejected"; errors: Record<string, string> }
  | { kind: "malformed" };

export type RejectedOutcome = Extract<FormPatchOutcome, { kind: "rejected" }>;

export interface FormChatStreamDeps {
  base: ChatStreamFn;
  /** The form id the request is for; a patch for another form is dropped. */
  form: string;
  /** The form's values at the moment a patch arrives (read lazily, never captured). */
  getDraft: () => Record<string, string>;
  /** Shape-checks and validates an untrusted patch against the draft it would land on. */
  gate: (draft: Record<string, string>, patch: unknown) => Promise<FormPatchOutcome>;
  onApplied: (applied: { data: Record<string, string>; changed: string[] }) => void;
  /** `ceiling` retires the chat for good; `error` (network, 429, a stream error) may be retried. */
  onFallback: (reason: FallbackReason) => void;
  onMalformed: () => void;
  describeRejection: (result: RejectedOutcome) => string;
}

interface WireMessage {
  role: "user" | "assistant";
  content: string;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isWireMessage(value: unknown): value is WireMessage {
  return (
    isRecord(value) &&
    (value.role === "user" || value.role === "assistant") &&
    typeof value.content === "string"
  );
}

/** The request with its history cut to the server's per-turn limits. */
export function withTrimmedHistory(request: ChatStreamRequest): ChatStreamRequest {
  if (!isRecord(request.body) || !Array.isArray(request.body.messages)) return request;
  const recent = request.body.messages
    .filter(isWireMessage)
    .slice(-MAX_HISTORY_MESSAGES)
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_MESSAGE_CHARS) }));
  const firstUser = recent.findIndex((m) => m.role === "user");
  const messages = firstUser === -1 ? [] : recent.slice(firstUser);
  return { ...request, body: { ...request.body, messages } };
}

/** The keys of the flat drafts whose value differs. */
export function changedFields(
  before: Record<string, string>,
  after: Record<string, string>
): string[] {
  return Object.entries(after)
    .filter(([key, value]) => before[key] !== value)
    .map(([key]) => key);
}

export function isAbort(error: unknown): boolean {
  // A DOMException is not always `instanceof Error` across realms, so read the name.
  return isRecord(error) && error.name === "AbortError";
}

/** Per-response state: the draft patches merge over, and whether text has been streamed yet. */
interface ResponseState {
  working: Record<string, string> | null;
  textSeen: boolean;
}

export function createFormChatStream(deps: FormChatStreamDeps): ChatStreamFn {
  async function* handlePatch(
    line: Record<string, unknown>,
    state: ResponseState
  ): AsyncGenerator<unknown> {
    const patch = line.patch;
    const base = state.working ?? deps.getDraft();
    const forOtherForm = isRecord(patch) && patch.form !== deps.form;
    const result = forOtherForm ? ({ kind: "malformed" } as const) : await deps.gate(base, patch);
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
    const next = { ...base, ...result.data };
    state.working = next;
    deps.onApplied({ data: result.data, changed: changedFields(base, next) });
  }

  return async function* (request) {
    const trimmed = withTrimmedHistory(request);
    const state: ResponseState = { working: null, textSeen: false };
    try {
      for await (const raw of deps.base(trimmed)) {
        if (isRecord(raw) && raw.type === "form_ceiling") {
          deps.onFallback("ceiling");
          return;
        }
        if (isRecord(raw) && raw.type === "form_patch") {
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
