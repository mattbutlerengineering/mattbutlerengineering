// API types
export type {
  ApiResponse,
  ApiMeta,
  PaginatedResponse,
  Pagination,
  HealthResponse,
  ReadinessResponse,
  ReadinessCheckStatus,
  HealthCheck,
  ProblemDetails,
} from "./api.js";
export { createProblemDetails, titleForStatus } from "./api.js";

// User types
export type {
  User,
  UserStats,
  UserProfile,
  UserPreferences,
  CreateUserRequest,
  UpdateUserRequest,
  UpdatePreferencesRequest,
} from "./user.js";

// Reservation types
export { TABLE_FEATURES } from "./table.js";
export type { TableFeature } from "./table.js";
export type {
  ReservationStatus,
  EventHoldReleaseReason,
  ReservationSource,
  PublicReservationSource,
  DepositStatus,
  Deposit,
  Table,
  TableStatus,
  Reservation,
  InviteRsvpSummary,
  Occasion,
  SeatingPreference,
  CreateReservationRequest,
  UpdateReservationRequest,
  CreateTableRequest,
  UpdateTableRequest,
  UpdateTableStatusRequest,
  WalkInRequest,
} from "./reservation.js";
export {
  TABLE_VALID_TRANSITIONS,
  EVENT_HOLD_RELEASE_REASONS,
  RESERVATION_SOURCES,
  PUBLIC_RESERVATION_SOURCES,
} from "./reservation.js";

// Venue types
export type {
  VenueGroup,
  Venue,
  PublicVenue,
  OperatingHours,
  DaySchedule,
  VenueSettings,
  VenueSettingsPatch,
  PacingRule,
  DurationRule,
  DepositType,
  DepositConfig,
  PublicVenueDeposit,
  PublicVenueSettings,
  PublicVenueConfig,
  CreateDepositPaymentIntentRequest,
  DepositIntentType,
  DepositPaymentIntent,
  CreateVenueGroupRequest,
  UpdateVenueGroupRequest,
  CreateVenueRequest,
  UpdateVenueRequest,
} from "./venue.js";
export type { BookingExperience, VenueProfile } from "./schemas/venue.js";

// Availability types
export type {
  TimeSlot,
  PartySizeBounds,
  AvailableTable,
  DateAvailability,
  AvailabilityQuery,
  DateRangeQuery,
  ReservationHold,
  CreateHoldRequest,
  ConfirmHoldRequest,
  ConflictCheckResult,
  PacingCheckResult,
} from "./availability.js";

// Guest types
export type {
  Guest,
  GuestRiskScore,
  GuestRecognition,
  SiblingGroupRecognition,
  StaffNote,
  CommunicationPreference,
  CreateGuestRequest,
  UpdateGuestRequest,
  GuestSearchParams,
  GuestSegment,
  LapsingGuest,
} from "./guest.js";
export type { GroupGuestConsentStatus } from "./schemas/guest.js";

// Guest agent token types (Link Once Guest MCP, #13689)
export {
  GUEST_AGENT_TOKEN_PREFIX,
  GUEST_AGENT_TOKEN_MAX_ACTIVE,
  GUEST_AGENT_TOKEN_MAX_EXPIRY_DAYS,
  GUEST_AGENT_TOKEN_MAX_PARTY_SIZE,
  GUEST_AGENT_TOKEN_MAX_DEPOSIT_CENTS,
  GUEST_AGENT_TOKEN_LABEL_MAX_LENGTH,
  GUEST_AGENT_AUDIT_TOOL_MAX_LENGTH,
  GuestAgentMandateSchema,
  CreateGuestAgentTokenRequestSchema,
  GuestAgentTokenSchema,
  MintedGuestAgentTokenSchema,
  GuestAgentVerifyFailureReasonSchema,
  GuestAgentMandateActionSchema,
  GuestAgentMandateViolationReasonSchema,
  GuestAgentAuditEntrySchema,
} from "./guest-agent-token.js";
export type {
  GuestAgentMandate,
  CreateGuestAgentTokenRequest,
  GuestAgentToken,
  MintedGuestAgentToken,
  GuestAgentVerifyFailureReason,
  GuestAgentMandateAction,
  GuestAgentMandateViolationReason,
  GuestAgentAuditEntry,
} from "./guest-agent-token.js";

// Waitlist types
export type {
  WaitlistJoinRequest,
  WaitlistJoinResult,
  WaitlistEstimate,
  WaitlistStatus,
  WaitlistNotificationChannel,
  WaitlistEntry,
  CreateWaitlistEntryRequest,
  TimeWaitlistStatus,
  TimeWaitlistEligibleReason,
  TimeWaitlistEligibleSlot,
  TimeWaitlistEligibility,
  TimeWaitlistJoinRequest,
  TimeWaitlistJoinResult,
  TimeWaitlistStatusView,
  TimeWaitlistEntry,
} from "./waitlist.js";

// Slot alert types (automated cancellation backfill, #12877, #13626)
export type {
  SlotAlertStatus,
  CreateSlotAlertBody,
  SlotAlertResponse,
  SlotAlertStatusView,
  ClaimSlotAlertRequest,
  ClaimSlotAlertResponse,
} from "./slot-alert.js";

// Reservation time-upgrade authorization types (#13118) and host controls/reporting (#13124)
export type {
  TimeUpgradeMode,
  TimeUpgradeNotificationChannel,
  TimeUpgradeEligibility,
  TimeUpgradeNotificationStatus,
  TimeUpgradeOpeningEventOutcome,
  TimeUpgradeChangeReason,
  ReservationTimeUpgradeStatus,
  ReservationTimeUpgradeExpiredReason,
  ReservationTimeUpgradeAuthorization,
  TimeUpgradeAuthorizationView,
  CreateTimeUpgradeAuthorizationRequest,
  AcknowledgeTimeUpgradeFollowUpRequest,
  RevokeTimeUpgradeAuthorizationRequest,
  VenueTimeUpgradeSettings,
  SetVenueTimeUpgradeModeRequest,
  TimeUpgradeNotificationSummary,
  TimeUpgradeChangeSummary,
  TimeUpgradePreferredMatchCounts,
  TimeUpgradeCompletedCoverCounts,
  TimeUpgradeAuthorizationCounts,
  TimeUpgradeNotificationCounts,
  TimeUpgradePilotDayReport,
  TimeUpgradePilotReport,
  ManagedTimeUpgradeSummary,
} from "./time-upgrade.js";
export {
  TIME_UPGRADE_MODES,
  TIME_UPGRADE_NOTIFICATION_CHANNELS,
  TIME_UPGRADE_NOTIFICATION_STATUSES,
  TIME_UPGRADE_OPENING_OUTCOMES,
  TIME_UPGRADE_CHANGE_REASONS,
  RESERVATION_TIME_UPGRADE_STATUSES,
  RESERVATION_TIME_UPGRADE_EXPIRED_REASONS,
} from "./time-upgrade.js";

// Agent types
export type {
  AgentSessionStatus,
  AgentSession,
  CreateAgentSessionRequest,
  AgentSessionEvent,
} from "./agent.js";

// Table status types (shared floor-plan display-status derivation)
export type {
  TableDisplayStatus,
  TableDisplayStatusInput,
  TableStatusDelta,
} from "./table-status.js";
export { deriveTableDisplayStatus, RESERVED_SOON_WINDOW_MINUTES } from "./table-status.js";

// Guest segment (VIP / Repeat / New) — one definition shared by client badges and server counts
export type { GuestSegmentName } from "./guest-segment.js";
export {
  classifyGuestSegment,
  hasVipTag,
  VIP_TAG,
  VIP_VISIT_THRESHOLD,
  REPEAT_VISIT_THRESHOLD,
} from "./guest-segment.js";

// Venue onboarding wizard: the closed value sets its pickers offer (#9475)
export type {
  OfferedTimezone,
  OfferedCurrencyCode,
  RoomTemplateId,
  RoomSizeId,
} from "./venue-onboarding.js";
export {
  OFFERED_TIMEZONES,
  OFFERED_CURRENCY_CODES,
  ROOM_TEMPLATE_IDS,
  ROOM_SIZE_IDS,
} from "./venue-onboarding.js";

// Floor plan types
export type {
  FloorPlan,
  FloorPlanLayout,
  WallLayout,
  SectionLayout,
  TableShapeMetadata,
  CreateFloorPlanRequest,
  UpdateFloorPlanRequest,
  UpdateTablePositionRequest,
  BulkUpdateTablePositionsRequest,
} from "./floor-plan.js";

// SSE event catalog (shared server/client event vocabulary)
export type {
  SsePayloadMap,
  GuestSignalEventData,
  PresenceFocus,
  PresenceAction,
  PresenceMarker,
  PresenceChangedEventData,
  SseEventName,
  SseQueryKey,
  SseEventDefinition,
  SseEvent,
} from "./sse-events.js";
export { SSE_EVENT_CATALOG, SSE_EVENT_NAMES } from "./sse-events.js";

// Error classes
export { AppError } from "./errors.js";

// Date utilities
export { toDateString } from "./date.js";

// Party-fits-table rule (shared by server availability and client seating)
export type { PartyFitTable } from "./party-fit.js";
export { partyFitsTable, tableMaxCovers } from "./party-fit.js";
export { depositIn, takesDepositsIn } from "./deposit-currency.js";
export { namesAllergen } from "./allergens.js";
export { phoneSearchForms } from "./phone-search.js";
export { sameGuestName } from "./guest-name.js";

// "Add a seating at X" what-if over the Lost Demand Ledger (#9486)
export type { CandidateSeating } from "./lost-demand-what-if.js";
export { busiestTurnedAwaySlot, countWeekday } from "./lost-demand-what-if.js";

// Zod Schemas
export * from "./schemas/index.js";

// Endpoint definitions (one statement per endpoint's wire contract)
export * from "./endpoints/index.js";

export * from "./golden-hour.js";
export { slugify } from "./slug.js";
