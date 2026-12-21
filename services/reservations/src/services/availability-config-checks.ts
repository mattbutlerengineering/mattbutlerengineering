import { createPipeline, createPipelineV2, runPipeline, runPipelineV2 } from "@mbe/availability";
import type {
  AvailabilitySnapshot,
  AvailabilitySnapshotV2,
  BookingSnapshot,
  BookingSnapshotV2,
  PipelineResult,
  ResolvedDay,
  ResolvedDayV2,
} from "@mbe/availability";
import type {
  AvailabilityConfig,
  AvailabilityConfigV2,
  AvailabilityDaySummary,
  DaySummaryService,
  StrandedReservation,
} from "@mbe/types";

/**
 * Read-side checks of a config save, pure over engine output: which future
 * bookings a change strands, and how a resolved day reads on the calendar.
 */

export interface BookedReservation {
  id: string;
  tableId: string | null;
  startTime: Date;
  partySize: number;
  /** The service date it belongs to; set where a scope needs it. */
  date?: Date;
  /** Who it is for; a refusal lists it so the Manager can find the booking. */
  guestName?: string | null;
}

type StrandReason = StrandedReservation["reason"];

const toBareSnapshot = (snapshot: AvailabilitySnapshot): BookingSnapshot => ({
  ...snapshot,
  tables: [],
  reservations: [],
  holds: [],
  settings: null,
});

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
  evaluate: (request: Parameters<typeof runPipeline>[1], now: Date) => PipelineResult,
  booking: BookedReservation
): StrandReason | null {
  const result = evaluate(
    {
      start: booking.startTime,
      partySize: booking.partySize,
      channel: "phone",
      ...(booking.tableId ? { tableId: booking.tableId } : {}),
    },
    booking.startTime
  );
  return strandReasonOf(result);
}

/** The reason the booking's time is no longer served, or null. Table fit is not re-judged. */
export function strandReason(
  snapshot: AvailabilitySnapshot,
  booking: BookedReservation
): StrandReason | null {
  // No inventory or other bookings: this asks only "is this time still served?",
  // so a conflict (no free table) is never mistaken for a stranding.
  const bare = toBareSnapshot(snapshot);
  return strandReasonWith((req, now) => runPipeline(bare, req, now), booking);
}

/** Bookings served before the change and not after it. */
export function findStrandedReservations(
  before: AvailabilitySnapshot,
  after: AvailabilitySnapshot,
  bookings: readonly BookedReservation[]
): StrandedReservation[] {
  const pipelineBefore = createPipeline(toBareSnapshot(before));
  const pipelineAfter = createPipeline(toBareSnapshot(after));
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

/** V2 counterpart of {@link strandReason}. */
export function strandReasonV2(
  snapshot: AvailabilitySnapshotV2,
  booking: BookedReservation
): StrandReason | null {
  const bare = toBareSnapshotV2(snapshot);
  return strandReasonWith((req, now) => runPipelineV2(bare, req, now), booking);
}

/** V2 counterpart of {@link findStrandedReservations}. */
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

function isDayClosed(day: ResolvedDay): boolean {
  const closedAllDay = day.closures.some(
    (c) => c.targetKind === "venue" && c.from <= 0 && c.to >= WHOLE_DAY_MINUTES
  );
  return closedAllDay || day.services.length === 0;
}

function dayLabel(config: AvailabilityConfig, day: ResolvedDay): string {
  if (isDayClosed(day)) return "Closed";
  if (day.explanation.some((l) => l.kind === "special_hours")) return "Special hours";
  return config.schedules.find((s) => s.id === day.scheduleId)?.name ?? "Open";
}

/** Each resolved service's config name, falling back to the day's own (a deleted service). */
function daySummaryServices(
  names: ReadonlyMap<string, string>,
  day: ResolvedDay
): DaySummaryService[] {
  return day.services.map((s) => ({
    venueServiceId: s.venueServiceId,
    name: names.get(s.venueServiceId) ?? s.name,
    opensAt: s.opensAt,
    lastSeatingAt: s.lastSeatingAt,
    closesAt: s.closesAt,
  }));
}

/** A calendar cell: label, closure bands, service count and services (architecture § `GET …/days`). */
export function summarizeDay(config: AvailabilityConfig, day: ResolvedDay): AvailabilityDaySummary {
  const label = dayLabel(config, day);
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
    services: isDayClosed(day) ? [] : daySummaryServices(names, day),
    ...(day.guestMessage ? { guestMessage: day.guestMessage } : {}),
  };
}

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

/** V2 counterpart of {@link summarizeDay}. */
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
