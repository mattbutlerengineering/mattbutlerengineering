export { collapseDayNamedSchedules, weekdayRangeLabel } from "./day-named-schedules.js";
export { addDays, weekdayIndexOf, weekdayOf } from "./civil-date.js";
export { ARCHIVED_ON_REMOVE, applyChanges, applyDraft } from "./apply-draft.js";
export { activeRules } from "./date-rules.js";
export { SCOPE_HORIZON_DAYS, coversDate, isHoursRule } from "./scope-reach.js";
export { currentServiceDate, lastServiceDate } from "./current-service-date.js";
export { expandSectionRules } from "./expand-section-rules.js";
export { alreadyClosed, stillClosedAfterReopen } from "./closure-overlap.js";
export { firstOccurrenceOnOrAfter, type OccurrenceRule } from "./first-occurrence.js";
export { diffDays, type DayDiff, type DiffDaysOptions } from "./diff-days.js";
export {
  traceDay,
  type DayTrace,
  type TraceOptions,
  type TraceReason,
  type TraceWindow,
  type TracedTime,
} from "./trace-day.js";
export { localDateTimeOf, serviceDayInstant } from "./instant.js";
export type {
  LayerDetail,
  LayerHoursService,
  LayerSeries,
  LayerTarget,
  LayerTonight,
} from "./layer-detail.js";
export {
  resolveDay,
  type AvailabilitySnapshot,
  type BookingOpen,
  type Layer,
  type LayerKind,
  type ResolvedClosure,
  type ResolvedDay,
  type ResolvedDaySummary,
} from "./resolve-day.js";
export {
  decodeWeek,
  encodeWeek,
  hoursOn,
  servicesOn,
  type EncodedRow,
  type ServiceHours,
  type ServiceWeek,
  type Week,
} from "./service-days.js";
export {
  regularWeekView,
  weekSpans,
  type DaySpans,
  type ServiceSpan,
  type WeekSpansOptions,
} from "./week-spans.js";
export {
  normalizeLegacyHours,
  type LegacyHours,
  type LegacyHoursFailure,
  type LegacyHoursOptions,
  type LegacyHoursResult,
  type LegacyOverride,
  type LegacyShape,
  type LegacyWindow,
} from "./legacy-hours.js";
export {
  DEFAULT_LAST_SEATING_BUFFER,
  MAX_PAST_MIDNIGHT_SPAN,
  buildLegacyConfig,
  type LegacyMigrationInput,
  type LegacyMigrationNotes,
  type LegacyMigrationResult,
  type PastMidnightWindow,
} from "./legacy-migration.js";
export {
  projectLegacyOperatingHours,
  type LegacyDayHours,
  type LegacyOperatingHours,
} from "./legacy-projection.js";
export {
  MINUTES_PER_DAY,
  WEEKDAYS,
  type ResolvedService,
  type ServiceDate,
  type Weekday,
} from "./types.js";
export { validateConfig, type ConfigIssue, type ConfigIssueCode } from "./validate-config.js";
export {
  DEFAULT_SLOT_INTERVAL,
  activeHoldWindow,
  checkPacingForSlot,
  checkTableConflict,
  estimateDuration,
  filterSuitableTables,
  overlapWindow,
  selectBestTable,
  type EngineSettings,
  type HoldSlim,
  type ReservationSlim,
  type TableCandidate,
  type TableFilter,
} from "./slot-rules.js";
export {
  blockedTableIdsAt,
  conflictBufferAt,
  filterSuitableCombinations,
  freeCombinations,
  judge,
  listSlots,
  owningServiceDate,
  selectBestCombination,
  type BookingChannel,
  type BookingRequest,
  type BookingSnapshot,
  type EngineTable,
  type EngineTableCombination,
  type HardReason,
  type ResolvedCombinationMatch,
  type Slot,
  type SoftLimit,
  type Verdict,
} from "./slots.js";
export {
  GATES,
  REASON_CODES,
  SOFT_CODES,
  type GateId,
  type ReasonCode,
  type SoftCode,
} from "./pipeline/reason-codes.js";
export {
  runPipeline,
  type GateFacts,
  type GateStep,
  type PipelineFacts,
  type PipelineResult,
  type StepStatus,
} from "./pipeline/run-pipeline.js";
export {
  pipelineDisagreement,
  shadowJudge,
  shadowListSlots,
  shadowTraceDay,
  slotDisagreement,
  traceDisagreement,
  type ShadowMismatch,
  type SlotShadowMismatch,
  type TraceShadowMismatch,
} from "./pipeline/shadow.js";
export { WEEK_CHANGES_DAYS, weekChanges, type WeekChange } from "./week-changes.js";
export {
  MAX_REBOOK_OFFERS,
  REBOOK_WINDOW_DAYS,
  rebookOfferId,
  rebookOffers,
  type RebookReservation,
  type RebookResult,
} from "./rebook.js";
export {
  DEFAULT_SUGGESTION_LIMIT,
  DEFAULT_TURN_BUFFER_MINUTES,
  inferGuestUsualTableId,
  suggestTables,
  type SectionLoad,
  type SuggestBooking,
  type SuggestGuestPreference,
  type SuggestTableCandidate,
  type SuggestTablesInput,
  type SuggestionReason,
  type SuggestionReasonCode,
  type TableSuggestion,
} from "./suggest-table.js";
