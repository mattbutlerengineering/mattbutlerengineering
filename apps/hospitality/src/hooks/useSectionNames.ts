import { useMemo } from "react";
import { useVenueFloorPlanSections } from "./useFloorPlans.js";

/** The venue's section names by id; empty until read, so a section closure reads as a plain one. */
export function useSectionNames(venueId: string | null): ReadonlyMap<string, string> {
  const sections = useVenueFloorPlanSections({ venueId });
  return useMemo(
    () => new Map((sections.data ?? []).map((section) => [section.id, section.name])),
    [sections.data]
  );
}
