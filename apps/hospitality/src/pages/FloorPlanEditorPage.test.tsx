import { describe, it, expect, vi, beforeEach } from "vitest";
import { identityOf } from "../resource-identity/registry.js";
import { ERROR_COPY } from "../lib/describe-api-error.js";
import { act, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { ApiClientError } from "@mbe/api-client";
import React from "react";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { FloorPlan, Table } from "@mbe/types";
import { RecordCrumbContext } from "../components/availability/record-crumb.js";

/* ── Mock react-router (preserve MemoryRouter/Routes/Route) ─ */

const mockNavigate = vi.fn();

vi.mock("react-router", async () => {
  const actual = await vi.importActual("react-router");
  return {
    ...actual,
    useNavigate: () => mockNavigate,
    useBlocker: vi.fn().mockReturnValue({ state: "unblocked" }),
  };
});

/* ── Mock TQ hooks ────────────────────────────────────────────── */

const mockGetById = vi.fn();
const mockBulkUpdatePositions = vi.fn();
const mockSetActive = vi.fn();
const mockUpdate = vi.fn();
const mockSectionsList = vi.fn();
const mockSectionsUpdate = vi.fn();
const mockTablesCreate = vi.fn();
const mockTablesDelete = vi.fn();
const mockTablesUpdate = vi.fn();
const mockTablesList = vi.fn();
const mockReservationsList = vi.fn();
const mockTeamGet = vi.fn();
const mockTableCombinationsList = vi.fn().mockResolvedValue([]);
const mockTableCombinationsCreate = vi.fn();
const mockTableCombinationsUpdate = vi.fn();
const mockTableCombinationsDelete = vi.fn();

vi.mock("../hooks/useApiClient.js", () => ({
  useApiClient: vi.fn(() => ({
    floorPlans: {
      getById: mockGetById,
      bulkUpdatePositions: mockBulkUpdatePositions,
      setActive: mockSetActive,
      update: mockUpdate,
    },
    floorPlanSections: { list: mockSectionsList, update: mockSectionsUpdate },
    tables: {
      create: mockTablesCreate,
      delete: mockTablesDelete,
      update: mockTablesUpdate,
      list: mockTablesList,
    },
    reservations: { list: mockReservationsList },
    venueTeam: { get: mockTeamGet },
    tableCombinations: {
      list: mockTableCombinationsList,
      create: mockTableCombinationsCreate,
      update: mockTableCombinationsUpdate,
      delete: mockTableCombinationsDelete,
    },
  })),
}));

vi.mock("../components/floor-plan/WallsPanel.js", () => ({
  WallsPanel: ({
    walls,
    onChange,
  }: {
    walls: { id: string }[];
    onChange: (w: unknown[]) => void;
  }) => (
    <div>
      <span data-testid="wall-count">{walls.length}</span>
      <button
        onClick={() =>
          onChange([...walls, { id: "wall-9", x1: 0, y1: 0, x2: 100, y2: 0, thickness: 8 }])
        }
      >
        Stub add wall
      </button>
      <button type="button" onClick={() => onChange(walls.slice(0, -1))}>
        Stub remove last wall
      </button>
    </div>
  ),
}));

/* ── Mock useTableStatuses (SSESyncProvider isn't mounted in these tests) ── */

const mockUseTableStatuses = vi.fn(() => ({
  statuses: new Map<string, string>(),
  isStale: false,
}));

vi.mock("../hooks/useSSESync.js", () => ({
  useTableStatuses: () => mockUseTableStatuses(),
}));

/* ── Mock the On My Way badge source (needs reservations + the SSE provider) ── */

const mockGuestSignalBadges = vi.fn(
  (): ReadonlyMap<string, { minutes: number; eta: string; held: boolean }> => new Map()
);

vi.mock("../hooks/useTableGuestSignalBadges.js", () => ({
  useTableGuestSignalBadges: (venueId: string | undefined) => {
    void venueId;
    return mockGuestSignalBadges();
  },
}));

/* ── Mock floor-plan components ───────────────────────────────── */

const mockFloorPlanCanvasOnTableMove = vi.fn();
const mockFloorPlanCanvasOnTableSelect = vi.fn();

vi.mock("../components/floor-plan/index.js", () => ({
  FloorPlanCanvas: ({
    tables,
    onTableMove,
    onTableSelect,
    selectedTableId,
    floorPlan: _fp,
    readOnly: _ro,
    tableStatuses,
    isStale,
    guestSignalBadges,
    onDeleteRequest,
    sections,
  }: {
    sections?: { id: string; name: string; color: string; floorMaterial?: string | null }[];
    onDeleteRequest?: (id: string) => void;
    tables: Table[];
    onTableMove: (id: string, x: number, y: number) => void;
    onTableSelect: (id: string | null) => void;
    selectedTableId: string | null;
    floorPlan: FloorPlan;
    readOnly?: boolean;
    tableStatuses?: ReadonlyMap<string, string>;
    isStale?: boolean;
    guestSignalBadges?: ReadonlyMap<string, { minutes: number }>;
  }) => (
    <div
      data-testid="floor-plan-canvas"
      data-selected={selectedTableId}
      data-stale={isStale}
      data-sections={sections?.map((z) => `${z.name}:${z.color}`).join(",")}
      data-materials={sections?.map((z) => z.floorMaterial ?? "").join(",")}
    >
      {/* Stands in for the real canvas's focus-scoped Delete/Backspace handling. */}
      <button
        data-testid="canvas-delete-key"
        onClick={() => selectedTableId && onDeleteRequest?.(selectedTableId)}
      />
      {tables.map((t) => (
        <button
          key={t.id}
          data-testid={`canvas-table-${t.id}`}
          data-status={tableStatuses?.get(t.id)}
          data-late-minutes={guestSignalBadges?.get(t.id)?.minutes}
          onClick={() => {
            onTableMove(t.id, 200, 300);
            mockFloorPlanCanvasOnTableMove(t.id, 200, 300);
          }}
          onFocus={() => {
            onTableSelect(t.id);
            mockFloorPlanCanvasOnTableSelect(t.id);
          }}
        >
          {t.name}
        </button>
      ))}
    </div>
  ),
  AddTableDialog: ({
    onSubmit,
    onClose,
    venueId: _venueId,
    floorPlanId: _fpId,
  }: {
    onSubmit: (data: {
      name: string;
      capacity: number;
      minCovers: number;
      venueId: string;
      floorPlanId: string;
      shapeMetadata: object;
    }) => Promise<void>;
    onClose: () => void;
    venueId: string;
    floorPlanId: string;
  }) => (
    <div data-testid="add-table-dialog" role="dialog">
      <button
        onClick={() =>
          onSubmit({
            name: "New Table",
            capacity: 4,
            minCovers: 1,
            venueId: "venue-1",
            floorPlanId: "fp-1",
            shapeMetadata: { x: 400, y: 300, width: 80, height: 60, shape: "rectangle" },
          })
        }
      >
        Submit Table
      </button>
      <button onClick={onClose}>Close Dialog</button>
    </div>
  ),
}));

/* ── Mock Rialto components ───────────────────────────────────── */

vi.mock("@mattbutlerengineering/rialto", () => ({
  Skeleton: () => <div data-testid="skeleton" />,
  SkeletonGroup: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  Badge: ({ children }: { children?: React.ReactNode }) => <span>{children}</span>,
  // ResourceChip resolves its glyph through getIcon; no glyph is fine here.
  getIcon: () => undefined,
  Button: ({
    children,
    onClick,
    disabled,
    className: _className,
    "aria-label": ariaLabel,
  }: {
    children?: React.ReactNode;
    onClick?: () => void;
    disabled?: boolean;
    className?: string;
    "aria-label"?: string;
  }) => (
    <button onClick={onClick} disabled={disabled} aria-label={ariaLabel}>
      {children}
    </button>
  ),
  Heading: ({
    children,
    className: _className,
  }: {
    children: React.ReactNode;
    className?: string;
  }) => <h1>{children}</h1>,
  Stack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Text: ({
    children,
    className: _className,
  }: {
    children: React.ReactNode;
    className?: string;
  }) => <span>{children}</span>,
  Input: ({
    label,
    error: _error,
    hint,
    ...rest
  }: {
    label: string;
    error?: boolean;
    hint?: string;
  } & React.InputHTMLAttributes<HTMLInputElement>) => (
    <label>
      {label}
      <input {...rest} />
      {hint && <span>{hint}</span>}
    </label>
  ),
  Select: ({
    label,
    options,
    value,
    onChange,
  }: {
    label: string;
    options: { value: string; label: string }[];
    value?: string;
    onChange?: (value: string) => void;
  }) => (
    <label>
      {label}
      <select value={value} onChange={(e) => onChange?.(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  ),
  Checkbox: ({
    label,
    description,
    checked,
    onCheckedChange,
    disabled,
  }: {
    label: string;
    description?: string;
    checked: boolean;
    onCheckedChange: (checked: boolean) => void;
    disabled?: boolean;
  }) => (
    <label>
      {label}
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onCheckedChange(e.target.checked)}
      />
      {description && <span>{description}</span>}
    </label>
  ),
  Toggle: ({
    label,
    checked,
    onCheckedChange,
    disabled,
    "aria-label": ariaLabel,
  }: {
    label?: string;
    checked?: boolean;
    onCheckedChange?: (checked: boolean) => void;
    disabled?: boolean;
    "aria-label"?: string;
  }) => (
    <label>
      <input
        type="checkbox"
        role="switch"
        aria-label={ariaLabel}
        checked={checked ?? false}
        disabled={disabled}
        onChange={(e) => onCheckedChange?.(e.target.checked)}
      />
      {label}
    </label>
  ),
  ConfirmDialog: ({
    open,
    title,
    onConfirm,
    onCancel,
    confirmLabel,
    cancelLabel,
    description: _description,
    variant: _variant,
  }: {
    open: boolean;
    title: string;
    onConfirm: () => void;
    onCancel: () => void;
    confirmLabel?: string;
    cancelLabel?: string;
    description?: string;
    variant?: string;
  }) =>
    open ? (
      <div role="dialog" aria-label={title}>
        <button onClick={onCancel}>{cancelLabel ?? "Stay"}</button>
        <button onClick={onConfirm}>{confirmLabel ?? "Leave"}</button>
      </div>
    ) : null,
}));

/* ── Mock SectionMaterialPicker ───────────────────────────────── */
// Its own test covers the rialto Select; here we only need the two callbacks
// the page wires up — pick a material, and clear one.

vi.mock("../components/floor-plan/SectionMaterialPicker.js", () => ({
  SectionMaterialPicker: ({
    section,
    onChange,
    disabled,
  }: {
    section: { id: string; name: string; floorMaterial?: string | null };
    onChange: (m: string | null) => void;
    disabled?: boolean;
  }) => (
    <span data-testid={`material-picker-${section.id}`} data-value={section.floorMaterial ?? ""}>
      <button disabled={disabled} onClick={() => onChange("tile")}>
        {`Pick tile for ${section.name}`}
      </button>
      <button disabled={disabled} onClick={() => onChange(null)}>
        {`Clear floor for ${section.name}`}
      </button>
    </span>
  ),
}));

vi.mock("../components/floor-plan/PlanFloorMaterialPicker.js", () => ({
  PlanFloorMaterialPicker: ({
    value,
    onChange,
    disabled,
  }: {
    value?: string | null;
    onChange: (m: string | null) => void;
    disabled?: boolean;
  }) => (
    <span data-testid="plan-floor-picker" data-value={value ?? ""}>
      <button disabled={disabled} onClick={() => onChange("marble")}>
        Pick marble for room
      </button>
      <button disabled={disabled} onClick={() => onChange(null)}>
        Clear room floor
      </button>
    </span>
  ),
}));

/* ── Mock ErrorRetryBanner ────────────────────────────────────── */

vi.mock("../components/ErrorRetryBanner.js", () => ({
  ErrorRetryBanner: ({ error, onRetry }: { error: string; onRetry: () => void }) => (
    <div data-testid="error-retry-banner">
      <span>{error}</span>
      <button onClick={onRetry}>Retry</button>
    </div>
  ),
}));

/* ── Fixtures ─────────────────────────────────────────────────── */

const FLOOR_PLAN: FloorPlan = {
  id: "fp-1",
  venueId: "venue-1",
  name: "Main Dining",
  isActive: false,
  layoutJson: { width: 800, height: 600 },
  tables: [],
  createdAt: "2025-01-01T00:00:00Z",
  updatedAt: "2025-01-01T00:00:00Z",
};

const TABLE_A: Table = {
  id: "table-a",
  name: "Table A",
  tableNumber: "A1",
  capacity: 4,
  minCovers: 1,
  maxCovers: 4,
  location: "Window",
  isActive: true,
  priority: 0,
  status: "AVAILABLE",
  venueId: "venue-1",
  floorPlanId: "fp-1",
  shapeMetadata: { x: 100, y: 200, width: 80, height: 60, shape: "rectangle" },
  createdAt: "2025-01-01T00:00:00Z",
  updatedAt: "2025-01-01T00:00:00Z",
};

const TABLE_B: Table = {
  id: "table-b",
  name: "Table B",
  tableNumber: "B2",
  capacity: 2,
  minCovers: 1,
  maxCovers: 2,
  location: null,
  isActive: true,
  priority: 1,
  status: "AVAILABLE",
  venueId: "venue-1",
  floorPlanId: "fp-1",
  shapeMetadata: { x: 300, y: 200, width: 80, height: 60, shape: "rectangle" },
  createdAt: "2025-01-01T00:00:00Z",
  updatedAt: "2025-01-01T00:00:00Z",
};

function createWrapper(
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
) {
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return React.createElement(QueryClientProvider, { client: queryClient }, children);
  };
}

function renderPage(
  id = "fp-1",
  search = "",
  queryClient?: QueryClient,
  setLabel: (label: string | null) => void = vi.fn()
) {
  const Wrapper = createWrapper(queryClient);
  return render(
    <Wrapper>
      <MemoryRouter initialEntries={[`/availability/floor-plans/${id}${search}`]}>
        <Routes>
          <Route
            path="/availability/floor-plans/:id"
            element={
              <RecordCrumbContext.Provider value={{ label: null, setLabel }}>
                <FloorPlanEditorPage />
              </RecordCrumbContext.Provider>
            }
          />
        </Routes>
      </MemoryRouter>
    </Wrapper>
  );
}

// Lazy import so mocks are registered first
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let FloorPlanEditorPage: (...args: any[]) => React.ReactNode;

beforeEach(async () => {
  vi.clearAllMocks();
  mockUseTableStatuses.mockReturnValue({ statuses: new Map(), isStale: false });
  mockGuestSignalBadges.mockReturnValue(new Map());
  mockSectionsList.mockResolvedValue([]);
  mockTablesList.mockResolvedValue({ data: [] });
  mockReservationsList.mockResolvedValue({ data: [] });
  mockTeamGet.mockResolvedValue({ viewerRole: "manager" });
  const mod = await import("./FloorPlanEditorPage.js");
  FloorPlanEditorPage = mod.FloorPlanEditorPage;
});

/* ── Tests ────────────────────────────────────────────────────── */

describe("FloorPlanEditorPage", () => {
  describe("rehearsal mode (#7373)", () => {
    it("explains in words when the plan can't be loaded (#15112)", async () => {
      mockGetById.mockRejectedValue(new Error("GET /floor-plans/fp-1 failed"));
      renderPage("fp-1", "?rehearsal=true");
      expect(await screen.findByText(ERROR_COPY.unknown.detail)).toBeInTheDocument();
      expect(screen.queryByText("GET /floor-plans/fp-1 failed")).toBeNull();
    });

    it("shows the banner and a read-only canvas with no editing controls or API writes", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A, TABLE_B] });
      renderPage("fp-1", "?rehearsal=true");

      await waitFor(() => {
        expect(screen.getByTestId("rehearsal-banner")).toBeDefined();
      });
      expect(screen.queryByText("+ Add Table")).toBeNull();
      expect(screen.queryByText("Set as Active")).toBeNull();
      for (const write of [
        mockBulkUpdatePositions,
        mockSetActive,
        mockUpdate,
        mockSectionsUpdate,
        mockTablesCreate,
        mockTablesDelete,
      ]) {
        expect(write).not.toHaveBeenCalled();
      }
    });

    it("has no banner outside rehearsal mode", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A] });
      renderPage();
      await waitFor(() => expect(screen.getByText("Main Dining")).toBeDefined());
      expect(screen.queryByTestId("rehearsal-banner")).toBeNull();
    });
  });

  describe("page load", () => {
    it("shows a loading skeleton, not a spinner, initially", () => {
      // Never resolves during this test
      mockGetById.mockReturnValue(new Promise(() => {}));
      renderPage();
      expect(screen.getByRole("status")).toBeDefined();
    });

    it("renders floor plan name after loading", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A] });
      renderPage();

      await waitFor(() => {
        expect(screen.getByText("Main Dining")).toBeDefined();
      });
    });

    it("lists tables in number order, however the plan returns them (#14442)", async () => {
      const row = (n: string) => ({ ...TABLE_A, id: `t-${n}`, name: `Table ${n}`, tableNumber: n });
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [row("10"), row("2"), row("1")] });
      renderPage();
      const list = await screen.findByTestId("floor-plan-table-list");
      expect(
        within(list)
          .getAllByRole("button")
          .map((b) => b.textContent)
      ).toEqual(["1", "2", "10"]);
    });

    it("renders all tables in the sidebar list", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A, TABLE_B] });
      renderPage();

      await waitFor(() => {
        expect(screen.getByText("A1")).toBeDefined();
        expect(screen.getByText("B2")).toBeDefined();
      });
    });

    it("shows error banner when API fails", async () => {
      mockGetById.mockRejectedValue(new Error("Network error"));
      renderPage();

      await waitFor(() => {
        expect(screen.getByTestId("error-retry-banner")).toBeDefined();
        expect(screen.getByText(ERROR_COPY.unknown.detail)).toBeDefined();
        expect(screen.queryByText("Network error")).toBeNull();
      });
    });

    it("keeps the plan on screen when a refresh fails, but not once it is gone (#14654)", async () => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A] });
      const setLabel = vi.fn();
      renderPage("fp-1", "", queryClient, setLabel);
      await waitFor(() => expect(screen.getByText("A1")).toBeDefined());
      expect(setLabel).toHaveBeenLastCalledWith(FLOOR_PLAN.name);

      mockGetById.mockRejectedValue(new Error("offline"));
      await act(() => queryClient.invalidateQueries());
      await waitFor(() => expect(screen.getByTestId("error-retry-banner")).toBeDefined());
      expect(screen.getByText("A1")).toBeDefined();
      // In the app's words, not the raw error.
      expect(screen.queryByText("offline")).toBeNull();

      mockGetById.mockRejectedValue(
        new ApiClientError(
          { type: "about:blank", title: "Not Found", status: 404, detail: "x" },
          "GET",
          "/x"
        )
      );
      await act(() => queryClient.invalidateQueries());
      await waitFor(() => expect(screen.queryByText("A1")).toBeNull());
      expect(setLabel).toHaveBeenLastCalledWith(null);
    });

    it("retries fetch when retry button is clicked", async () => {
      mockGetById
        .mockRejectedValueOnce(new Error("Timeout"))
        .mockResolvedValue({ ...FLOOR_PLAN, tables: [] });
      renderPage();

      await waitFor(() => {
        expect(screen.getByTestId("error-retry-banner")).toBeDefined();
      });

      fireEvent.click(screen.getByText("Retry"));

      await waitFor(() => {
        expect(mockGetById).toHaveBeenCalledTimes(2);
      });
    });

    it("shows floor plan not found when floor plan is null", async () => {
      mockGetById.mockRejectedValue(
        new ApiClientError(
          { type: "about:blank", title: "Not Found", status: 404, detail: "no row" },
          "GET",
          "/x"
        )
      );
      renderPage();

      await waitFor(() => {
        expect(screen.getByText("Floor plan not found")).toBeDefined();
      });
    });

    it("shows Active badge when floor plan is active", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, isActive: true, tables: [] });
      renderPage();

      await waitFor(() => {
        expect(screen.getByText("Active")).toBeDefined();
      });
    });

    it("shows Set as Active button when floor plan is not active", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, isActive: false, tables: [] });
      renderPage();

      await waitFor(() => {
        expect(screen.getByText("Set as Active")).toBeDefined();
      });
    });

    it("renders Add Table button", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [] });
      renderPage();

      await waitFor(() => {
        expect(screen.getByText("+ Add Table")).toBeDefined();
      });
    });
  });

  describe("table selection", () => {
    it("shows no selection message by default", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A] });
      renderPage();

      await waitFor(() => {
        expect(screen.getByText("Select a table to view details")).toBeDefined();
      });
    });

    it("shows table details when a table is selected from the sidebar", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A] });
      renderPage();

      await waitFor(() => {
        expect(screen.getByText("A1")).toBeDefined();
      });

      // Click table in the sidebar list
      fireEvent.click(screen.getByText("A1"));

      // The sidebar now mounts the editable TableDetailsForm seeded from the table.
      expect(await screen.findByDisplayValue("Window")).toBeDefined();
      expect(screen.queryByText("Select a table to view details")).toBeNull();
    });

    it("seeds capacity and covers fields in the details form", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A] });
      renderPage();

      await waitFor(() => screen.getByText("A1"));
      fireEvent.click(screen.getByText("A1"));

      expect(await screen.findByLabelText(/Capacity/)).toHaveProperty("value", "4");
      expect(screen.getByLabelText(/Min Covers/)).toHaveProperty("value", "1");
      expect(screen.getByLabelText(/Max Covers/)).toHaveProperty("value", "4");
    });

    it("shows position in table details", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A] });
      renderPage();

      await waitFor(() => screen.getByText("A1"));
      fireEvent.click(screen.getByText("A1"));

      expect(await screen.findByText(/x: 100, y: 200/)).toBeDefined();
    });

    describe("table section (#8478)", () => {
      const SECTIONS = [
        { id: "section-main", name: "Main Dining" },
        { id: "section-bar", name: "Bar" },
      ];

      beforeEach(() => {
        mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A] });
        mockSectionsList.mockResolvedValue(SECTIONS);
        mockTablesUpdate.mockResolvedValue({ ...TABLE_A, sectionId: "section-bar" });
      });

      it("lets a Manager move the table into a section", async () => {
        mockTeamGet.mockResolvedValue({ viewerRole: "manager" });
        renderPage();

        await waitFor(() => screen.getByText("A1"));
        fireEvent.click(screen.getByText("A1"));

        const select = await screen.findByLabelText("Section");
        expect(Array.from(select.querySelectorAll("option")).map((o) => o.textContent)).toEqual([
          "No section",
          "Main Dining",
          "Bar",
        ]);
        fireEvent.change(select, { target: { value: "section-bar" } });
        fireEvent.click(screen.getByRole("button", { name: "Save Table" }));

        await waitFor(() =>
          expect(mockTablesUpdate).toHaveBeenCalledWith("table-a", { sectionId: "section-bar" })
        );
      });

      it("hides the Section field from a Host", async () => {
        mockTeamGet.mockResolvedValue({ viewerRole: "host" });
        renderPage();

        await waitFor(() => screen.getByText("A1"));
        fireEvent.click(screen.getByText("A1"));
        await screen.findByDisplayValue("Window");
        await waitFor(() => expect(mockTeamGet).toHaveBeenCalled());

        expect(screen.queryByLabelText("Section")).toBeNull();
      });

      it("hides the Section field until the role has loaded", async () => {
        mockTeamGet.mockReturnValue(new Promise(() => {}));
        renderPage();

        await waitFor(() => screen.getByText("A1"));
        fireEvent.click(screen.getByText("A1"));
        await screen.findByDisplayValue("Window");

        expect(screen.queryByLabelText("Section")).toBeNull();
      });
    });

    it("seeds an empty location field when location is null", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_B] });
      renderPage();

      await waitFor(() => screen.getByText("B2"));
      fireEvent.click(screen.getByText("B2"));

      expect(await screen.findByLabelText(/Location/)).toHaveProperty("value", "");
    });
  });

  describe("edit mode", () => {
    it("save button is disabled initially (no changes)", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [] });
      renderPage();

      await waitFor(() => screen.getByText("Saved"));
      const saveButton = screen.getByText("Saved") as HTMLButtonElement;
      expect(saveButton.disabled).toBe(true);
    });

    it("saves edited walls into layoutJson, keeping the rest of the layout, and loads existing ones", async () => {
      const existing = { id: "wall-1", x1: 0, y1: 0, x2: 50, y2: 0, thickness: 8 };
      mockGetById.mockResolvedValue({
        ...FLOOR_PLAN,
        layoutJson: { width: 800, height: 600, gridSize: 20, walls: [existing] },
        tables: [],
      });
      mockUpdate.mockResolvedValue(FLOOR_PLAN);
      renderPage();

      await waitFor(() => expect(screen.getByTestId("wall-count").textContent).toBe("1"));
      fireEvent.click(screen.getByText("Stub add wall"));
      expect(screen.getByTestId("wall-count").textContent).toBe("2");
      fireEvent.click(screen.getByText("Save Changes"));

      await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
      expect(mockUpdate).toHaveBeenCalledWith("fp-1", {
        layoutJson: {
          width: 800,
          height: 600,
          gridSize: 20,
          walls: [existing, expect.objectContaining({ id: "wall-9" })],
        },
      });
    });

    it("saves on Ctrl+S with Caps Lock on, instead of the browser's Save Page", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [] });
      mockUpdate.mockResolvedValue(FLOOR_PLAN);
      renderPage();

      await waitFor(() => screen.getByText("Saved"));
      fireEvent.click(screen.getByText("Stub add wall"));

      expect(fireEvent.keyDown(window, { key: "S", ctrlKey: true })).toBe(false);
      await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
    });

    describe("walls already saved (#14886)", () => {
      const wall = (id: string) => ({ id, x1: 0, y1: 0, x2: 50, y2: 0, thickness: 8 });
      const added = { id: "wall-9", x1: 0, y1: 0, x2: 100, y2: 0, thickness: 8 };
      const planWith = (...walls: object[]) => ({
        ...FLOOR_PLAN,
        layoutJson: { width: 800, height: 600, walls },
        tables: [],
      });
      const wallCount = () => screen.getByTestId("wall-count").textContent;

      const openAndAddWall = async (plan: object = {}) => {
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        mockGetById.mockResolvedValue({ ...planWith(wall("a")), ...plan });
        renderPage("fp-1", "", queryClient);
        await waitFor(() => expect(wallCount()).toBe("1"));
        fireEvent.click(screen.getByText("Stub add wall"));
        return queryClient;
      };

      it("shows a colleague's later walls instead of offering to save the old ones", async () => {
        const queryClient = await openAndAddWall();
        mockUpdate.mockResolvedValue(FLOOR_PLAN);
        mockGetById.mockResolvedValue(planWith(wall("a"), added));
        fireEvent.click(screen.getByText("Save Changes"));
        await waitFor(() => expect(screen.getByText("Saved")).toBeDefined());

        mockGetById.mockResolvedValue(planWith(wall("a"), added, wall("c"), wall("d")));
        await act(() => queryClient.invalidateQueries());

        await waitFor(() => expect(wallCount()).toBe("4"));
        expect(screen.getByText("Saved")).toBeDefined();
      });

      it("follows a colleague's walls after an edit that was put back by hand", async () => {
        const queryClient = await openAndAddWall();
        fireEvent.click(screen.getByText("Stub remove last wall"));
        expect(wallCount()).toBe("1");

        mockGetById.mockResolvedValue(planWith(wall("a"), wall("c"), wall("d")));
        await act(() => queryClient.invalidateQueries());

        await waitFor(() => expect(wallCount()).toBe("3"));
        expect(screen.getByText("Saved")).toBeDefined();
      });

      it("keeps a wall removed again while the save was on its way", async () => {
        await openAndAddWall();
        let finish = (_plan: unknown) => {};
        mockUpdate.mockReturnValue(new Promise((resolve) => (finish = resolve)));
        mockGetById.mockReturnValue(new Promise(() => {}));
        fireEvent.click(screen.getByText("Save Changes"));
        await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
        fireEvent.click(screen.getByText("Stub remove last wall"));

        await act(async () => finish(FLOOR_PLAN));

        await waitFor(() => expect(screen.getByText("Save Changes")).toBeDefined());
        expect(wallCount()).toBe("1");
      });

      it("does not call a wall removed during the table save saved", async () => {
        await openAndAddWall({ tables: [TABLE_A] });
        let finishTables = () => {};
        mockBulkUpdatePositions.mockReturnValue(
          new Promise<void>((resolve) => (finishTables = resolve))
        );
        mockUpdate.mockResolvedValue(FLOOR_PLAN);
        mockGetById.mockReturnValue(new Promise(() => {}));
        fireEvent.click(screen.getByTestId("canvas-table-table-a"));
        fireEvent.click(screen.getByText("Save Changes"));
        await waitFor(() => expect(mockBulkUpdatePositions).toHaveBeenCalled());
        fireEvent.click(screen.getByText("Stub remove last wall"));

        await act(async () => finishTables());

        await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
        await waitFor(() => expect(screen.getByText("Save Changes")).toBeDefined());
        expect(wallCount()).toBe("1");
      });

      it("keeps the saved walls on screen while the plan is read again", async () => {
        await openAndAddWall();
        mockUpdate.mockResolvedValue(FLOOR_PLAN);
        mockGetById.mockReturnValue(new Promise(() => {}));
        fireEvent.click(screen.getByText("Save Changes"));

        await waitFor(() => expect(screen.getByText("Saved")).toBeDefined());
        expect(wallCount()).toBe("2");
      });

      it("keeps a wall added while the save was on its way", async () => {
        await openAndAddWall();
        let finish = (_plan: unknown) => {};
        mockUpdate.mockReturnValue(new Promise((resolve) => (finish = resolve)));
        mockGetById.mockReturnValue(new Promise(() => {}));
        fireEvent.click(screen.getByText("Save Changes"));
        await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
        fireEvent.click(screen.getByText("Stub add wall"));

        await act(async () => finish(FLOOR_PLAN));

        await waitFor(() => expect(screen.getByText("Save Changes")).toBeDefined());
        expect(wallCount()).toBe("3");
      });
    });

    it("starts from the next plan's own walls when the plan changes under the mounted route", async () => {
      const wall = (id: string) => ({ id, x1: 0, y1: 0, x2: 50, y2: 0, thickness: 8 });
      mockGetById.mockImplementation(async (id: string) => ({
        ...FLOOR_PLAN,
        id,
        layoutJson: {
          width: 800,
          height: 600,
          walls: id === "fp-1" ? [wall("a")] : [wall("b"), wall("c"), wall("d")],
        },
        tables: [],
      }));
      mockUpdate.mockResolvedValue(FLOOR_PLAN);
      const Wrapper = createWrapper();
      render(
        <Wrapper>
          <MemoryRouter initialEntries={["/availability/floor-plans/fp-1"]}>
            <Link to="/availability/floor-plans/fp-2">open plan 2</Link>
            <Routes>
              <Route path="/availability/floor-plans/:id" element={<FloorPlanEditorPage />} />
            </Routes>
          </MemoryRouter>
        </Wrapper>
      );
      await waitFor(() => expect(screen.getByTestId("wall-count").textContent).toBe("1"));
      fireEvent.click(screen.getByText("Stub add wall"));
      expect(screen.getByTestId("wall-count").textContent).toBe("2");

      fireEvent.click(screen.getByText("open plan 2"));

      await waitFor(() => expect(mockGetById).toHaveBeenCalledWith("fp-2"));
      await waitFor(() => expect(screen.getByTestId("wall-count").textContent).toBe("3"));
    });

    it("draws saved section zones with their row's name and colour, and lists each with its table count", async () => {
      mockGetById.mockResolvedValue({
        ...FLOOR_PLAN,
        layoutJson: {
          width: 800,
          height: 600,
          sections: [
            { id: "sec-1", x: 0, y: 0, width: 100, height: 100 },
            { id: "gone", x: 0, y: 0, width: 50, height: 50 },
          ],
        },
        tables: [{ ...TABLE_A, sectionId: "sec-1" }],
      });
      mockSectionsList.mockResolvedValue([
        { id: "sec-1", venueId: "venue-1", floorPlanId: "fp-1", name: "Patio", color: "#3366cc" },
      ]);
      renderPage();

      await waitFor(() =>
        expect(screen.getByTestId("floor-plan-canvas").dataset.sections).toBe("Patio:#3366cc")
      );
      expect(mockSectionsList).toHaveBeenCalledWith("venue-1", "fp-1");
      expect(screen.getByText("Patio")).toBeDefined();
      expect(screen.getByText("1 table")).toBeDefined();
      const row = screen.getByText("Patio").closest("li")!;
      expect(row.getAttribute("data-identity")).toBe(identityOf("section").slot);
      expect(row.querySelector('[data-resource="section"]')).not.toBeNull();
    });

    it("passes each section's saved floor material through to the canvas", async () => {
      mockGetById.mockResolvedValue({
        ...FLOOR_PLAN,
        layoutJson: {
          width: 800,
          height: 600,
          sections: [{ id: "sec-1", x: 0, y: 0, width: 100, height: 100 }],
        },
      });
      mockSectionsList.mockResolvedValue([
        {
          id: "sec-1",
          venueId: "venue-1",
          floorPlanId: "fp-1",
          name: "Patio",
          color: "#3366cc",
          floorMaterial: "hardwood",
        },
      ]);
      renderPage();

      await waitFor(() =>
        expect(screen.getByTestId("floor-plan-canvas").dataset.materials).toBe("hardwood")
      );
    });

    it("saves a picked material, and clears it again, through the section route", async () => {
      mockGetById.mockResolvedValue({
        ...FLOOR_PLAN,
        layoutJson: {
          width: 800,
          height: 600,
          sections: [{ id: "sec-1", x: 0, y: 0, width: 100, height: 100 }],
        },
      });
      mockSectionsList.mockResolvedValue([
        {
          id: "sec-1",
          venueId: "venue-1",
          floorPlanId: "fp-1",
          name: "Patio",
          color: "#3366cc",
          floorMaterial: null,
        },
      ]);
      // The real route answers with the updated section, not an empty object.
      mockSectionsUpdate.mockImplementation((_venueId, sectionId, data) => ({
        id: sectionId,
        venueId: "venue-1",
        floorPlanId: "fp-1",
        name: "Patio",
        color: "#3366cc",
        displayOrder: 0,
        floorMaterial: data.floorMaterial ?? null,
        createdAt: "2026-10-22T00:00:00.000Z",
        updatedAt: "2026-10-22T00:00:00.000Z",
      }));
      renderPage();

      fireEvent.click(await screen.findByText("Pick tile for Patio"));
      await waitFor(() =>
        expect(mockSectionsUpdate).toHaveBeenCalledWith("venue-1", "sec-1", {
          floorMaterial: "tile",
        })
      );

      fireEvent.click(screen.getByText("Clear floor for Patio"));
      await waitFor(() =>
        expect(mockSectionsUpdate).toHaveBeenLastCalledWith("venue-1", "sec-1", {
          floorMaterial: null,
        })
      );
    });

    it("surfaces a failed material save inline instead of losing it", async () => {
      mockGetById.mockResolvedValue({
        ...FLOOR_PLAN,
        layoutJson: {
          width: 800,
          height: 600,
          sections: [{ id: "sec-1", x: 0, y: 0, width: 100, height: 100 }],
        },
      });
      mockSectionsList.mockResolvedValue([
        {
          id: "sec-1",
          venueId: "venue-1",
          floorPlanId: "fp-1",
          name: "Patio",
          color: "#3366cc",
          floorMaterial: null,
        },
      ]);
      mockSectionsUpdate.mockRejectedValue(new Error("Floor save failed"));
      renderPage();

      fireEvent.click(await screen.findByText("Pick tile for Patio"));
      await waitFor(() => expect(screen.getByText(ERROR_COPY.unknown.detail)).toBeDefined());
      // The editor stays usable — this is an inline banner, not a replaced page.
      expect(screen.getByTestId("floor-plan-canvas")).toBeDefined();
    });

    it("saves the plan floor material through the layout, keeping the other layout keys", async () => {
      const walls = [{ id: "w1", x1: 0, y1: 0, x2: 100, y2: 0, thickness: 8 }];
      mockGetById.mockResolvedValue({
        ...FLOOR_PLAN,
        layoutJson: { ...FLOOR_PLAN.layoutJson, walls, showGrid: true },
      });
      mockUpdate.mockImplementation(async (_id, data) => ({ ...FLOOR_PLAN, ...data }));
      renderPage();

      expect(await screen.findByTestId("plan-floor-picker")).toHaveAttribute("data-value", "");
      fireEvent.click(screen.getByText("Pick marble for room"));
      await waitFor(() =>
        expect(mockUpdate).toHaveBeenCalledWith("fp-1", {
          layoutJson: { width: 800, height: 600, walls, showGrid: true, floorMaterial: "marble" },
        })
      );

      fireEvent.click(screen.getByText("Clear room floor"));
      await waitFor(() =>
        expect(mockUpdate).toHaveBeenLastCalledWith("fp-1", {
          layoutJson: expect.objectContaining({ floorMaterial: null }),
        })
      );
    });

    it("shows an inline error when saving the plan floor fails, leaving the editor usable", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN });
      mockUpdate.mockRejectedValue(new Error("Plan floor save failed"));
      renderPage();

      fireEvent.click(await screen.findByText("Pick marble for room"));
      await waitFor(() => expect(screen.getByText(ERROR_COPY.unknown.detail)).toBeDefined());
      expect(screen.getByTestId("floor-plan-canvas")).toBeDefined();
    });

    it("opens add table dialog when + Add Table is clicked", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [] });
      renderPage();

      await waitFor(() => screen.getByText("+ Add Table"));
      fireEvent.click(screen.getByText("+ Add Table"));

      expect(await screen.findByTestId("add-table-dialog")).toBeDefined();
    });

    it("closes add table dialog when Close Dialog is clicked", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [] });
      renderPage();

      await waitFor(() => screen.getByText("+ Add Table"));
      fireEvent.click(screen.getByText("+ Add Table"));
      expect(await screen.findByTestId("add-table-dialog")).toBeDefined();

      fireEvent.click(screen.getByText("Close Dialog"));
      await waitFor(() => expect(screen.queryByTestId("add-table-dialog")).toBeNull());
    });

    it("adds new table when dialog submits", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [] });
      const newTable: Table = { ...TABLE_A, id: "new-t", name: "New Table", tableNumber: "NT" };
      mockTablesCreate.mockResolvedValue(newTable);

      renderPage();

      await waitFor(() => screen.getByText("+ Add Table"));
      fireEvent.click(screen.getByText("+ Add Table"));

      fireEvent.click(await screen.findByText("Submit Table"));

      await waitFor(() => {
        expect(mockTablesCreate).toHaveBeenCalledOnce();
      });
    });

    it("deletes table when Delete Table button is clicked and confirmed via the rialto ConfirmDialog", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A] });
      mockTablesDelete.mockResolvedValue(undefined);

      renderPage();

      await waitFor(() => screen.getByText("A1"));
      fireEvent.click(screen.getByText("A1")); // Select the table

      await waitFor(() => screen.getByText("Delete Table"));
      fireEvent.click(screen.getByText("Delete Table"));

      const dialog = await screen.findByRole("dialog", { name: "Delete this table?" });
      fireEvent.click(within(dialog).getByText("Delete"));

      await waitFor(() => {
        expect(mockTablesDelete).toHaveBeenCalledWith("table-a");
      });
    });

    it("does not delete table when the ConfirmDialog is cancelled", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A] });

      renderPage();

      await waitFor(() => screen.getByText("A1"));
      fireEvent.click(screen.getByText("A1"));

      await waitFor(() => screen.getByText("Delete Table"));
      fireEvent.click(screen.getByText("Delete Table"));

      const dialog = await screen.findByRole("dialog", { name: "Delete this table?" });
      fireEvent.click(within(dialog).getByText("Cancel"));

      await waitFor(() => {
        expect(screen.queryByRole("dialog", { name: "Delete this table?" })).toBeNull();
      });
      expect(mockTablesDelete).not.toHaveBeenCalled();
    });

    it("uses the rialto ConfirmDialog, never window.confirm, for the Delete Table flow", async () => {
      const confirmSpy = vi.spyOn(window, "confirm");
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A] });

      renderPage();

      await waitFor(() => screen.getByText("A1"));
      fireEvent.click(screen.getByText("A1"));

      await waitFor(() => screen.getByText("Delete Table"));
      fireEvent.click(screen.getByText("Delete Table"));

      expect(await screen.findByRole("dialog", { name: "Delete this table?" })).toBeDefined();
      expect(confirmSpy).not.toHaveBeenCalled();
    });

    it("shows the rialto ConfirmDialog when the Delete key is pressed with a table selected", async () => {
      const confirmSpy = vi.spyOn(window, "confirm");
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A] });

      renderPage();

      const tableButton = await screen.findByTestId("canvas-table-table-a");
      fireEvent.focus(tableButton); // selects the table via the mocked canvas

      fireEvent.click(screen.getByTestId("canvas-delete-key")); // canvas reports Delete pressed

      expect(await screen.findByRole("dialog", { name: "Delete this table?" })).toBeDefined();
      expect(confirmSpy).not.toHaveBeenCalled();
    });

    it("does not open the delete confirm or nudge when Backspace/Arrow fire with AddTableDialog open (#6387)", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A] });

      renderPage();

      const tableButton = await screen.findByTestId("canvas-table-table-a");
      fireEvent.focus(tableButton); // selects the table
      fireEvent.click(screen.getByText("+ Add Table"));
      const dialog = await screen.findByTestId("add-table-dialog");

      fireEvent.keyDown(dialog, { key: "Backspace" });
      fireEvent.keyDown(dialog, { key: "Delete" });
      fireEvent.keyDown(dialog, { key: "ArrowRight" });

      expect(screen.queryByRole("dialog", { name: "Delete this table?" })).toBeNull();
      expect(mockFloorPlanCanvasOnTableMove).not.toHaveBeenCalled();
    });

    it("activates floor plan when Set as Active is clicked", async () => {
      const activatedPlan = { ...FLOOR_PLAN, isActive: true };
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, isActive: false, tables: [] });
      mockSetActive.mockResolvedValue(activatedPlan);

      renderPage();

      await waitFor(() => screen.getByText("Set as Active"));
      expect(screen.queryByText("Active")).toBeNull();

      // The server now reports the plan as active; the detail query must refetch to show it.
      mockGetById.mockResolvedValue({ ...activatedPlan, tables: [] });
      fireEvent.click(screen.getByText("Set as Active"));

      await waitFor(() => {
        expect(mockSetActive).toHaveBeenCalledWith("fp-1");
      });
      expect(await screen.findByText("Active")).toBeDefined();
      expect(screen.queryByText("Set as Active")).toBeNull();
    });

    it("has no Back button in the header; the breadcrumb is the way back (ADR-046)", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [] });
      renderPage();

      await waitFor(() => screen.getByText("Saved"));
      expect(screen.queryByLabelText("Back to floor plans")).toBeNull();
    });

    it("shows table count in sidebar", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A, TABLE_B] });
      renderPage();

      await waitFor(() => {
        expect(screen.getByText(/All Tables \(2\)/)).toBeDefined();
      });
    });

    it("shows error when delete fails", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A] });
      mockTablesDelete.mockRejectedValue(new Error("Delete failed"));

      renderPage();

      await waitFor(() => screen.getByText("A1"));
      fireEvent.click(screen.getByText("A1"));

      await waitFor(() => screen.getByText("Delete Table"));
      fireEvent.click(screen.getByText("Delete Table"));

      const dialog = await screen.findByRole("dialog", { name: "Delete this table?" });
      fireEvent.click(within(dialog).getByText("Delete"));

      await waitFor(() => {
        expect(screen.getByText(ERROR_COPY.unknown.detail)).toBeDefined();
      });
    });

    it("shows error when activate fails", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, isActive: false, tables: [] });
      mockSetActive.mockRejectedValue(new Error("Activate failed"));

      renderPage();

      await waitFor(() => screen.getByText("Set as Active"));
      fireEvent.click(screen.getByText("Set as Active"));

      await waitFor(() => {
        expect(screen.getByText(ERROR_COPY.unknown.detail)).toBeDefined();
      });
    });

    it("keeps the failed wall save on screen when the plan is set active (#15181)", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [] });
      mockUpdate.mockRejectedValueOnce(new Error("walls refused"));
      mockSetActive.mockResolvedValue({ ...FLOOR_PLAN, isActive: true });
      renderPage();
      fireEvent.click(await screen.findByText("Stub add wall"));
      fireEvent.click(screen.getByText("Save Changes"));
      await screen.findByTestId("error-retry-banner");

      fireEvent.click(screen.getByText("Set as Active"));
      await waitFor(() => expect(mockSetActive).toHaveBeenCalledTimes(1));
      await act(async () => {});
      expect(screen.getByTestId("error-retry-banner")).toBeDefined();

      mockUpdate.mockResolvedValue(FLOOR_PLAN);
      fireEvent.click(screen.getByText("Retry"));
      await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(screen.queryByTestId("error-retry-banner")).toBeNull());
      expect(mockSetActive).toHaveBeenCalledTimes(1);
    });

    // Retry used to run the table save, which cleared the message and changed nothing (#15112).
    describe("Retry repeats what failed (#15112)", () => {
      const retry = async () => {
        await screen.findByText(ERROR_COPY.unknown.detail);
        fireEvent.click(screen.getByText("Retry"));
      };
      const messageGone = () =>
        waitFor(() => expect(screen.queryByText(ERROR_COPY.unknown.detail)).toBeNull());

      it("deletes the table", async () => {
        mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A] });
        mockTablesDelete
          .mockRejectedValueOnce(new Error("Delete failed"))
          .mockResolvedValue(undefined);
        renderPage();

        fireEvent.click(await screen.findByText("A1"));
        fireEvent.click(await screen.findByText("Delete Table"));
        const dialog = await screen.findByRole("dialog", { name: "Delete this table?" });
        fireEvent.click(within(dialog).getByText("Delete"));

        await retry();
        await waitFor(() => expect(mockTablesDelete).toHaveBeenCalledTimes(2));
        await messageGone();
      });

      it("activates the plan, and a success by hand clears the message too", async () => {
        mockGetById.mockResolvedValue({ ...FLOOR_PLAN, isActive: false, tables: [] });
        mockSetActive
          .mockRejectedValueOnce(new Error("Activate failed"))
          .mockRejectedValueOnce(new Error("Activate failed"))
          .mockResolvedValue({ ...FLOOR_PLAN, isActive: true });
        renderPage();

        fireEvent.click(await screen.findByText("Set as Active"));
        await retry();
        await waitFor(() => expect(mockSetActive).toHaveBeenCalledTimes(2));

        await screen.findByText(ERROR_COPY.unknown.detail);
        fireEvent.click(screen.getByText("Set as Active"));
        await waitFor(() => expect(mockSetActive).toHaveBeenCalledTimes(3));
        await messageGone();
      });

      it("saves the plan's floor over the plan as it is now", async () => {
        const walls = [{ id: "w1", x1: 0, y1: 0, x2: 100, y2: 0, thickness: 8 }];
        mockGetById.mockResolvedValue({ ...FLOOR_PLAN });
        mockUpdate.mockRejectedValueOnce(new Error("Plan floor save failed"));
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        renderPage("fp-1", "", queryClient);

        fireEvent.click(await screen.findByText("Pick marble for room"));
        await screen.findByText(ERROR_COPY.unknown.detail);

        // A colleague adds a wall before Retry is pressed.
        const layoutJson = { ...FLOOR_PLAN.layoutJson, walls };
        mockGetById.mockResolvedValue({ ...FLOOR_PLAN, layoutJson });
        mockUpdate.mockImplementation(async (_id, data) => ({ ...FLOOR_PLAN, ...data }));
        await act(() => queryClient.invalidateQueries());

        await retry();
        await waitFor(() =>
          expect(mockUpdate).toHaveBeenLastCalledWith("fp-1", {
            layoutJson: { ...layoutJson, floorMaterial: "marble" },
          })
        );
      });
    });

    it("shows inline error and keeps floor plan visible when bulk position save fails", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A] });
      mockBulkUpdatePositions.mockRejectedValue(new Error("Connection refused"));

      renderPage();

      // Wait for the floor plan to load AND the canvas table button to mount. The canvas
      // container renders as soon as the plan loads, but its per-table buttons come from a
      // post-load effect that syncs `tables` into local state — a second commit. Gate on the
      // button itself (findBy retries until mounted), not just the canvas container, or the
      // click can race ahead of that second render and throw non-deterministically.
      const tableButton = await screen.findByTestId("canvas-table-table-a");

      // Trigger a table move to create a pending update
      fireEvent.click(tableButton);

      // Wait for Save Changes button (hasChanges becomes true)
      await waitFor(() => screen.getByText("Save Changes"));

      // Manually trigger save
      fireEvent.click(screen.getByText("Save Changes"));

      // (a) Error must be surfaced to the user
      await waitFor(() => {
        expect(screen.getByText(ERROR_COPY.unknown.detail)).toBeDefined();
      });

      // (b) Floor plan canvas must still be visible — layout changes not silently lost
      expect(screen.getByTestId("floor-plan-canvas")).toBeDefined();
      expect(screen.getByTestId("canvas-table-table-a")).toBeDefined();
    });

    it("shows Save Changes button text when there are pending changes", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A] });
      mockBulkUpdatePositions.mockResolvedValue(undefined);
      renderPage();

      await waitFor(() => screen.getByText("A1"));

      // Click canvas table to trigger onTableMove in mock
      fireEvent.click(screen.getByTestId("canvas-table-table-a"));

      await waitFor(() => {
        expect(screen.getByText("Save Changes")).toBeDefined();
      });
    });

    it("shows Back to floor plans button in error state", async () => {
      mockGetById.mockRejectedValue(new Error("Not found"));
      renderPage();

      await waitFor(() => {
        expect(screen.getByText("Back to floor plans")).toBeDefined();
      });
    });

    it("navigates to floor plans from error state back button", async () => {
      mockGetById.mockRejectedValue(new Error("Not found"));
      renderPage();

      await waitFor(() => screen.getByText("Back to floor plans"));
      fireEvent.click(screen.getByText("Back to floor plans"));

      expect(mockNavigate).toHaveBeenCalledWith("/availability/floor-plans");
    });
  });

  describe("unsaved changes blocker", () => {
    it("shows unsaved changes dialog when navigation is blocked", async () => {
      const { useBlocker } = await import("react-router");
      const mockBlocker = useBlocker as ReturnType<typeof vi.fn>;
      const mockProceed = vi.fn();
      const mockReset = vi.fn();
      mockBlocker.mockReturnValue({
        state: "blocked",
        proceed: mockProceed,
        reset: mockReset,
      });

      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [] });
      renderPage();

      await waitFor(() => {
        expect(screen.getByRole("dialog", { name: "Unsaved Changes" })).toBeDefined();
      });

      // Reset for other tests
      mockBlocker.mockReturnValue({ state: "unblocked" });
    });

    it("calls blocker.proceed when Leave is clicked", async () => {
      const { useBlocker } = await import("react-router");
      const mockBlocker = useBlocker as ReturnType<typeof vi.fn>;
      const mockProceed = vi.fn();
      const mockReset = vi.fn();
      mockBlocker.mockReturnValue({
        state: "blocked",
        proceed: mockProceed,
        reset: mockReset,
      });

      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [] });
      renderPage();

      await waitFor(() => screen.getByRole("dialog", { name: "Unsaved Changes" }));
      fireEvent.click(screen.getByText("Leave"));

      expect(mockProceed).toHaveBeenCalledOnce();

      // Reset for other tests
      mockBlocker.mockReturnValue({ state: "unblocked" });
    });

    it("calls blocker.reset when Stay is clicked", async () => {
      const { useBlocker } = await import("react-router");
      const mockBlocker = useBlocker as ReturnType<typeof vi.fn>;
      const mockProceed = vi.fn();
      const mockReset = vi.fn();
      mockBlocker.mockReturnValue({
        state: "blocked",
        proceed: mockProceed,
        reset: mockReset,
      });

      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [] });
      renderPage();

      await waitFor(() => screen.getByRole("dialog", { name: "Unsaved Changes" }));
      fireEvent.click(screen.getByText("Stay"));

      expect(mockReset).toHaveBeenCalledOnce();

      // Reset for other tests
      mockBlocker.mockReturnValue({ state: "unblocked" });
    });
  });

  describe("guest signal badges", () => {
    it("threads the On My Way badges, keyed by table, through to the canvas", async () => {
      mockGuestSignalBadges.mockReturnValue(
        new Map([["table-a", { minutes: 15, eta: "2026-11-11T19:45:00.000Z", held: true }]])
      );
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A] });
      renderPage();

      const tableButton = await screen.findByTestId("canvas-table-table-a");
      expect(tableButton.getAttribute("data-late-minutes")).toBe("15");
    });
  });

  describe("live status", () => {
    it("keeps a seated table seated when the feed reports another booking on it (#15252)", async () => {
      mockUseTableStatuses.mockReturnValue({
        statuses: new Map([["table-a", "available"]]),
        isStale: false,
      });
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A] });
      mockTablesList.mockResolvedValue({ data: [{ ...TABLE_A, status: "OCCUPIED" }] });
      renderPage();

      const tableButton = await screen.findByTestId("canvas-table-table-a");
      await waitFor(() => expect(tableButton.getAttribute("data-status")).toBe("seated"));
    });

    it("shows a free table as available when nothing is booked on it", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A] });
      renderPage();

      const tableButton = await screen.findByTestId("canvas-table-table-a");
      await waitFor(() => expect(tableButton.getAttribute("data-status")).toBe("available"));
    });

    it("marks the canvas stale when useTableStatuses reports isStale", async () => {
      mockUseTableStatuses.mockReturnValue({ statuses: new Map(), isStale: true });
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A] });
      renderPage();

      const canvas = await screen.findByTestId("floor-plan-canvas");
      expect(canvas.getAttribute("data-stale")).toBe("true");
    });

    it("does not mark the canvas stale while the SSE connection is live", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A] });
      renderPage();

      const canvas = await screen.findByTestId("floor-plan-canvas");
      expect(canvas.getAttribute("data-stale")).toBe("false");
    });
  });

  describe("draft state (#6386)", () => {
    const positionOf = (x: number, y: number) => screen.getByText(`x: ${x}, y: ${y}`);

    async function selectAndMove(tableId: string) {
      const button = await screen.findByTestId(`canvas-table-${tableId}`);
      fireEvent.focus(button);
      fireEvent.click(button); // mocked canvas moves the table to (200, 300)
    }

    it("a failed save keeps the moves, and Retry sends them again (#14884)", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A] });
      mockBulkUpdatePositions.mockRejectedValueOnce(new Error("Connection refused"));
      mockBulkUpdatePositions.mockResolvedValueOnce(undefined);
      renderPage();

      await selectAndMove("table-a");
      expect(positionOf(200, 300)).toBeDefined();

      fireEvent.click(await screen.findByText("Save Changes"));
      await screen.findByText(ERROR_COPY.unknown.detail);

      expect(positionOf(200, 300)).toBeDefined();
      expect(screen.getByText("Save Changes")).toBeDefined();

      fireEvent.click(screen.getByText("Retry"));
      await waitFor(() => expect(mockBulkUpdatePositions).toHaveBeenCalledTimes(2));
      expect(mockBulkUpdatePositions.mock.calls[1]).toEqual(mockBulkUpdatePositions.mock.calls[0]);
      await waitFor(() => expect(screen.queryByText(ERROR_COPY.unknown.detail)).toBeNull());
    });

    it("Retry sends only the surviving moves when a colleague deleted a moved table (#14884)", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A, TABLE_B] });
      mockBulkUpdatePositions.mockRejectedValueOnce(
        new ApiClientError(
          { type: "about:blank", title: "Not Found", status: 404, detail: "x" },
          "PATCH",
          "/x"
        )
      );
      mockBulkUpdatePositions.mockResolvedValueOnce(undefined);
      renderPage();
      await selectAndMove("table-a");
      await selectAndMove("table-b");

      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A] });
      fireEvent.click(await screen.findByText("Save Changes"));
      await waitFor(() => expect(screen.queryByTestId("canvas-table-table-b")).toBeNull());

      fireEvent.click(await screen.findByText("Retry"));
      await waitFor(() => expect(mockBulkUpdatePositions).toHaveBeenCalledTimes(2));
      const [, positions] = mockBulkUpdatePositions.mock.calls[1]!;
      expect(positions.map((p: { tableId: string }) => p.tableId)).toEqual(["table-a"]);
    });

    it("keeps a move made while a save is in flight", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A, TABLE_B] });
      let resolveSave: () => void = () => {};
      mockBulkUpdatePositions.mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            resolveSave = () => {
              // Server now holds the first save's positions.
              mockGetById.mockResolvedValue({
                ...FLOOR_PLAN,
                tables: [
                  { ...TABLE_A, shapeMetadata: { ...TABLE_A.shapeMetadata!, x: 200, y: 300 } },
                  TABLE_B,
                ],
              });
              resolve();
            };
          })
      );
      renderPage();

      await selectAndMove("table-a");
      fireEvent.click(await screen.findByText("Save Changes"));
      await screen.findByText("Saving...");

      await selectAndMove("table-b"); // moved while the save is in flight
      resolveSave();

      await waitFor(() => expect(screen.queryByText("Saving...")).toBeNull());
      expect(screen.getByText("Save Changes")).toBeDefined(); // still dirty
      expect(positionOf(200, 300)).toBeDefined(); // table B still moved
    });

    it("a background refetch does not wipe unsaved moves", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, isActive: false, tables: [TABLE_A] });
      mockSetActive.mockResolvedValue({ ...FLOOR_PLAN, isActive: true });
      renderPage();

      await selectAndMove("table-a");
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, isActive: true, tables: [TABLE_A] });
      fireEvent.click(await screen.findByText("Set as Active")); // invalidates + refetches
      await screen.findByText("Active");

      expect(positionOf(200, 300)).toBeDefined();
      expect(screen.getByText("Save Changes")).toBeDefined();
    });

    it("a failed set-active does not disable autosave", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, isActive: false, tables: [TABLE_A] });
      mockSetActive.mockRejectedValue(new Error("Activate failed"));
      mockBulkUpdatePositions.mockResolvedValue(undefined);
      renderPage();

      fireEvent.click(await screen.findByText("Set as Active"));
      await screen.findByText(ERROR_COPY.unknown.detail);

      await selectAndMove("table-a");

      await waitFor(() => expect(mockBulkUpdatePositions).toHaveBeenCalled(), { timeout: 3000 });
    });

    it("retrying from the banner clears a stale action error", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, isActive: false, tables: [] });
      mockSetActive.mockRejectedValue(new Error("Activate failed"));
      renderPage();

      fireEvent.click(await screen.findByText("Set as Active"));
      await screen.findByText(ERROR_COPY.unknown.detail);

      fireEvent.click(screen.getByText("Retry"));

      await waitFor(() => expect(screen.queryByText(ERROR_COPY.unknown.detail)).toBeNull());
    });
  });

  describe("section guest-selectable toggle (#10485)", () => {
    it("defaults to off and updates guestSelectable via floorPlanSections.update", async () => {
      mockGetById.mockResolvedValue({ ...FLOOR_PLAN, tables: [TABLE_A] });
      mockSectionsList.mockResolvedValue([
        {
          id: "sec-patio",
          venueId: FLOOR_PLAN.venueId,
          floorPlanId: FLOOR_PLAN.id,
          name: "Patio",
          color: "#2d8659",
          displayOrder: 0,
          floorMaterial: null,
          guestSelectable: false,
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
        },
      ]);
      mockSectionsUpdate.mockResolvedValue({
        id: "sec-patio",
        venueId: FLOOR_PLAN.venueId,
        floorPlanId: FLOOR_PLAN.id,
        name: "Patio",
        color: "#2d8659",
        displayOrder: 0,
        floorMaterial: null,
        guestSelectable: true,
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
      });

      renderPage();

      const toggle = await screen.findByRole("switch", { name: "Guests can choose Patio" });
      expect((toggle as HTMLInputElement).checked).toBe(false);

      fireEvent.click(toggle);

      await waitFor(() => {
        expect(mockSectionsUpdate).toHaveBeenCalledWith(FLOOR_PLAN.venueId, "sec-patio", {
          guestSelectable: true,
        });
      });
    });
  });
});
