import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import type { ClosureCallListEntry } from "@mbe/types";
import { CallListDialog } from "./CallListDialog.js";

const list = vi.hoisted(() => ({
  value: { data: undefined, isLoading: false, error: null } as {
    data: ClosureCallListEntry[] | undefined;
    isLoading: boolean;
    error: Error | null;
  },
}));

vi.mock("../../hooks/useClosures.js", () => ({
  useClosureCallList: () => ({ ...list.value, refetch: vi.fn() }),
}));

const entry = {
  outcomeId: "o-1",
  guestName: "Ana Ruiz",
  guestPhone: "+15550100",
  partySize: 4,
  startTime: "2026-07-10T23:00:00.000Z",
} as ClosureCallListEntry;

function openList() {
  render(<CallListDialog venueId="v-1" ruleId="r-1" onClose={() => undefined} />);
  return within(screen.getByRole("dialog"));
}

describe("CallListDialog", () => {
  beforeEach(() => {
    list.value = { data: undefined, isLoading: false, error: null };
  });

  it("offers a retry when the list cannot be loaded", () => {
    list.value.error = new Error("offline");

    expect(openList().getByRole("button", { name: /retry/i })).toBeInTheDocument();
  });

  it("keeps the guests to call on screen when a later refresh fails (#14862)", () => {
    list.value = { data: [entry], isLoading: false, error: new Error("offline") };

    const dialog = openList();

    expect(dialog.getByText("Ana Ruiz")).toBeInTheDocument();
    expect(dialog.getByRole("alert")).toHaveTextContent("Couldn't refresh");
  });
});
