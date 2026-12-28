import { useMemo } from "react";
import type { Table } from "@mbe/types";
import type { StaffTonight } from "./useStaffTonight.js";
import { useVenueFormat } from "./useVenueFormat.js";
import { closedTableIdsAt } from "../utils/tonight-blocks.js";
import { serviceMinuteOf } from "../utils/service-day.js";

const NONE: ReadonlySet<string> = new Set();

/**
 * Tables staff have paused as of `now` (#14413): never suggest or preselect one, but let the host
 * pick it. Empty until the venue's config has loaded, so a failed read hides nothing.
 */
export function usePausedTableIds(
  { config, serviceDate }: Pick<StaffTonight, "config" | "serviceDate">,
  tables: readonly Table[],
  now: Date
): ReadonlySet<string> {
  const { timeZone } = useVenueFormat();
  return useMemo(() => {
    if (!config || !serviceDate) return NONE;
    const minute = serviceMinuteOf(now, timeZone, serviceDate);
    return closedTableIdsAt(config, timeZone, tables, serviceDate, minute);
  }, [config, serviceDate, tables, now, timeZone]);
}
