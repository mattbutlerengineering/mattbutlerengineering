import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { plainChatErrors } from "./plain-chat-errors.js";
import { useLocation, useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { StreamRequestError, streamNDJSON } from "@mbe/api-client/streaming";
import type { ChatStreamFn } from "@mattbutlerengineering/rialto";
import { chatActionDestination } from "../constants/chatActionDestination.js";
import { tapProposals, useFloorPlanProposal } from "./useFloorPlanProposal.js";
import { registerChatUndoToken, type ChatUndoEntry } from "./useChatUndo.js";
import { isDemoSessionActive } from "../lib/demo-session.js";

const CHAT_PATH = "/chat";

interface ConfirmedAction {
  readonly actionId?: string;
  readonly toolName: string;
  readonly toolInput: unknown;
}

function isConfirmedAction(body: unknown): boolean {
  return typeof body === "object" && body !== null && "actionConfirm" in body;
}

/** The action a confirm request carries, or `null` for an ordinary message or a malformed body. */
function confirmedActionOf(body: unknown): ConfirmedAction | null {
  if (typeof body !== "object" || body === null) return null;
  const confirm = (body as { actionConfirm?: unknown }).actionConfirm;
  if (typeof confirm !== "object" || confirm === null) return null;
  const { actionId, toolName, toolInput } = confirm as {
    actionId?: unknown;
    toolName?: unknown;
    toolInput?: unknown;
  };
  return typeof toolName === "string"
    ? {
        ...(typeof actionId === "string" ? { actionId } : {}),
        toolName,
        toolInput,
      }
    : null;
}

function field(line: unknown, key: string): unknown {
  return typeof line === "object" && line !== null
    ? (line as Record<string, unknown>)[key]
    : undefined;
}

function confirmUrlFor(agentUrl: string): string {
  return `${agentUrl.replace(/\/$/, "")}/confirm`;
}

function buildDirectConfirmPayload(body: Record<string, unknown>): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    actionConfirm: body["actionConfirm"],
  };
  for (const key of ["venueId", "timeZone", "locale", "focus", "conversationId", "incognito"]) {
    if (body[key] !== undefined) payload[key] = body[key];
  }
  return payload;
}

interface DirectConfirmResponse {
  readonly summary?: unknown;
  readonly undoToken?: unknown;
  readonly undoableUntil?: unknown;
  readonly undo?: unknown;
  readonly failed?: unknown;
  readonly unsure?: unknown;
  readonly wontResend?: unknown;
  readonly unchanged?: unknown;
  readonly saved?: unknown;
  readonly savedSteps?: unknown;
}

export interface DirectConfirmOptions {
  readonly onUndoToken?: (actionId: string, entry: ChatUndoEntry) => void;
}

/**
 * Routes `actionConfirm` requests directly to the confirm endpoint with
 * zero LLM invocations (#12940), translating the fast JSON answer into the NDJSON
 * event contract Rialto's `useChatStream`, `ProposalCard`, and `UndoToast` consume.
 * Ordinary chat messages pass straight through to `stream`.
 */
export function directConfirmStream(
  stream: ChatStreamFn,
  options: DirectConfirmOptions = {}
): ChatStreamFn {
  return async function* (request) {
    const confirmed = confirmedActionOf(request.body);
    if (!confirmed || typeof confirmed.actionId !== "string") {
      yield* stream(request);
      return;
    }

    const requestBody = request.body as Record<string, unknown>;
    const venueId = typeof requestBody["venueId"] === "string" ? requestBody["venueId"] : undefined;

    const response = await fetch(confirmUrlFor(request.url), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...request.headers,
      },
      body: JSON.stringify(buildDirectConfirmPayload(requestBody)),
      signal: request.signal,
    });

    if (!response.ok) {
      let body: Record<string, unknown> | null = null;
      try {
        body = (await response.json()) as Record<string, unknown>;
      } catch {
        // Non-JSON error body — fall back to status text below.
      }

      // Structured validation errors on user-edited fields: re-ask the ProposalCard inline
      // without losing input.
      if (
        response.status === 400 &&
        body &&
        typeof body["fieldErrors"] === "object" &&
        body["fieldErrors"] !== null
      ) {
        const fields = Array.isArray(body["fields"]) ? body["fields"] : undefined;
        if (fields && fields.length > 0) {
          yield {
            type: "action_request",
            actionId: confirmed.actionId,
            toolName: confirmed.toolName,
            toolInput: body["toolInput"] ?? confirmed.toolInput,
            fields,
          };
          return;
        }
      }

      if (response.status === 403 && body?.["type"] === "/errors/permission-denied") {
        yield {
          type: "permission_denied",
          toolName: confirmed.toolName,
          reason: typeof body["detail"] === "string" ? body["detail"] : "Not allowed.",
        };
        yield {
          type: "tool_status",
          tool: confirmed.toolName,
          status: "complete",
          failed: true,
        };
        return;
      }

      const detail =
        (typeof body?.["detail"] === "string" ? body["detail"] : undefined) ??
        (typeof body?.["message"] === "string" ? body["message"] : undefined) ??
        (response.statusText || `HTTP ${response.status}`);
      const problemType = typeof body?.["type"] === "string" ? body["type"] : undefined;
      const retryAfter = Number(response.headers.get("Retry-After"));
      throw new StreamRequestError(`Request failed: ${detail}`, {
        status: response.status,
        problemType,
        retryAfterSeconds: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
      });
    }

    const data = (await response.json()) as DirectConfirmResponse;
    const undoToken = typeof data.undoToken === "string" ? data.undoToken : undefined;
    const undoableUntil = typeof data.undoableUntil === "string" ? data.undoableUntil : undefined;

    if (undoToken && undoableUntil) {
      options.onUndoToken?.(confirmed.actionId, { undoToken, venueId });
    }

    yield {
      type: "tool_status",
      tool: confirmed.toolName,
      status: "complete",
      ...(data.failed === true ? { failed: true as const } : {}),
      ...(data.unsure === true ? { unsure: true as const } : {}),
      ...(data.wontResend === true ? { wontResend: true as const } : {}),
      ...(data.unchanged === true ? { unchanged: true as const } : {}),
      ...(typeof data.saved === "string" ? { saved: data.saved } : {}),
      ...(data.savedSteps !== undefined ? { savedSteps: data.savedSteps } : {}),
      ...(data.undo !== undefined ? { undo: data.undo } : {}),
      ...(undoableUntil ? { undoableUntil } : {}),
    };

    if (typeof data.summary === "string" && data.summary.length > 0) {
      yield { type: "text", content: data.summary };
    }
  };
}

/**
 * `stream`, calling `refresh` when a confirmed action's request ends. That request is
 * the one that runs the write, so the open page then refetches what it changed. A
 * stream that fails part way still refreshes: the write may already have run.
 */
export function refreshAfterConfirm(stream: ChatStreamFn, refresh: () => void): ChatStreamFn {
  return async function* (request) {
    try {
      yield* stream(request);
    } finally {
      if (isConfirmedAction(request.body)) refresh();
    }
  };
}

/**
 * `stream`, taking the user to the page of the resource a confirmed action changed (#10895).
 * It acts only on evidence the write ran: the server reported the confirmed tool complete, did
 * not refuse it, and the stream then ended cleanly. A failed stream stays where it is, so a
 * possibly-failed write never moves the user. Already on the destination, or a tool with no page,
 * does nothing. Wrap the refreshing stream with this, so the page the user lands on refetches.
 */
export function navigateAfterConfirm(
  stream: ChatStreamFn,
  navigate: (to: string) => void,
  currentPath: () => string
): ChatStreamFn {
  return async function* (request) {
    const action = confirmedActionOf(request.body);
    let completed = false;
    let refused = false;
    for await (const line of stream(request)) {
      if (action) {
        if (field(line, "type") === "tool_status" && field(line, "tool") === action.toolName) {
          completed ||= field(line, "status") === "complete" && field(line, "failed") !== true;
        }
        if (
          field(line, "type") === "permission_denied" &&
          field(line, "toolName") === action.toolName
        ) {
          refused = true;
        }
      }
      yield line;
    }
    if (!action || !completed || refused) return;
    const destination = chatActionDestination(action.toolName, action.toolInput);
    // The chat page shows the saved ResourceCard; leaving it would unmount the card (#11050).
    const here = currentPath();
    if (here === CHAT_PATH || here.startsWith(`${CHAT_PATH}?`)) return;
    if (destination && destination !== here) navigate(destination);
  };
}

/**
 * The chat transport for the dashboard: routes confirmations directly to
 * the confirm endpoint (zero LLM round-trip), refetches every active query
 * after a confirmed write, then moves to the page that shows what it changed.
 * Floor plan proposals go to their store, and failures are worded for staff.
 */
export function useRefreshingChatStream(): ChatStreamFn {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const here = `${pathname}${search}`;
  const { publish } = useFloorPlanProposal();
  const demo = isDemoSessionActive();

  // Rebuilt on navigation so "already there" is judged against the page the request started on.
  // The chat reads its transport through a ref, so a new function costs nothing.
  return useMemo(() => {
    if (demo) {
      const canned: ChatStreamFn = async function* () {
        yield { type: "text", content: t("demo.chat") };
      };
      return canned;
    }
    return plainChatErrors(
      tapProposals(
        navigateAfterConfirm(
          refreshAfterConfirm(
            directConfirmStream(streamNDJSON, { onUndoToken: registerChatUndoToken }),
            () => void queryClient.invalidateQueries()
          ),
          (to) => void navigate(to),
          () => here
        ),
        publish
      ),
      t,
      i18n.language
    );
  }, [demo, queryClient, navigate, here, publish, t, i18n.language]);
}
