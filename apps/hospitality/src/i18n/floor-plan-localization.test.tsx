import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import type { FloorPlan, FloorPlanSection, Table } from "@mbe/types";
import { localeRuntime } from "./runtime.js";
import esMX from "./catalogs/es-MX.json";
import frCA from "./catalogs/fr-CA.json";
import { TableStatusBadge } from "../components/TableStatusBadge.js";
import { NewFloorPlanDialog } from "../components/floor-plan/NewFloorPlanDialog.js";
import { AddTableDialog } from "../components/floor-plan/AddTableDialog.js";
import { FloorPlanCanvas } from "../components/floor-plan/FloorPlanCanvas.js";
import { TableSelectionOverlay } from "../components/floor-plan/TableSelectionOverlay.js";
import { SectionMaterialPicker } from "../components/floor-plan/SectionMaterialPicker.js";
import { FloorPlansPage } from "../pages/FloorPlansPage.js";
import { FloorPlanEditorPage } from "../pages/FloorPlanEditorPage.js";

vi.mock("react-konva", () => ({
  Stage: () => <div data-testid="konva-stage" />,
  Layer: () => null,
}));

// jsdom has no scrollIntoView; rialto's open listbox scrolls to its active option.
window.HTMLElement.prototype.scrollIntoView = vi.fn();

const FLOOR_PLAN = {
  id: "fp1",
  venueId: "v1",
  name: "Main",
  isActive: true,
  layoutJson: { width: 800, height: 600 },
  updatedAt: "2026-01-02T00:00:00.000Z",
  tables: [],
} as unknown as FloorPlan;

const TABLE = {
  id: "t1",
  name: "T1",
  tableNumber: "1",
  capacity: 4,
  minCovers: 2,
  maxCovers: 4,
  location: null,
  isActive: true,
  shapeMetadata: { shape: "square", x: 20, y: 40, width: 50, height: 50 },
} as unknown as Table;

const SECTION = {
  id: "sec1",
  venueId: "v1",
  floorPlanId: "fp1",
  name: "Patio",
  color: "#3366cc",
  displayOrder: 0,
  floorMaterial: null,
} as unknown as FloorPlanSection;

vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenueId: "v1" }),
}));
vi.mock("../hooks/useApiClient.js", () => ({ useApiClient: () => ({ floorPlans: {} }) }));
vi.mock("../hooks/useFloorPlans.js", () => ({
  useFloorPlans: () => ({ data: [FLOOR_PLAN], isLoading: false, error: null, refetch: vi.fn() }),
  useCloneFloorPlan: () => ({ mutateAsync: vi.fn() }),
  useDeleteFloorPlan: () => ({ mutateAsync: vi.fn() }),
  useFloorPlan: () => ({ data: FLOOR_PLAN, isLoading: false, error: null, refetch: vi.fn() }),
  useActivateFloorPlan: () => ({ mutateAsync: vi.fn() }),
  useBulkUpdatePositions: () => ({ mutateAsync: vi.fn() }),
  useApplyFloorPlanProposal: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useAddTable: () => ({ mutateAsync: vi.fn() }),
  useDeleteTable: () => ({ mutateAsync: vi.fn() }),
  useUpdateTable: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateFloorPlanLayout: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useFloorPlanSections: () => ({ data: [], isLoading: false, error: null, refetch: vi.fn() }),
  useUpdateFloorPlanSection: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("../hooks/useVenueTeam.js", () => ({
  useVenueTeam: () => ({ data: { viewerRole: "host" } }),
}));
vi.mock("../hooks/useTableCombinations.js", () => ({
  useTableCombinations: () => ({ data: [], isLoading: false, error: null, refetch: vi.fn() }),
  useCreateTableCombination: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateTableCombination: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteTableCombination: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("../hooks/useFloorPlanDraft.js", () => ({
  useFloorPlanDraft: () => ({
    tables: [TABLE],
    move: vi.fn(),
    save: vi.fn(),
    addTable: vi.fn(),
    removeTable: vi.fn(),
    dirty: false,
    hasUnsentEdits: false,
    isSaving: false,
    saveFailure: null,
  }),
}));
vi.mock("../hooks/useSSESync.js", () => ({
  useTableStatuses: () => ({ statuses: new Map(), isStale: true }),
}));
vi.mock("../hooks/useStaffTonight.js", () => ({
  useStaffTonight: () => ({ serviceDate: null }),
}));
vi.mock("../hooks/useTables.js", () => ({ useTables: () => ({ data: undefined }) }));
vi.mock("../hooks/useReservations.js", () => ({ useReservations: () => ({ data: undefined }) }));
vi.mock("../hooks/useTableGuestSignalBadges.js", () => ({
  useTableGuestSignalBadges: () => new Map(),
}));
vi.mock("react-router", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("react-router")),
  useNavigate: () => vi.fn(),
  useParams: () => ({ id: "fp1" }),
  useBlocker: () => ({ state: "unblocked" }),
}));

async function useLocale(tag: "es-MX" | "fr-CA", catalog: unknown) {
  localeRuntime.i18n.addResourceBundle(tag, "translation", catalog, true, true);
  await localeRuntime.i18n.changeLanguage(tag);
}

afterAll(async () => {
  await localeRuntime.i18n.changeLanguage("en-US");
});

describe("floor plans in es-MX", () => {
  beforeAll(() => useLocale("es-MX", esMX));

  it("translates the status badge", () => {
    render(<TableStatusBadge status="OCCUPIED" />);
    expect(screen.getByText("Ocupada")).toBeInTheDocument();
  });

  it("translates the new floor plan dialog", () => {
    render(
      <NewFloorPlanDialog venueId="v1" onCreated={vi.fn()} onClose={vi.fn()} onCreate={vi.fn()} />
    );
    expect(screen.getByRole("heading", { name: "Nuevo plano de sala" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancelar" })).toBeInTheDocument();
  });

  it("translates the add table dialog", () => {
    render(<AddTableDialog venueId="v1" floorPlanId="fp1" onSubmit={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "Agregar mesa" })).toBeInTheDocument();
    expect(screen.getByText("Cuadrado")).toBeInTheDocument();
  });

  it("translates the canvas and its keyboard overlay", () => {
    render(
      <FloorPlanCanvas
        floorPlan={FLOOR_PLAN}
        tables={[]}
        onTableMove={vi.fn()}
        onTableSelect={vi.fn()}
        selectedTableId={null}
        isStale
      />
    );
    expect(screen.getByRole("group", { name: "Lienzo del plano de sala" })).toBeInTheDocument();
    expect(screen.getByText("No hay mesas en este plano de sala")).toBeInTheDocument();
    expect(
      screen.getByText("Reconectando: mostrando el último estado conocido")
    ).toBeInTheDocument();

    render(
      <TableSelectionOverlay tables={[TABLE]} scale={1} selectedTableId={null} onSelect={vi.fn()} />
    );
    expect(screen.getByRole("button", { name: "Mesa 1" })).toBeInTheDocument();
  });

  it("translates the floor plans list page", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <FloorPlansPage />
        </MemoryRouter>
      </QueryClientProvider>
    );
    expect(screen.getByRole("button", { name: "Nuevo plano" })).toBeInTheDocument();
    expect(screen.getByText("0 mesas")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clonar plano de sala: Main" })).toBeInTheDocument();
  });

  it("translates the editor page", () => {
    render(
      <MemoryRouter>
        <FloorPlanEditorPage />
      </MemoryRouter>
    );
    expect(screen.getByText("Detalles de la mesa")).toBeInTheDocument();
    expect(screen.getByText("Selecciona una mesa para ver sus detalles")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardado" })).toBeInTheDocument();
  });

  it("translates the section floor-material picker", async () => {
    render(<SectionMaterialPicker section={SECTION} onChange={vi.fn()} />);
    expect(
      screen.getByRole("combobox", { name: "Material del piso de Patio" })
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("combobox"));
    expect(screen.getByRole("option", { name: "Madera" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Mármol" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Ninguno" })).toBeInTheDocument();
  });
});

describe("floor plans in fr-CA", () => {
  beforeAll(() => useLocale("fr-CA", frCA));

  it("translates the status badge and dialogs", () => {
    render(<TableStatusBadge status="DIRTY" />);
    expect(screen.getByText("À desservir")).toBeInTheDocument();
    render(
      <NewFloorPlanDialog venueId="v1" onCreated={vi.fn()} onClose={vi.fn()} onCreate={vi.fn()} />
    );
    expect(screen.getByRole("heading", { name: "Nouveau plan de salle" })).toBeInTheDocument();
  });

  it("translates the section floor-material picker", async () => {
    render(<SectionMaterialPicker section={SECTION} onChange={vi.fn()} />);
    expect(
      screen.getByRole("combobox", { name: "Matériau du plancher de Patio" })
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("combobox"));
    expect(screen.getByRole("option", { name: "Bois franc" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Béton" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Aucun" })).toBeInTheDocument();
  });
});
