import { Component, Suspense, useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Skeleton, SkeletonGroup, Text } from "@mattbutlerengineering/rialto";
import type { FloorPlan, Table, TableDisplayStatus } from "@mbe/types";
import type { PublicTableMapTable } from "@mbe/api-client";
import { tableBounds } from "../floor-plan/room-geometry.js";
import styles from "./TableChoiceStep.module.css";
import { lazyPage } from "../../utils/lazy-page.js";

// Konva is heavy and the widget is embedded: load the canvas only when a map is drawn.
const FloorPlanCanvas = lazyPage(() => import("../floor-plan/FloorPlanCanvas"), "FloorPlanCanvas");

// Smallest plan to draw, so a room with one or two tables isn't blown up to fill the card.
const MIN_WIDTH = 400;
const MIN_HEIGHT = 240;
const EDGE_PADDING = 48;
const DEFAULT_TABLE_SIZE = 80;
const NOOP = () => {};

type PlacedTable = PublicTableMapTable & {
  shapeMetadata: NonNullable<PublicTableMapTable["shapeMetadata"]>;
};

const isPlaced = (table: PublicTableMapTable): table is PlacedTable => {
  const meta = table.shapeMetadata;
  return !!meta && typeof meta.x === "number" && typeof meta.y === "number";
};

/** The box the tables occupy. `x`/`y` are each table's centre (see TableShape). */
function boundsOf(placed: PlacedTable[]) {
  const boxes = placed.map(({ shapeMetadata: m }) =>
    tableBounds({
      x: m.x ?? 0,
      y: m.y ?? 0,
      width: m.width ?? DEFAULT_TABLE_SIZE,
      height: m.height ?? DEFAULT_TABLE_SIZE,
      rotation: m.rotation ?? 0,
    })
  );
  const left = Math.min(...boxes.map((box) => box.left));
  const top = Math.min(...boxes.map((box) => box.top));
  const contentWidth = Math.max(...boxes.map((box) => box.right)) - left;
  const contentHeight = Math.max(...boxes.map((box) => box.bottom)) - top;
  const width = Math.max(MIN_WIDTH, contentWidth + EDGE_PADDING * 2);
  const height = Math.max(MIN_HEIGHT, contentHeight + EDGE_PADDING * 2);
  return {
    width,
    height,
    offsetX: (width - contentWidth) / 2 - left,
    offsetY: (height - contentHeight) / 2 - top,
  };
}

/** The public table map carries no plan, so the canvas gets one framed around the tables. */
function toFloorPlan(placed: PlacedTable[], fits: (table: PublicTableMapTable) => boolean) {
  const { width, height, offsetX, offsetY } = boundsOf(placed);
  const tables: Table[] = placed.map((t) => {
    const m = t.shapeMetadata;
    const shape = m.shape === "circle" || m.shape === "rectangle" ? m.shape : "square";
    return {
      id: t.id,
      name: t.name,
      tableNumber: null,
      capacity: t.capacity,
      minCovers: 1,
      maxCovers: t.maxCovers ?? t.capacity,
      location: null,
      // Out of play for this guest reads as the quiet inactive look, never as a staff status.
      isActive: fits(t),
      priority: 0,
      status: "AVAILABLE",
      venueId: null,
      floorPlanId: "table-map",
      upgradeFeeCents: t.upgradeFeeCents ?? null,
      minimumSpendCents: t.minimumSpendCents ?? null,
      shapeMetadata: {
        x: (m.x ?? 0) + offsetX,
        y: (m.y ?? 0) + offsetY,
        width: m.width ?? DEFAULT_TABLE_SIZE,
        height: m.height ?? DEFAULT_TABLE_SIZE,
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
  const statuses = new Map<string, TableDisplayStatus>(placed.map((t) => [t.id, "available"]));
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
  /** Currently previewed table id on the map, or null when none is selected. */
  selectedTableId?: string | null;
  onChoose: (tableId: string) => void;
}

/**
 * Read-only floor-plan map: free fitting tables are highlighted and a tap previews one. Renders
 * nothing when no table has a position or when the canvas fails, leaving the listbox as the
 * fallback.
 */
export function TableMap({ tables, fits, selectedTableId = null, onChoose }: TableMapProps) {
  const { t } = useTranslation();
  const built = useMemo(() => {
    const placed = tables.filter(isPlaced);
    return placed.some(fits) ? toFloorPlan(placed, fits) : null;
  }, [tables, fits]);
  const hasPricedTable = useMemo(
    () =>
      tables.some(
        (table) =>
          fits(table) && ((table.upgradeFeeCents ?? 0) > 0 || (table.minimumSpendCents ?? 0) > 0)
      ),
    [tables, fits]
  );
  if (!built) return null;
  return (
    <MapBoundary>
      <div className={styles.map}>
        {hasPricedTable && (
          <Text as="p" className={styles.mapLegend}>
            {t("bookingWidget.tableChoice.mapPricingLegend")}
          </Text>
        )}
        <Suspense
          fallback={
            <SkeletonGroup>
              <div
                style={{
                  aspectRatio: `${built.floorPlan.layoutJson.width} / ${built.floorPlan.layoutJson.height}`,
                }}
              >
                <Skeleton width="100%" height="100%" />
              </div>
              <Skeleton variant="text" />
            </SkeletonGroup>
          }
        >
          <FloorPlanCanvas
            floorPlan={built.floorPlan}
            tables={built.tables}
            onTableMove={NOOP}
            onTableSelect={(id) => {
              const table = tables.find((tableItem) => tableItem.id === id);
              if (id && table && fits(table)) onChoose(id);
            }}
            selectedTableId={selectedTableId}
            readOnly
            guestView
            tableStatuses={built.statuses}
          />
        </Suspense>
      </div>
    </MapBoundary>
  );
}
