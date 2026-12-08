import { describe, it, expect, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { FloorPlanProposalProvider, useFloorPlanProposal } from "./useFloorPlanProposal.js";
import { useRefreshingChatStream } from "./useRefreshingChatStream.js";

const { streamNDJSON } = vi.hoisted(() => ({ streamNDJSON: vi.fn() }));
vi.mock("@mbe/api-client/streaming", () => ({ streamNDJSON }));

const proposal = (proposalId: string) => ({
  proposalId,
  floorPlanId: "fp1",
  rows: [{ op: "remove", tableId: "t1", baseUpdatedAt: "2026-05-01T00:00:00.000Z" }],
  blocked: [],
});

const event = (proposalId: string) => ({
  type: "floor_plan_proposal",
  proposal: proposal(proposalId),
});

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <FloorPlanProposalProvider>{children}</FloorPlanProposalProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function setup() {
  const { result } = renderHook(
    () => ({ stream: useRefreshingChatStream(), store: useFloorPlanProposal() }),
    { wrapper }
  );
  /** Runs one chat turn of `lines` and returns what the ChatPanel would see. */
  const turn = async (...lines: unknown[]) => {
    streamNDJSON.mockImplementationOnce(async function* () {
      yield* lines;
    });
    const seen: unknown[] = [];
    await act(async () => {
      for await (const line of result.current.stream({ url: "/agent", body: { messages: [] } })) {
        seen.push(line);
      }
    });
    return seen;
  };
  return { result, turn };
}

describe("floor plan proposals from the chat stream", () => {
  it("stores a proposal and keeps its line from the chat panel, passing the rest on", async () => {
    const { result, turn } = setup();
    const text = { type: "text", content: "1 change proposed." };
    const status = { type: "tool_status", tool: "x", status: "complete" };

    const seen = await turn(status, event("p1"), text);

    expect(seen).toEqual([status, text]);
    expect(result.current.store.proposal).toEqual(proposal("p1"));
  });

  it("replaces the open proposal with a newer one", async () => {
    const { result, turn } = setup();

    await turn(event("p1"));
    await turn(event("p2"));

    expect(result.current.store.proposal?.proposalId).toBe("p2");
  });

  it("drops a proposal line that does not fit the contract, keeping the open one", async () => {
    const { result, turn } = setup();
    await turn(event("p1"));

    const seen = await turn({ type: "floor_plan_proposal", proposal: { rows: "nope" } });

    expect(seen).toEqual([]);
    expect(result.current.store.proposal?.proposalId).toBe("p1");
  });

  it("clears on discard", async () => {
    const { result, turn } = setup();
    await turn(event("p1"));

    act(() => result.current.store.clear());

    expect(result.current.store.proposal).toBeNull();
  });

  it("opens the chat the layout registered", () => {
    const open = vi.fn();
    const { result } = setup();

    result.current.store.setChatOpener(open);
    result.current.store.returnToChat();

    expect(open).toHaveBeenCalledTimes(1);
  });

  it("holds nothing outside a provider", () => {
    const { result } = renderHook(() => useFloorPlanProposal());

    act(() => result.current.publish(proposal("p1") as never));

    expect(result.current.proposal).toBeNull();
  });
});
