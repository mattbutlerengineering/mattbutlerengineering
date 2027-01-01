import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { goAhead } from "../../test/answer-question.js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Table, TableCombination } from "@mbe/types";
import { TableCombinationsPanel } from "./TableCombinationsPanel.js";

const mockList = vi.fn();
const mockCreate = vi.fn();
const mockUpdate = vi.fn();
const mockDelete = vi.fn();

vi.mock("../../hooks/useApiClient.js", () => ({
  useApiClient: () => ({
    tableCombinations: {
      list: mockList,
      create: mockCreate,
      update: mockUpdate,
      delete: mockDelete,
    },
  }),
}));

const TABLES: Table[] = [
  {
    id: "t1",
    name: "Table 1",
    tableNumber: "T1",
    capacity: 4,
    minCovers: 1,
    maxCovers: 4,
    location: null,
    isActive: true,
    priority: 0,
    status: "AVAILABLE",
    venueId: "v1",
    floorPlanId: "fp1",
    sectionId: null,
    features: [],
    shapeMetadata: null,
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
  },
  {
    id: "t2",
    name: "Table 2",
    tableNumber: "T2",
    capacity: 4,
    minCovers: 1,
    maxCovers: 4,
    location: null,
    isActive: true,
    priority: 1,
    status: "AVAILABLE",
    venueId: "v1",
    floorPlanId: "fp1",
    sectionId: null,
    features: [],
    shapeMetadata: null,
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
  },
];

const COMBO: TableCombination = {
  id: "comb-1",
  venueId: "v1",
  name: "T1 + T2",
  tableIds: ["t1", "t2"],
  minSeats: 5,
  maxSeats: 8,
  isActive: true,
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-01T00:00:00.000Z",
};

function renderPanel(tables: Table[] = TABLES) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TableCombinationsPanel venueId="v1" tables={tables} />
    </QueryClientProvider>
  );
}

describe("TableCombinationsPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("says the combinations could not be loaded instead of that there are none (#14509)", async () => {
    mockList.mockRejectedValueOnce(new Error("offline")).mockResolvedValue([COMBO]);
    renderPanel();
    expect(await screen.findByText("Couldn't load table combinations")).toBeInTheDocument();
    expect(screen.queryByText("No joinable table combinations yet.")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("T1 + T2")).toBeInTheDocument();
  });

  it("does not show the empty-combinations message while combinations are still loading", () => {
    mockList.mockReturnValue(new Promise<TableCombination[]>(() => undefined));

    renderPanel();

    expect(screen.queryByText("No joinable table combinations yet.")).toBeNull();
  });

  it("names tables that are not on this plan instead of showing raw table ids", async () => {
    mockList.mockResolvedValue([
      { ...COMBO, id: "comb-2", name: "Patio pair", tableIds: ["patio-1", "t2"] },
    ]);

    renderPanel();

    expect(await screen.findByText("Patio pair")).toBeInTheDocument();
    expect(screen.getByText(/table not on this plan \+ T2/)).toBeInTheDocument();
    expect(screen.queryByText(/patio-1/)).toBeNull();
    // Still listed and deletable: its plan may have been deleted.
    expect(screen.getByRole("button", { name: /delete/i })).toBeInTheDocument();
  });

  it("renders existing combinations and toggles/deletes them", async () => {
    mockList.mockResolvedValue([COMBO]);
    mockUpdate.mockResolvedValue({ ...COMBO, isActive: false });
    mockDelete.mockResolvedValue(undefined);

    renderPanel();

    expect(await screen.findByText("T1 + T2")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /disable/i }));
    await waitFor(() => {
      expect(mockUpdate).toHaveBeenCalledWith("v1", "comb-1", { isActive: false });
    });

    fireEvent.click(screen.getByRole("button", { name: /delete/i }));
    goAhead("Delete");
    await waitFor(() => {
      expect(mockDelete).toHaveBeenCalledWith("v1", "comb-1");
    });
  });

  it.each([
    ["delete", mockDelete],
    ["disable", mockUpdate],
  ])("shows why %s was refused (ADR-044)", async (action, mock) => {
    const detail = "This combination has upcoming bookings. Cancel them, then try again.";
    mockList.mockResolvedValue([COMBO]);
    mock.mockRejectedValue(
      Object.assign(new Error(detail), { category: "conflict", problemDetails: { detail } })
    );
    renderPanel();
    await screen.findByText("T1 + T2");

    fireEvent.click(screen.getByRole("button", { name: new RegExp(action, "i") }));
    if (action === "delete") goAhead(/delete/i);

    expect(await screen.findByRole("alert")).toHaveTextContent(detail);
  });

  it("validates minimum two tables and creates a combination", async () => {
    mockList.mockResolvedValue([]);
    mockCreate.mockResolvedValue(COMBO);

    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: /add combination/i }));
    fireEvent.change(screen.getByLabelText(/combination name/i), { target: { value: "Party 8" } });
    fireEvent.click(screen.getByRole("button", { name: /save combination/i }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(mockCreate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "T1" }));
    fireEvent.click(screen.getByRole("button", { name: "T2" }));
    fireEvent.click(screen.getByRole("button", { name: /save combination/i }));

    await waitFor(() => {
      expect(mockCreate).toHaveBeenCalledWith("v1", {
        name: "Party 8",
        tableIds: ["t1", "t2"],
        minSeats: 5,
        maxSeats: 8,
      });
    });
  });

  describe("suggested guest range (#14588)", () => {
    const min = () => screen.getByLabelText("Min guests");
    const max = () => screen.getByLabelText("Max guests");

    function pickBoth(seats: [Partial<Table>, Partial<Table>]) {
      mockList.mockResolvedValue([]);
      mockCreate.mockResolvedValue(COMBO);
      renderPanel(TABLES.map((table, i) => ({ ...table, ...seats[i] })));
      fireEvent.click(screen.getByRole("button", { name: /add combination/i }));
      fireEvent.click(screen.getByRole("button", { name: "T1" }));
      fireEvent.click(screen.getByRole("button", { name: "T2" }));
    }

    it.each([
      ["two 2-tops", { capacity: 2, maxCovers: null }, { capacity: 2, maxCovers: null }, 3, 4],
      ["a 6-top that squeezes 7 and a 4-top", { capacity: 6, maxCovers: 7 }, {}, 8, 11],
    ])("is what the picked tables seat: %s", (_label, first, second, wantMin, wantMax) => {
      pickBoth([first, second]);
      expect(min()).toHaveValue(wantMin);
      expect(max()).toHaveValue(wantMax);
    });

    it("keeps a typed limit when the tables change, and starts fresh after a save", async () => {
      pickBoth([{}, {}]);
      fireEvent.change(max(), { target: { value: "7" } });
      fireEvent.click(screen.getByRole("button", { name: "T2" }));
      fireEvent.click(screen.getByRole("button", { name: "T2" }));
      expect(max()).toHaveValue(7);

      fireEvent.change(screen.getByLabelText(/combination name/i), { target: { value: "Pair" } });
      fireEvent.click(screen.getByRole("button", { name: /save combination/i }));
      fireEvent.click(await screen.findByRole("button", { name: /add combination/i }));
      expect(max()).toHaveValue(null);
    });
  });

  it("ignores synchronous double-click while creating a combination", async () => {
    const resolvers: Array<(value: TableCombination) => void> = [];
    mockList.mockResolvedValue([]);
    mockCreate.mockImplementation(
      () =>
        new Promise<TableCombination>((resolve) => {
          resolvers.push(resolve);
        })
    );

    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: /add combination/i }));
    fireEvent.change(screen.getByLabelText(/combination name/i), { target: { value: "Party 8" } });
    fireEvent.click(screen.getByRole("button", { name: "T1" }));
    fireEvent.click(screen.getByRole("button", { name: "T2" }));
    const saveBtn = screen.getByRole("button", { name: /save combination/i });
    act(() => {
      saveBtn.click();
      saveBtn.click();
    });

    await waitFor(() => expect(mockCreate.mock.calls.length).toBeGreaterThanOrEqual(1));
    await Promise.resolve();
    await Promise.resolve();
    expect(mockCreate).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvers[0]!(COMBO);
    });
    expect(await screen.findByRole("button", { name: /add combination/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /add combination/i }));
    fireEvent.change(screen.getByLabelText(/combination name/i), { target: { value: "Party 6" } });
    fireEvent.click(screen.getByRole("button", { name: "T1" }));
    fireEvent.click(screen.getByRole("button", { name: "T2" }));
    fireEvent.click(screen.getByRole("button", { name: /save combination/i }));
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(2));
  });

  it("forgets a picked table that is no longer on the plan (#14892)", async () => {
    mockList.mockResolvedValue([]);
    mockCreate.mockResolvedValue(COMBO);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const panel = (tables: Table[]) => (
      <QueryClientProvider client={qc}>
        <TableCombinationsPanel venueId="v1" tables={tables} />
      </QueryClientProvider>
    );
    const third: Table = { ...TABLES[0]!, id: "t3", name: "Table 3", tableNumber: "T3" };
    const { rerender } = render(panel([...TABLES, third]));
    fireEvent.click(screen.getByRole("button", { name: /add combination/i }));
    fireEvent.change(screen.getByLabelText(/combination name/i), { target: { value: "Pair" } });
    fireEvent.click(screen.getByRole("button", { name: "T1" }));
    fireEvent.click(screen.getByRole("button", { name: "T3" }));

    rerender(panel(TABLES));
    fireEvent.click(screen.getByRole("button", { name: /save combination/i }));
    expect(screen.getByRole("alert")).toHaveTextContent(/at least two/i);
    expect(mockCreate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "T2" }));
    fireEvent.click(screen.getByRole("button", { name: /save combination/i }));
    await waitFor(() =>
      expect(mockCreate).toHaveBeenCalledWith(
        "v1",
        expect.objectContaining({ tableIds: ["t1", "t2"] })
      )
    );
  });

  it("resets the draft and selected table IDs when venueId changes", () => {
    mockList.mockResolvedValue([]);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <TableCombinationsPanel venueId="v1" tables={TABLES} />
      </QueryClientProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: /add combination/i }));
    fireEvent.change(screen.getByLabelText(/combination name/i), { target: { value: "Party 8" } });
    fireEvent.click(screen.getByRole("button", { name: "T1" }));
    fireEvent.click(screen.getByRole("button", { name: "T2" }));

    rerender(
      <QueryClientProvider client={qc}>
        <TableCombinationsPanel venueId="v2" tables={TABLES} />
      </QueryClientProvider>
    );

    expect(screen.queryByLabelText(/combination name/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /add combination/i }));
    expect(screen.getByLabelText(/combination name/i)).toHaveValue("");
    expect(screen.getByRole("button", { name: "T1" })).toHaveAttribute("aria-pressed", "false");
  });
});
