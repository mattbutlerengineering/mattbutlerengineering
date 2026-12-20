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
  createDayResolver,
  resolveDay,
  resolveDaySummary,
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
  createJudge,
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
export { expandSectionBlocks, type ExpandedAvailabilityBlock } from "./expand-section-blocks.js";
export {
  blockedTableIdsAtV2,
  conflictBufferAtV2,
  createDayResolverV2,
  owningServiceDateV2,
  owningServiceDayV2,
  plannedDayV2,
  resolveDaySummaryV2,
  resolveDayV2,
  runPipelineV2,
  type AvailabilityConfigV2WithExpandedBlocks,
  type AvailabilitySnapshotV2,
  type BookingSnapshotV2,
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
  type ConfigIssueCodeV2,
  type ConfigIssueV2,
  type SharedBlockTarget,
} from "./validate-config-v2.js";
export {
  foldV1ToV2,
  type FoldReconciliation,
  type FoldV1ToV2Options,
  type FoldV1ToV2Result,
  type FoldedRuleMapping,
  type SoftDeletedV1DateRule,
  type V1DateRuleMetadata,
} from "./fold-v1-to-v2.js";
export { projectLegacyOperatingHoursV2 } from "./legacy-projection-v2.js";
export {
  assertResolvedDayEquality,
  compareResolvedDays,
  type AssertResolvedDayEqualityOptions,
  type EqualityMismatch,
} from "./config-fold-equality.js";
export {
  ARCHIVED_ON_REMOVE_V2,
  applyChangesV2,
  createJudgeV2,
  currentServiceDateV2,
  diffDaysV2,
  judgeV2,
  listSlotsV2,
  rebookOffersV2,
  stillClosedAfterReopenV2,
  traceDayV2,
} from "./engine-v2.js";
