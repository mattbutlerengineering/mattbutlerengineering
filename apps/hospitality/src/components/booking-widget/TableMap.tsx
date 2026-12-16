import { Component, Suspense, lazy, useMemo, type ReactNode } from "react";
import type { FloorPlan, Table, TableDisplayStatus } from "@mbe/types";
import type { PublicTableMapTable } from "@mbe/api-client";
import styles from "./TableChoiceStep.module.css";

// Konva is heavy and the widget is embedded: load the canvas only when a map is drawn.
const FloorPlanCanvas = lazy(() =>
  import("../floor-plan/FloorPlanCanvas").then((m) => ({ default: m.FloorPlanCanvas }))
);

const MIN_WIDTH = 800;
const MIN_HEIGHT = 600;
const EDGE_PADDING = 40;
const NOOP = () => {};

type PlacedTable = PublicTableMapTable & {
  shapeMetadata: NonNullable<PublicTableMapTable["shapeMetadata"]>;
};

const isPlaced = (table: PublicTableMapTable): table is PlacedTable => {
  const meta = table.shapeMetadata;
  return !!meta && typeof meta.x === "number" && typeof meta.y === "number";
};

/** The public table map carries no plan, so the canvas gets one synthesized around the tables. */
function toFloorPlan(placed: PlacedTable[], fits: (table: PublicTableMapTable) => boolean) {
  let width = MIN_WIDTH;
  let height = MIN_HEIGHT;
  const tables: Table[] = placed.map((t) => {
    const m = t.shapeMetadata;
    const w = m.width ?? 80;
    const h = m.height ?? 80;
    width = Math.max(width, (m.x ?? 0) + w + EDGE_PADDING);
    height = Math.max(height, (m.y ?? 0) + h + EDGE_PADDING);
    const shape = m.shape === "circle" || m.shape === "rectangle" ? m.shape : "square";
    return {
      id: t.id,
      name: t.name,
      tableNumber: null,
      capacity: t.capacity,
      minCovers: 1,
      maxCovers: t.capacity,
      location: null,
      isActive: true,
      priority: 0,
      status: "AVAILABLE",
      venueId: null,
      floorPlanId: "table-map",
      shapeMetadata: {
        x: m.x ?? 0,
        y: m.y ?? 0,
        width: w,
        height: h,
        rotation: m.rotation,
        shape,
        color: m.color,
      },
      createdAt: "",
      updatedAt: "",
    };
  });
  const floorPlan: FloorPlan = {
    id: "table-map",
    venueId: "",
    name: "",
    isActive: false,
    layoutJson: { width, height },
    tables,
    createdAt: "",
    updatedAt: "",
  };
  // Free tables that fit read as available (highlighted); everything else is out of play.
  const statuses = new Map<string, TableDisplayStatus>(
    placed.map((t) => [t.id, fits(t) ? "available" : "seated"])
  );
  return { floorPlan, tables, statuses };
}

class MapBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

export interface TableMapProps {
  tables: PublicTableMapTable[];
  fits: (table: PublicTableMapTable) => boolean;
  onChoose: (tableId: string) => void;
}

/**
 * Read-only floor-plan map: free fitting tables are highlighted and a tap chooses one. Renders
 * nothing when no table has a position or when the canvas fails, leaving the listbox as the
 * fallback.
 */
export function TableMap({ tables, fits, onChoose }: TableMapProps) {
  const built = useMemo(() => {
    const placed = tables.filter(isPlaced);
    return placed.some(fits) ? toFloorPlan(placed, fits) : null;
  }, [tables, fits]);
  if (!built) return null;
  return (
    <MapBoundary>
      <div className={styles.map}>
        <Suspense fallback={null}>
          <FloorPlanCanvas
            floorPlan={built.floorPlan}
            tables={built.tables}
            onTableMove={NOOP}
            onTableSelect={(id) => {
              const table = tables.find((t) => t.id === id);
              if (id && table && fits(table)) onChoose(id);
            }}
            selectedTableId={null}
            readOnly
            tableStatuses={built.statuses}
          />
        </Suspense>
      </div>
    </MapBoundary>
  );
}
