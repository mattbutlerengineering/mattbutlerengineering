import { createPipelineV2, runPipelineV2 } from "@mbe/availability";
import type {
  AvailabilitySnapshotV2,
  BookingSnapshotV2,
  PipelineResult,
  ResolvedDayV2,
} from "@mbe/availability";
import type { AvailabilityConfigV2, AvailabilityDaySummary, StrandedReservation } from "@mbe/types";

/**
 * Read-side checks of a V2 config save, pure over engine output: which future
 * bookings a change strands, and how a resolved day reads on the calendar.
 */

export interface BookedReservation {
  id: string;
  tableId: string | null;
  occupiedTableIds?: readonly string[];
  startTime: Date;
  partySize: number;
  date?: Date;
  guestName?: string | null;
}

type StrandReason = StrandedReservation["reason"];

const toBareSnapshotV2 = (snapshot: AvailabilitySnapshotV2): BookingSnapshotV2 => ({
  ...snapshot,
  tables: [],
  reservations: [],
  holds: [],
  settings: null,
});

function strandReasonOf(result: PipelineResult): StrandReason | null {
  const hardStop = result.steps.find((s) => s.status === "stop");
  if (!hardStop) return null;
  switch (hardStop.code) {
    case "closed":
      return "closed";
    case "outside_service":
      return "outside_service";
    case "blocked":
      return hardStop.facts.targetKind === "booking" ? null : "closed";
    case "no_table":
      return hardStop.facts.tableIssue === "table_blocked" ? "table_blocked" : null;
    default:
      return null;
  }
}

function strandReasonWith(
  evaluate: (request: Parameters<typeof runPipelineV2>[1], now: Date) => PipelineResult,
  booking: BookedReservation
): StrandReason | null {
  const tableIds: ReadonlyArray<string | undefined> = booking.occupiedTableIds?.length
    ? booking.occupiedTableIds
    : booking.tableId
      ? [booking.tableId]
      : [undefined];
  for (const tableId of tableIds) {
    const result = evaluate(
      {
        start: booking.startTime,
        partySize: booking.partySize,
        channel: "phone",
        ...(tableId ? { tableId } : {}),
      },
      booking.startTime
    );
    const reason = strandReasonOf(result);
    if (reason !== null) return reason;
  }
  return null;
}

/** The reason the booking's time is no longer served, or null. Table fit is not re-judged. */
export function strandReasonV2(
  snapshot: AvailabilitySnapshotV2,
  booking: BookedReservation
): StrandReason | null {
  const bare = toBareSnapshotV2(snapshot);
  return strandReasonWith((req, now) => runPipelineV2(bare, req, now), booking);
}

/** Bookings served before the change and not after it. */
export function findStrandedReservationsV2(
  before: AvailabilitySnapshotV2,
  after: AvailabilitySnapshotV2,
  bookings: readonly BookedReservation[]
): StrandedReservation[] {
  const pipelineBefore = createPipelineV2(toBareSnapshotV2(before));
  const pipelineAfter = createPipelineV2(toBareSnapshotV2(after));
  return bookings.flatMap((booking) => {
    const reason = strandReasonWith(pipelineAfter, booking);
    if (reason === null || strandReasonWith(pipelineBefore, booking) !== null) return [];
    return [
      {
        id: booking.id,
        startTime: booking.startTime.toISOString(),
        partySize: booking.partySize,
        reason,
        ...(booking.guestName ? { guestName: booking.guestName } : {}),
        ...(booking.date ? { serviceDate: booking.date.toISOString().slice(0, 10) } : {}),
      },
    ];
  });
}

const WHOLE_DAY_MINUTES = 2880;

function isDayClosedV2(day: ResolvedDayV2): boolean {
  const closedAllDay = day.closures.some(
    (c) => c.targetKind === "venue" && c.from <= 0 && c.to >= WHOLE_DAY_MINUTES
  );
  return closedAllDay || day.services.length === 0;
}

function dayLabelV2(config: AvailabilityConfigV2, day: ResolvedDayV2): string {
  if (isDayClosedV2(day)) return "Closed";
  if (day.exceptionId) {
    const exc = config.dateExceptions.find((e) => e.id === day.exceptionId);
    if (exc?.kind === "different_hours" && exc.services != null) return "Special hours";
  }
  return config.weeklySchedules.find((s) => s.id === day.scheduleId)?.name ?? "Open";
}

/** A calendar cell: label, closure bands, service count and services. */
export function summarizeDayV2(
  config: AvailabilityConfigV2,
  day: ResolvedDayV2
): AvailabilityDaySummary {
  const label = dayLabelV2(config, day);
  const names = new Map(config.venueServices.map((s) => [s.id, s.name]));
  return {
    serviceDate: day.serviceDate,
    label,
    scheduleId: day.scheduleId,
    serviceCount: day.services.length,
    closures: day.closures.map(
      ({ ruleId, targetKind, from, to, bookingTypes, venueServiceId, sectionId }) => ({
        ruleId,
        targetKind,
        from,
        to,
        ...(targetKind === "booking" && bookingTypes ? { bookingTypes } : {}),
        ...(targetKind === "service" && venueServiceId ? { venueServiceId } : {}),
        ...(targetKind === "tables" && sectionId ? { sectionId } : {}),
      })
    ),
    bookingOpen: day.bookingOpen,
    services: isDayClosedV2(day)
      ? []
      : day.services.map((s) => ({
          venueServiceId: s.venueServiceId,
          name: names.get(s.venueServiceId) ?? s.name,
          opensAt: s.opensAt,
          lastSeatingAt: s.lastSeatingAt,
          closesAt: s.closesAt,
        })),
    ...(day.guestMessage ? { guestMessage: day.guestMessage } : {}),
  };
}
