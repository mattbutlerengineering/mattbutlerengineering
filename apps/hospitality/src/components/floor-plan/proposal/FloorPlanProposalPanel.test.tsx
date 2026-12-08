import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect } from "react";
import { ApiClientError } from "@mbe/api-client";
import type { FloorPlanProposal, Table } from "@mbe/types";
import {
  FloorPlanProposalProvider,
  useFloorPlanProposal,
} from "../../../hooks/useFloorPlanProposal.js";
import { FloorPlanProposalPanel } from "./FloorPlanProposalPanel.js";
import { useProposalReview } from "./useProposalReview.js";

const { propose } = vi.hoisted(() => ({ propose: vi.fn() }));
vi.mock("../../../hooks/useApiClient.js", () => ({
  useApiClient: () => ({ floorPlans: { propose } }),
}));

const table = (id: string, name: string, updatedAt = "v1"): Table =>
  ({
    id,
    name,
    capacity: 4,
    updatedAt,
    shapeMetadata: { x: 100, y: 100, width: 80, height: 60, shape: "rectangle" },
  }) as unknown as Table;

const TABLES = [table("t1", "P1"), table("t2", "B4"), table("t7", "T7")];

const target = (tableId: string) => ({ tableId, baseUpdatedAt: "v1" });
const ADD = {
  op: "add",
  name: "T21",
  seats: 2,
  shape: "circle",
  x: 40,
  y: 40,
  width: 70,
  height: 70,
} as const;
const CHANGE = { op: "update", ...target("t1"), seats: 2 } as const;
const REMOVE = { op: "remove", ...target("t2") } as const;

const PLAIN: FloorPlanProposal = {
  proposalId: "p1",
  floorPlanId: "fp1",
  rows: [ADD, CHANGE, REMOVE],
  blocked: [],
};

const booking = {
  reservationId: "r1",
  guestName: "Ana Ruiz",
  date: "2099-05-02",
  startTime: "2099-05-02T19:30:00.000Z",
  partySize: 4,
};

const BLOCKED_ROW = {
  tableId: "t7",
  tableName: "T7",
  reason: "has_upcoming" as const,
  bookings: [booking],
};

const BLOCKED: FloorPlanProposal = {
  ...PLAIN,
  rows: [ADD, { op: "remove", ...target("t7") }],
  blocked: [BLOCKED_ROW],
};

const onApplied = vi.fn();
const onEscape = vi.fn();
const onGhostKinds = vi.fn();
let client: QueryClient;

function Harness({ proposal, tables }: { proposal: FloorPlanProposal; tables: Table[] }) {
  const { publish } = useFloorPlanProposal();
  useEffect(() => publish(proposal), [proposal, publish]);
  const review = useProposalReview({
    floorPlanId: "fp1",
    serverTables: tables,
    tables,
    onApplied,
  });
  onGhostKinds(review.ghosts.map((g) => g.kind));
  return review.panel ? <FloorPlanProposalPanel {...review.panel} onEscape={onEscape} /> : null;
}

function setup(proposal: FloorPlanProposal = PLAIN, tables: Table[] = TABLES) {
  client = new QueryClient();
  const tree = (p: FloorPlanProposal, t: Table[]) => (
    <QueryClientProvider client={client}>
      <FloorPlanProposalProvider>
        <Harness proposal={p} tables={t} />
      </FloorPlanProposalProvider>
    </QueryClientProvider>
  );
  const view = render(tree(proposal, tables));
  return { rerender: (t: Table[]) => view.rerender(tree(proposal, t)) };
}

const box = (name: RegExp) => screen.getByRole("checkbox", { name });
const applyButton = () => screen.getByRole("button", { name: /^Apply/ });
const conflict = (body: Record<string, unknown>) =>
  new ApiClientError({
    type: "about:blank",
    title: "Conflict",
    status: 409,
    detail: "Nothing was changed",
    ...body,
  } as never);

beforeEach(() => {
  propose.mockReset().mockResolvedValue({ applied: [table("new", "T21")], blocked: [] });
  onApplied.mockReset();
  onEscape.mockReset();
});

describe("FloorPlanProposalPanel", () => {
  it("lists each row with its verb, checked, and outlines it on the canvas", () => {
    setup();

    expect(box(/Add T21/)).toBeChecked();
    expect(box(/Change P1/)).toBeChecked();
    expect(box(/Remove B4/)).toBeChecked();
    expect(screen.getByText(/Seats 4 → 2/)).toBeInTheDocument();
    expect(onGhostKinds).toHaveBeenLastCalledWith(["add", "change", "remove"]);
    expect(applyButton()).toHaveTextContent("Apply 3 changes");
  });

  it("toggles a row by keyboard and sends only the checked rows", async () => {
    const user = userEvent.setup();
    setup();

    act(() => box(/Change P1/).focus());
    await user.keyboard(" ");
    expect(box(/Change P1/)).not.toBeChecked();
    await user.click(applyButton());

    await waitFor(() => expect(propose).toHaveBeenCalledTimes(1));
    expect(propose).toHaveBeenCalledWith("fp1", { rows: [ADD, REMOVE] });
  });

  it("selects and clears every row at once", async () => {
    const user = userEvent.setup();
    setup();

    await user.click(box(/Select all/));
    expect(box(/Add T21/)).not.toBeChecked();
    expect(applyButton()).toBeDisabled();
    await user.click(box(/Select all/));
    expect(box(/Remove B4/)).toBeChecked();
  });

  it("refetches the plan, clears the proposal and reports the count on success", async () => {
    const user = userEvent.setup();
    setup();
    const invalidate = vi.spyOn(client, "invalidateQueries");

    await user.click(applyButton());

    await waitFor(() => expect(screen.queryByRole("region")).not.toBeInTheDocument());
    expect(invalidate).toHaveBeenCalled();
    expect(onApplied).toHaveBeenCalledWith({ count: 3, tableId: "new" });
  });

  it("lists a blocked table's bookings with how to fix it, and disables Apply", () => {
    setup(BLOCKED);

    const blocked = screen.getByRole("group", { name: "Blocked (1)" });
    expect(blocked).toHaveTextContent("T7 not removed: 1 upcoming reservation");
    expect(blocked).toHaveTextContent(/Ana Ruiz.*party of 4/);
    expect(blocked).toHaveTextContent(
      "Move or cancel these bookings, or ask chat to leave T7 alone."
    );
    const link = within(blocked).getByRole("link", { name: /Open reservation.*Ana Ruiz/ });
    expect(link).toHaveAttribute("href", expect.stringContaining("selected=r1"));
    expect(link).toHaveAttribute("target", "_blank");
    expect(screen.queryByRole("checkbox", { name: /T7/ })).not.toBeInTheDocument();
    expect(applyButton()).toBeDisabled();
    expect(screen.getByText("Fix the blocked table to apply.")).toBeInTheDocument();
    expect(onGhostKinds).toHaveBeenLastCalledWith(["add", "blocked"]);
  });

  it("says a guest is booking a held table", () => {
    setup({
      ...BLOCKED,
      blocked: [{ tableId: "t7", tableName: "T7", reason: "being_booked", bookings: [] }],
    });

    expect(screen.getByText("T7 not changed: a guest is booking it right now")).toBeInTheDocument();
    expect(applyButton()).toBeDisabled();
  });

  it("says to keep the seats up when a party is larger than the new count", () => {
    setup({
      ...PLAIN,
      rows: [CHANGE],
      blocked: [{ ...BLOCKED_ROW, tableId: "t1", tableName: "P1", reason: "seats_below_party" }],
    });

    expect(screen.getByRole("group", { name: "Blocked (1)" })).toHaveTextContent(
      "Keep P1 at 4 seats or more, or move the booking first."
    );
  });

  it("discards without writing anything", async () => {
    const user = userEvent.setup();
    setup();

    await user.click(screen.getByRole("button", { name: "Discard" }));

    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    expect(propose).not.toHaveBeenCalled();
    expect(onGhostKinds).toHaveBeenLastCalledWith([]);
  });

  it("returns to the chat on Escape and keeps the proposal", async () => {
    const user = userEvent.setup();
    setup();

    act(() => box(/Add T21/).focus());
    await user.keyboard("{Escape}");

    expect(onEscape).toHaveBeenCalledTimes(1);
    expect(box(/Add T21/)).toBeInTheDocument();
  });

  it("unchecks a row whose table changed, and sends its new version once re-checked", async () => {
    const user = userEvent.setup();
    const { rerender } = setup();

    rerender([table("t1", "P1", "v2"), TABLES[1]!, TABLES[2]!]);

    expect(box(/Change P1/)).not.toBeChecked();
    expect(screen.getByText(/Changed since proposed/)).toBeInTheDocument();

    await user.click(box(/Change P1/));
    await user.click(applyButton());

    await waitFor(() => expect(propose).toHaveBeenCalledTimes(1));
    expect(propose.mock.calls[0]![1].rows[1]).toEqual({ ...CHANGE, baseUpdatedAt: "v2" });
  });

  it("cannot re-check a row whose table has left the plan", () => {
    const { rerender } = setup();

    rerender([TABLES[0]!, TABLES[2]!]);

    expect(box(/Remove/)).toBeDisabled();
    expect(box(/Remove/)).not.toBeChecked();
  });

  it("moves rows a new booking holds to Blocked, with nothing saved", async () => {
    const user = userEvent.setup();
    propose.mockRejectedValue(
      conflict({
        code: "blocked",
        blocked: [{ ...BLOCKED_ROW, tableId: "t2", tableName: "B4" }],
      })
    );
    setup();

    await user.click(applyButton());

    const blocked = await screen.findByRole("group", { name: "Blocked (1)" });
    expect(blocked).toHaveTextContent("B4 not removed");
    expect(blocked).toHaveTextContent("Move or cancel these bookings");
    expect(screen.queryByRole("checkbox", { name: /Remove B4/ })).not.toBeInTheDocument();
    expect(applyButton()).toBeDisabled();
    expect(onApplied).not.toHaveBeenCalled();
  });

  it("refetches on a stale answer and lets the manager retry", async () => {
    const user = userEvent.setup();
    propose.mockRejectedValueOnce(conflict({ code: "stale", staleTableIds: ["t1"] }));
    setup();
    const invalidate = vi.spyOn(client, "invalidateQueries");

    await user.click(applyButton());

    expect(await screen.findByText(/changed since this was proposed/i)).toBeInTheDocument();
    expect(invalidate).toHaveBeenCalled();
    expect(applyButton()).toBeEnabled();
  });

  it("keeps the panel and offers Retry when the save fails", async () => {
    const user = userEvent.setup();
    propose.mockRejectedValueOnce(new Error("offline"));
    setup();

    await user.click(applyButton());
    await user.click(await screen.findByRole("button", { name: /retry/i }));

    await waitFor(() => expect(onApplied).toHaveBeenCalled());
    expect(propose).toHaveBeenCalledTimes(2);
  });

  it("shows nothing for another plan's proposal", () => {
    setup({ ...PLAIN, floorPlanId: "other" });

    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });
});
