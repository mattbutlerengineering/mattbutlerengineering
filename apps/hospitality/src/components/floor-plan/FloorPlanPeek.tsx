import { Component, Suspense, useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Text } from "@mattbutlerengineering/rialto";
import type { FloorPlan, Table } from "@mbe/types";
import type { PublicFloorPlanPeekTable } from "@mbe/api-client";
import styles from "./FloorPlanPeek.module.css";
import { lazyPage } from "../../utils/lazy-page.js";

// Konva is heavy and this is a public page: load the canvas only when a peek is drawn.
const FloorPlanCanvas = lazyPage(() => import("./FloorPlanCanvas"), "FloorPlanCanvas");

const MIN_WIDTH = 800;
const MIN_HEIGHT = 600;
const EDGE_PADDING = 40;
const NOOP = () => {};

/** The public peek carries geometry only, so the canvas gets a plan synthesized around the tables. */
function toFloorPlan(peek: PublicFloorPlanPeekTable[]): { floorPlan: FloorPlan; tables: Table[] } {
  let width = MIN_WIDTH;
  let height = MIN_HEIGHT;
  const tables: Table[] = peek.map((p, index) => {
    width = Math.max(width, p.x + p.width + EDGE_PADDING);
    height = Math.max(height, p.y + p.height + EDGE_PADDING);
    const shape = p.shape === "circle" || p.shape === "rectangle" ? p.shape : "square";
    return {
      id: `peek-${index}`,
      name: "",
      tableNumber: null,
      capacity: 0,
      minCovers: 1,
      maxCovers: 1,
      location: null,
      isActive: true,
      priority: 0,
      status: "AVAILABLE",
      venueId: null,
      floorPlanId: "peek",
      shapeMetadata: {
        x: p.x,
        y: p.y,
        width: p.width,
        height: p.height,
        rotation: p.rotation,
        shape,
      },
      createdAt: "",
      updatedAt: "",
    };
  });
  const floorPlan: FloorPlan = {
    id: "peek",
    venueId: "",
    name: "",
    isActive: false,
    layoutJson: { width, height },
    tables,
    createdAt: "",
    updatedAt: "",
  };
  return { floorPlan, tables };
}

class PeekBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

export interface FloorPlanPeekProps {
  tables: PublicFloorPlanPeekTable[];
}

/**
 * Read-only room layout for the public venue page (#12538). The map is one labelled image with a
 * text summary; the canvas inside is `inert`, so it has no edit, drag, select or focus
 * affordances. Renders nothing when the venue has no placed tables.
 */
export function FloorPlanPeek({ tables }: FloorPlanPeekProps) {
  const { t } = useTranslation();
  const built = useMemo(() => (tables.length > 0 ? toFloorPlan(tables) : null), [tables]);
  if (!built) return null;
  return (
    <section className={styles.section} aria-label={t("publicBooking.floorPlanHeading")}>
      <Text variant="label" as="h2">
        {t("publicBooking.floorPlanHeading")}
      </Text>
      <PeekBoundary>
        <div className={styles.map} role="img" aria-label={t("publicBooking.floorPlanLabel")}>
          <div inert aria-hidden="true">
            <Suspense fallback={null}>
              <FloorPlanCanvas
                floorPlan={built.floorPlan}
                tables={built.tables}
                onTableMove={NOOP}
                onTableSelect={NOOP}
                selectedTableId={null}
                readOnly
              />
            </Suspense>
          </div>
        </div>
      </PeekBoundary>
      <Text variant="caption" color="secondary">
        {t("publicBooking.floorPlanSummary", { count: tables.length })}
      </Text>
    </section>
  );
}
