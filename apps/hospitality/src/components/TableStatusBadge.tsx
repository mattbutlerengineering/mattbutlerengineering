import { useTranslation } from "react-i18next";
import { Badge } from "@mattbutlerengineering/rialto";
import type { TableStatus } from "@mbe/types";

const STATUS_LABEL_KEYS = {
  AVAILABLE: "floorPlan.tableStatus.available",
  OCCUPIED: "floorPlan.tableStatus.occupied",
  DIRTY: "floorPlan.tableStatus.dirty",
  READY: "floorPlan.tableStatus.ready",
} as const satisfies Record<TableStatus, string>;

/** The tones of the floor plan and the timeline's table menu, so the drawer matches what was tapped. */
const STATUS_VARIANTS: Record<TableStatus, "success" | "error" | "warning" | "neutral"> = {
  AVAILABLE: "success",
  OCCUPIED: "error",
  DIRTY: "warning",
  READY: "neutral",
};

export function TableStatusBadge({ status }: { status: TableStatus }) {
  const { t } = useTranslation();
  return <Badge variant={STATUS_VARIANTS[status]}>{t(STATUS_LABEL_KEYS[status])}</Badge>;
}
