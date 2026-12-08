import type { TFunction } from "i18next";
import { StreamRequestError } from "@mbe/api-client/streaming";
import type { ChatStreamFn } from "@mattbutlerengineering/rialto";

const CEILING_REACHED = "urn:mbe:problem:gen-spend-ceiling-reached";
/** Statuses that can follow a write: the server, or a gateway in front of it, failed mid-request. */
const MAY_HAVE_SAVED: ReadonlySet<number> = new Set([500, 502, 504]);

function failureText(error: unknown, confirming: boolean, t: TFunction): string {
  const refusal = error instanceof StreamRequestError ? error : null;
  if (confirming && (!refusal || MAY_HAVE_SAVED.has(refusal.status))) {
    return t("chat.errors.unsureSave");
  }
  if (!refusal) return t("chat.errors.offline");
  if (refusal.problemType === CEILING_REACHED) return t("chat.errors.pausedToday");
  if (refusal.status === 401) return t("chat.errors.signedOut");
  if (refusal.status === 400) return t("chat.errors.rejected");
  if (refusal.status !== 429) return t("chat.errors.unavailable");
  if (refusal.retryAfterSeconds === undefined) return t("chat.errors.limitReached");
  return t("chat.errors.limitReachedFor", { count: Math.ceil(refusal.retryAfterSeconds / 60) });
}

/** The `code`s the agent puts on its own mid-stream failure lines. */
const AGENT_FAILURES = {
  unsureSave: "chat.errors.agent.unsureSave",
  partialSave: "chat.errors.agent.partialSave",
  saved: "chat.errors.agent.saved",
  noOutput: "chat.errors.agent.noOutput",
  busy: "chat.errors.agent.busy",
  failed: "chat.errors.agent.failed",
} as const;

/** The partial-save line, naming the saved steps the agent sent (#11470). */
function partialSaveText(steps: unknown, t: TFunction): string {
  const { confirmed, table } = (steps ?? {}) as { confirmed?: unknown; table?: unknown };
  const isConfirmed = confirmed === true;
  if (typeof table === "string" && table) {
    return isConfirmed
      ? t("chat.errors.agent.partialSaveConfirmedMoved", { table })
      : t("chat.errors.agent.partialSaveMoved", { table });
  }
  return t(isConfirmed ? "chat.errors.agent.partialSaveConfirmed" : AGENT_FAILURES.partialSave);
}

/**
 * The agent writes its mid-stream messages in English, so an English dashboard keeps
 * them (they can name what was saved). Other locales get the line for the code (#11451).
 * An unnamed failure passes through: it may be a warning that a change was saved.
 */
function agentFailure(error: Error, t: TFunction, locale: string): Error {
  const { code, steps } = error as Error & { code?: string; steps?: unknown };
  if (locale.startsWith("en") || !code || !Object.hasOwn(AGENT_FAILURES, code)) return error;
  const text =
    code === "partialSave"
      ? partialSaveText(steps, t)
      : t(AGENT_FAILURES[code as keyof typeof AGENT_FAILURES]);
  return new Error(text, { cause: error });
}

/**
 * `stream`, failing in words staff can act on (#11438): ChatPanel prints the error's
 * message, which would otherwise be the browser's or the server's own.
 */
export function plainChatErrors(stream: ChatStreamFn, t: TFunction, locale: string): ChatStreamFn {
  return async function* (request) {
    try {
      yield* stream(request);
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      if (name === "AbortError") throw error; // A stop is not a failure.
      if (name === "GenStreamError") throw agentFailure(error as Error, t, locale);
      const confirming =
        typeof request.body === "object" &&
        request.body !== null &&
        "actionConfirm" in request.body;
      throw new Error(failureText(error, confirming, t), { cause: error });
    }
  };
}
