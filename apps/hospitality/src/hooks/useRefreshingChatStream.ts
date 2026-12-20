import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { plainChatErrors } from "./plain-chat-errors.js";
import { useLocation, useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { streamNDJSON } from "@mbe/api-client/streaming";
import type { ChatStreamFn } from "@mattbutlerengineering/rialto";
import { chatActionDestination } from "../constants/chatActionDestination.js";
import { notifyChatThreadUpdated } from "./useChatHandoff.js";
import { tapProposals, useFloorPlanProposal } from "./useFloorPlanProposal.js";

const CHAT_PATH = "/chat";

interface ConfirmedAction {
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
  const { toolName, toolInput } = confirm as { toolName?: unknown; toolInput?: unknown };
  return typeof toolName === "string" ? { toolName, toolInput } : null;
}

function field(line: unknown, key: string): unknown {
  return typeof line === "object" && line !== null
    ? (line as Record<string, unknown>)[key]
    : undefined;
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
      queueMicrotask(notifyChatThreadUpdated);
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
 * The chat transport for the dashboard: refetches every active query after a confirmed write,
 * then moves to the page that shows what it changed. Floor plan proposals go to their store,
 * and failures are worded for staff.
 */
export function useRefreshingChatStream(): ChatStreamFn {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const here = `${pathname}${search}`;
  const { publish } = useFloorPlanProposal();

  // Rebuilt on navigation so "already there" is judged against the page the request started on.
  // The chat reads its transport through a ref, so a new function costs nothing.
  return useMemo(
    () =>
      plainChatErrors(
        tapProposals(
          navigateAfterConfirm(
            refreshAfterConfirm(streamNDJSON, () => void queryClient.invalidateQueries()),
            (to) => void navigate(to),
            () => here
          ),
          publish
        ),
        t,
        i18n.language
      ),
    [queryClient, navigate, here, publish, t, i18n.language]
  );
}
