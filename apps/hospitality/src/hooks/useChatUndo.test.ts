import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ApiClientError } from "@mbe/api-client";
import {
  clearChatUndoTokens,
  getChatUndoToken,
  registerChatUndoToken,
  useChatUndo,
} from "./useChatUndo.js";

const mockPost = vi.fn();
let selectedVenue: { id: string } | null = { id: "v1" };

vi.mock("./useApiClient.js", () => ({
  useApiClient: () => ({ client: { post: mockPost } }),
}));

vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenue }),
}));

describe("useChatUndo (#12940)", () => {
  beforeEach(() => {
    clearChatUndoTokens();
    mockPost.mockReset();
    selectedVenue = { id: "v1" };
  });

  function setup() {
    const queryClient = new QueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);
    const { result } = renderHook(() => useChatUndo(), { wrapper });
    return { onUndo: result.current, invalidateSpy };
  }

  it("posts to /api/gen/agent/undo with the action's undoToken and invalidates React Query caches", async () => {
    mockPost.mockResolvedValueOnce({ data: { undone: true } });
    registerChatUndoToken("act-1", { undoToken: "undo_abc", venueId: "v1" });
    const { onUndo, invalidateSpy } = setup();

    await onUndo("act-1");

    expect(mockPost).toHaveBeenCalledWith("/api/gen/agent/undo", {
      venueId: "v1",
      changeId: "undo_abc",
      undoToken: "undo_abc",
    });
    expect(invalidateSpy).toHaveBeenCalledTimes(1);
    expect(getChatUndoToken("act-1")).toBeUndefined();
  });

  it("falls back to selectedVenue.id when the registered entry omitted venueId", async () => {
    mockPost.mockResolvedValueOnce({ data: { undone: true } });
    registerChatUndoToken("act-2", { undoToken: "chg_9" });
    const { onUndo } = setup();

    await onUndo("act-2");

    expect(mockPost).toHaveBeenCalledWith("/api/gen/agent/undo", {
      venueId: "v1",
      changeId: "chg_9",
      undoToken: "chg_9",
    });
  });

  it("rejects with a localized error message when the undo window closed", async () => {
    mockPost.mockRejectedValueOnce(
      new ApiClientError(
        {
          type: "/errors/undo-window-closed",
          title: "Undo Window Closed",
          status: 409,
          detail: "The time to undo this change has passed.",
        },
        "POST",
        "/api/gen/agent/undo"
      )
    );
    registerChatUndoToken("act-exp", { undoToken: "undo_old", venueId: "v1" });
    const { onUndo, invalidateSpy } = setup();

    await expect(onUndo("act-exp")).rejects.toThrow("The time to undo this change has passed.");
    expect(invalidateSpy).not.toHaveBeenCalled();
  });

  it.each([
    ["superseded", "Someone has changed this since, so it can't be undone. Check it as it is now."],
    [
      "guests-notified",
      "Guests were already told, so this can't be undone. To change it back, make a new change and tell them.",
    ],
    [undefined, "This change can't be undone from chat."],
  ])("says why the change can't be undone: %s (#14652)", async (code, message) => {
    mockPost.mockRejectedValueOnce(
      new ApiClientError(
        { type: "/errors/not-undoable", title: "Not Undoable", status: 409, detail: "x", code },
        "POST",
        "/api/gen/agent/undo"
      )
    );
    registerChatUndoToken("act-old", { undoToken: "undo_1", venueId: "v1" });

    await expect(setup().onUndo("act-old")).rejects.toThrow(message);
  });

  it("rejects with a localized message when no undoToken is registered for the actionId", async () => {
    const { onUndo } = setup();

    await expect(onUndo("unknown-action")).rejects.toThrow("Couldn't undo that change. Try again.");
    expect(mockPost).not.toHaveBeenCalled();
  });
});
