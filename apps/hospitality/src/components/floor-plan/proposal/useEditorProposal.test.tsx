import { beforeEach, describe, it, expect, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { FloorPlanProposal, Table } from "@mbe/types";
import {
  FloorPlanProposalProvider,
  useFloorPlanProposal,
} from "../../../hooks/useFloorPlanProposal.js";
import { useEditorProposal } from "./useEditorProposal.js";

const { propose } = vi.hoisted(() => ({ propose: vi.fn() }));
vi.mock("../../../hooks/useApiClient.js", () => ({
  useApiClient: () => ({ floorPlans: { propose } }),
}));

const NEW_TABLE = { id: "new", name: "T21", updatedAt: "v1" } as unknown as Table;

const PROPOSAL: FloorPlanProposal = {
  proposalId: "p1",
  floorPlanId: "fp1",
  rows: [
    { op: "add", name: "T21", seats: 2, shape: "square", x: 40, y: 40, width: 60, height: 60 },
  ],
  blocked: [],
};

const openChat = vi.fn();

/** Stands in for the editor: the refetched table is drawn only after the apply. */
function Editor() {
  const [tables, setTables] = useState<Table[]>([]);
  const { publish, setChatOpener } = useFloorPlanProposal();
  useEffect(() => {
    setChatOpener(openChat);
    publish(PROPOSAL);
  }, [publish, setChatOpener]);
  const proposal = useEditorProposal({ floorPlanId: "fp1", serverTables: tables, tables });
  return (
    <>
      {proposal.announcement}
      {proposal.panel}
      <button type="button" onClick={() => setTables([NEW_TABLE])}>
        refetched
      </button>
      {tables.map((table) => (
        <button type="button" key={table.id} data-table-id={table.id}>
          {table.name}
        </button>
      ))}
    </>
  );
}

function setup() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FloorPlanProposalProvider>
        <Editor />
      </FloorPlanProposalProvider>
    </QueryClientProvider>
  );
  return userEvent.setup();
}

describe("useEditorProposal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("ignores rapid double-click on Apply while a proposal apply is in flight", async () => {
    let resolvePropose!: (value: { applied: Table[]; blocked: [] }) => void;
    propose.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePropose = resolve;
        })
    );
    setup();

    const applyBtn = screen.getByRole("button", { name: "Apply 1 change" });
    act(() => {
      applyBtn.click();
      applyBtn.click();
    });

    await waitFor(() => expect(propose.mock.calls.length).toBeGreaterThanOrEqual(1));
    await Promise.resolve();
    await Promise.resolve();
    expect(propose).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvePropose({ applied: [NEW_TABLE], blocked: [] });
    });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 change applied"));
  });

  it("announces the count and focuses the first applied table once it is drawn", async () => {
    propose.mockResolvedValue({ applied: [NEW_TABLE], blocked: [] });
    const user = setup();

    await user.click(screen.getByRole("button", { name: "Apply 1 change" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 change applied"));
    await user.click(screen.getByRole("button", { name: "refetched" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "T21" })).toHaveFocus());
  });

  it("opens the chat again on Escape from the panel", async () => {
    const user = setup();

    screen.getByRole("button", { name: "Discard" }).focus();
    await user.keyboard("{Escape}");

    expect(openChat).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Discard" })).toBeInTheDocument();
  });
});
