import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import type { ChatRecordRef } from "@mattbutlerengineering/rialto";

interface ChatHighlightContextValue {
  readonly highlight: ChatRecordRef | null;
  readonly setHighlight: (ref: ChatRecordRef | null) => void;
}

const NOOP = () => {};

const ChatHighlightContext = createContext<ChatHighlightContextValue>({
  highlight: null,
  setHighlight: NOOP,
});

/**
 * Shares the record currently hovered or focused inside `ChatPanel` (via `SourceChip`,
 * `ResourceCard`, or `ProposalCard`) so `/timeline` and `/floor-plans` can gently illuminate
 * the matching block or table without auto-navigating.
 */
export function ChatHighlightProvider({ children }: { readonly children: ReactNode }) {
  const [highlight, setHighlight] = useState<ChatRecordRef | null>(null);
  const value = useMemo<ChatHighlightContextValue>(
    () => ({ highlight, setHighlight }),
    [highlight]
  );
  return <ChatHighlightContext.Provider value={value}>{children}</ChatHighlightContext.Provider>;
}

/** The record currently highlighted from chat, or `null`. Safe outside the provider. */
export function useChatHighlight(): ChatRecordRef | null {
  return useContext(ChatHighlightContext).highlight;
}

/** Setter passed to `ChatPanel`'s `onHighlightRecord` prop. Safe outside the provider. */
export function useSetChatHighlight(): (ref: ChatRecordRef | null) => void {
  return useContext(ChatHighlightContext).setHighlight;
}
