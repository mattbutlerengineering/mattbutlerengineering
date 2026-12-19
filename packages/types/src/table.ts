// Shared table primitives.
//
// Owned here so `reservation.ts` and `floor-plan.ts` can both import them
// without importing each other (breaks the import cycle). Public exports
// from `index.ts` are unchanged — reservation.ts re-exports `Table` and
// `TableStatus`, floor-plan.ts re-exports `TableShapeMetadata`.

export type TableStatus = "AVAILABLE" | "OCCUPIED" | "DIRTY" | "READY";

/** Owner-assigned seat tags shown to guests in the booking widget (#12501). */
export const TABLE_FEATURES = ["window", "booth", "patio", "bar", "quiet", "view"] as const;
export type TableFeature = (typeof TABLE_FEATURES)[number];

export interface TableShapeMetadata {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  shape: "rectangle" | "circle" | "square";
  color?: string;
}

export interface Table {
  id: string;
  name: string;
  tableNumber: string | null;
  capacity: number;
  minCovers: number;
  maxCovers: number | null;
  location: string | null;
  isActive: boolean;
  priority: number;
  status: TableStatus;
  venueId: string | null;
  floorPlanId: string | null;
  sectionId?: string | null;
  /** Owner-assigned seat tags; always present from the API, `[]` when untagged. */
  features?: TableFeature[];
  /** Optional seat-selection upgrade fee in cents (null/undefined = free). */
  upgradeFeeCents?: number | null;
  /** Optional minimum-spend guarantee in cents (null/undefined = none). */
  minimumSpendCents?: number | null;
  shapeMetadata: TableShapeMetadata | null;
  createdAt: string;
  updatedAt: string;
}
