import { useCallback } from "react";
import { useTranslation } from "react-i18next";

/**
 * What the chat shows while a tool runs. Staff see what is being looked at
 * ("Checking reservations"), never the tool's name. Tools are matched by the
 * shape of their name, so a new tool gets a sensible line without an entry here.
 */

const READ_PREFIX = /^(list|get|check|lookup|search|explain|estimate)_/;
const WRITE_PREFIX =
  /^(create|modify|cancel|seat|update|add|remove|mark|notify|send|set|close|pause|resume|reopen|block|stop|undo|activate|approve|change|end|reorder|propose)_/;

type ChatToolTopic = "waitlist" | "reservations" | "availability" | "guests" | "tables" | "menu";
export type ChatToolLabelKey = `chat.tools.${ChatToolTopic | "preparing" | "showing" | "lookup"}`;

/** First match wins: "waitlist" before "table", so `list_waitlist` is not a table lookup. */
const READ_TOPICS: ReadonlyArray<readonly [RegExp, ChatToolLabelKey]> = [
  [/waitlist/, "chat.tools.waitlist"],
  [/reservation/, "chat.tools.reservations"],
  [/availab|slot|booking_time|changes/, "chat.tools.availability"],
  [/guest/, "chat.tools.guests"],
  [/table|floor_plan/, "chat.tools.tables"],
  [/menu/, "chat.tools.menu"],
];

export function chatToolLabelKey(toolName: string): ChatToolLabelKey {
  if (toolName === "render_component") return "chat.tools.showing";
  if (WRITE_PREFIX.test(toolName)) return "chat.tools.preparing";
  if (!READ_PREFIX.test(toolName)) return "chat.tools.lookup";
  return READ_TOPICS.find(([topic]) => topic.test(toolName))?.[1] ?? "chat.tools.lookup";
}

/** ChatPanel's `describeTool`, in the dashboard locale. */
export function useDescribeChatTool(): (toolName: string) => string {
  const { t } = useTranslation();
  return useCallback((toolName: string) => t(chatToolLabelKey(toolName)), [t]);
}
