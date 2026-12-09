import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { ChatStreamFn } from "@mattbutlerengineering/rialto";
import { FloorPlanProposalSchema, type FloorPlanProposal } from "@mbe/types";

/**
 * The floor plan proposal the chat last made (#10620): client state only, held
 * above both the chat panel that produces it and the editor page that reviews
 * it. Nothing is saved until the page applies it.
 */
export interface FloorPlanProposalStore {
  readonly proposal: FloorPlanProposal | null;
  /** Replaces whatever proposal is open: proposals never stack. */
  readonly publish: (proposal: FloorPlanProposal) => void;
  readonly clear: () => void;
  /** The layout says how to open the chat; the review panel uses it on Escape. */
  readonly setChatOpener: (open: () => void) => void;
  readonly returnToChat: () => void;
}

const NO_STORE: FloorPlanProposalStore = {
  proposal: null,
  publish: () => {},
  clear: () => {},
  setChatOpener: () => {},
  returnToChat: () => {},
};

const FloorPlanProposalContext = createContext<FloorPlanProposalStore>(NO_STORE);

export function FloorPlanProposalProvider({ children }: { readonly children: ReactNode }) {
  const [proposal, setProposal] = useState<FloorPlanProposal | null>(null);
  const openChat = useRef<() => void>(() => {});
  const setChatOpener = useCallback((open: () => void) => {
    openChat.current = open;
  }, []);
  const returnToChat = useCallback(() => openChat.current(), []);
  const store = useMemo(
    () => ({
      proposal,
      publish: setProposal,
      clear: () => setProposal(null),
      setChatOpener,
      returnToChat,
    }),
    [proposal, setChatOpener, returnToChat]
  );
  return <FloorPlanProposalContext value={store}>{children}</FloorPlanProposalContext>;
}

export function useFloorPlanProposal(): FloorPlanProposalStore {
  return useContext(FloorPlanProposalContext);
}

/**
 * `stream`, handing each `floor_plan_proposal` line to `publish` instead of the
 * chat panel. A line that does not fit the contract is dropped.
 */
export function tapProposals(
  stream: ChatStreamFn,
  publish: (proposal: FloorPlanProposal) => void
): ChatStreamFn {
  return async function* (request) {
    for await (const line of stream(request)) {
      const { type, proposal } = (line ?? {}) as { type?: unknown; proposal?: unknown };
      if (type !== "floor_plan_proposal") {
        yield line;
        continue;
      }
      const parsed = FloorPlanProposalSchema.safeParse(proposal);
      if (parsed.success) publish(parsed.data);
    }
  };
}
