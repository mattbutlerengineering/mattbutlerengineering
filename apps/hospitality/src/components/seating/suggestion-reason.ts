import type { TFunction } from "i18next";
import type { Reservation } from "@mbe/types";
import type { SuggestBooking, TableSuggestion } from "@mbe/availability";
import { formatDurationLabel } from "../../utils/format.js";

/** Converts API reservations to the pure engine's Date-backed booking shape, skipping invalid dates. */
export function toSuggestBookings(
  reservations: readonly Reservation[] | undefined,
  excludeReservationId?: string
): SuggestBooking[] {
  if (!reservations || reservations.length === 0) return [];
  const out: SuggestBooking[] = [];
  for (const r of reservations) {
    if (excludeReservationId && r.id === excludeReservationId) continue;
    const startTime = new Date(r.startTime);
    const endTime = new Date(r.endTime);
    if (Number.isNaN(startTime.getTime()) || Number.isNaN(endTime.getTime())) continue;
    out.push({
      id: r.id,
      tableId: r.tableId,
      ...(r.combinedTableIds?.length ? { occupiedTableIds: r.combinedTableIds } : {}),
      startTime,
      endTime,
      partySize: r.partySize,
      status: r.status,
    });
  }
  return out;
}

/** Formats a pure engine suggestion's structured reason into a crisp localized one-line sentence. */
export function formatSuggestionReason(
  t: TFunction,
  suggestion: TableSuggestion,
  locale: string
): string {
  const { reason } = suggestion;
  const duration = formatDurationLabel((reason.freeMinutes ?? 0) * 60_000, locale);
  const count = reason.wastedSeats;

  switch (reason.code) {
    case "booked_table":
      return t("suggestedTable.reason.bookedTable");
    case "usual_table":
      return t("suggestedTable.reason.usualTable");
    case "matches_preference":
      return t("suggestedTable.reason.matchesPreference", {
        preference: reason.matchedPreference
          ? t(`reservations.seating.${reason.matchedPreference}`)
          : "",
      });
    case "preferred_section":
      return t("suggestedTable.reason.preferredSection");
    case "exact_fit_quiet_section":
      return t("suggestedTable.reason.exactFitQuietSection");
    case "exact_fit_clear":
      return t("suggestedTable.reason.exactFitClear");
    case "exact_fit_before_next":
      return t("suggestedTable.reason.exactFitBeforeNext", { duration });
    case "exact_fit":
      return t("suggestedTable.reason.exactFit");
    case "best_fit_quiet_section":
      return t("suggestedTable.reason.bestFitQuietSection", { count });
    case "best_fit_clear":
      return t("suggestedTable.reason.bestFitClear", { count });
    case "best_fit_before_next":
      return t("suggestedTable.reason.bestFitBeforeNext", { count, duration });
    case "best_fit":
      return t("suggestedTable.reason.bestFit", { count });
    case "over_capacity":
      return t("suggestedTable.reason.overCapacity", { count: -count });
    case "tight_turn":
      return t("suggestedTable.reason.tightTurn", { duration });
  }
}
