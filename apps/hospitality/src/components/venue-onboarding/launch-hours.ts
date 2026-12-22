import type { AvailabilityConfigV2, AvailabilityConfigV2Changes } from "@mbe/types";
import { draftToChanges, type QuickSetupDraft } from "../availability/quick-setup-draft.js";

/**
 * The PUT body that makes the wizard's hours the new venue's default weekly schedule.
 */
export function launchHoursChanges(
  draft: QuickSetupDraft,
  derived: AvailabilityConfigV2,
  newId: () => string
): AvailabilityConfigV2Changes {
  const changes = draftToChanges(draft, derived, newId);
  const named = new Set((changes.upsert.weeklyScheduleServices ?? []).map((s) => s.venueServiceId));
  const unused = derived.venueServices.filter((s) => !s.archivedAt && !named.has(s.id));
  if (unused.length === 0) return changes;
  return {
    ...changes,
    remove: { ...changes.remove, venueServices: unused.map((s) => s.id) },
  };
}
