import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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

function renderPanel() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TableCombinationsPanel venueId="v1" tables={TABLES} />
    </QueryClientProvider>
  );
}

describe("TableCombinationsPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
    await waitFor(() => {
      expect(mockDelete).toHaveBeenCalledWith("v1", "comb-1");
    });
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
});
