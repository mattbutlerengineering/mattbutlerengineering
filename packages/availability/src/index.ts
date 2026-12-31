export { addDays, weekdayIndexOf, weekdayOf } from "./civil-date.js";
export { servicesWithSeating } from "./add-seating.js";
export { hasHoursOn } from "./has-hours.js";
export { SCOPE_HORIZON_DAYS, coversDate } from "./scope-reach.js";
export { currentServiceDateV2, lastServiceDateV2 } from "./current-service-date.js";
export { firstOccurrenceOnOrAfter, type OccurrenceRule } from "./first-occurrence.js";
export {
  diffDays,
  diffDays as diffDaysV2,
  type DayDiff,
  type DiffDaysOptions,
} from "./diff-days.js";
export {
  type DayTrace,
  type TraceOptions,
  type TraceReason,
  type TraceWindow,
  type TracedTime,
} from "./trace-day.js";
export { openWindowsOf, type OpenWindow } from "./open-windows.js";
export { localDateTimeOf, serviceDayInstant } from "./instant.js";
export type {
  LayerDetail,
  LayerHoursService,
  LayerSeries,
  LayerTarget,
  LayerTonight,
} from "./layer-detail.js";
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
  MINUTES_PER_DAY,
  WEEKDAYS,
  WHOLE_DAY,
  type BookingOpen,
  type Layer,
  type LayerKind,
  type ResolvedClosure,
  type ResolvedDay,
  type ResolvedDaySummary,
  type ResolvedService,
  type ServiceDate,
  type Weekday,
} from "./types.js";
export {
  DEFAULT_SLOT_INTERVAL,
  activeHoldWindow,
  checkPacingForSlot,
  checkTableConflict,
  estimateDuration,
  estimateDurationForService,
  filterSuitableTables,
  overlapWindow,
  scoreTableForSlot,
  selectBestTable,
  type EngineSettings,
  type HoldSlim,
  type ReservationSlim,
  type TableCandidate,
  type TableFilter,
  type TableSelectionOptions,
} from "./slot-rules.js";
export {
  filterSuitableCombinations,
  selectBestCombination,
  type BookingChannel,
  type BookingRequest,
  type EngineTable,
  type EngineTableCombination,
  type HardReason,
  type ResolvedCombinationMatch,
  type Slot,
  type SoftLimit,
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
  type GateFacts,
  type GateStep,
  type PipelineFacts,
  type PipelineResult,
  type StepStatus,
} from "./pipeline/run-pipeline.js";
export {
  MAX_REBOOK_OFFERS,
  REBOOK_WINDOW_DAYS,
  rebookOfferId,
  rebookOffers,
  rebookOffers as rebookOffersV2,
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
export { expandSectionBlocks, type ExpandedAvailabilityBlock } from "./expand-section-blocks.js";
export {
  blockedTableIdsAtV2,
  blockedTableIdsAtV2 as blockedTableIdsAt,
  conflictBufferAtV2,
  conflictBufferAtV2 as conflictBufferAt,
  createDayResolverV2,
  createDayResolverV2 as createDayResolver,
  createPipelineV2,
  createPipelineV2 as createPipeline,
  freeCombinationsV2,
  owningServiceDateV2,
  owningServiceDateV2 as owningServiceDate,
  owningServiceDayV2,
  turnMinutesAtV2,
  plannedDayV2,
  resolveDaySummaryV2,
  resolveDaySummaryV2 as resolveDaySummary,
  resolveDayV2,
  resolveDayV2 as resolveDay,
  blockedTablesFromDay,
  runPipelineV2,
  runPipelineV2 as runPipeline,
  type AvailabilityConfigV2WithExpandedBlocks,
  type AvailabilitySnapshotV2,
  type AvailabilitySnapshotV2 as AvailabilitySnapshot,
  type BookingSnapshotV2,
  type BookingSnapshotV2 as BookingSnapshot,
  type LayerKindV2,
  type LayerV2,
  type ResolvedDaySummaryV2,
  type ResolvedDayV2,
} from "./resolve-day-v2.js";
export {
  blockCoversDate,
  blockOverlapWindow,
  firstSharedBlockDate,
  intervalStrictlyContains,
  sharedBlockTarget,
  validateConfigV2,
  validateConfigV2 as validateConfig,
  type ConfigIssueCodeV2,
  type ConfigIssueCodeV2 as ConfigIssueCode,
  type ConfigIssueV2,
  type ConfigIssueV2 as ConfigIssue,
  type SharedBlockTarget,
  type ValidateConfigV2Options,
} from "./validate-config-v2.js";
export { regularScheduleOn } from "./regular-schedule.js";
export {
  projectLegacyOperatingHoursV2,
  projectLegacyOperatingHoursV2 as projectLegacyOperatingHours,
  weeklyHoursOf,
  withOpeningPeriods,
  type LegacyDayHours,
  type LegacyOperatingHours,
} from "./legacy-projection-v2.js";
export {
  ARCHIVED_ON_REMOVE_V2,
  ARCHIVED_ON_REMOVE_V2 as ARCHIVED_ON_REMOVE,
  applyChangesV2,
  applyChangesV2 as applyChanges,
  listSlotsV2,
  listSlotsV2 as listSlots,
  stillClosedAfterReopenV2,
  stillClosedAfterReopenV2 as stillClosedAfterReopen,
  traceDayV2,
  traceDayV2 as traceDay,
} from "./engine-v2.js";
