export { ApiClient, ApiClientError, ApiValidationError } from "./client.js";
export type { ClientConfig, ErrorCategory, PerRequestOptions } from "./client.js";
export { parseProblemDetails } from "./problem-details.js";
export { retry } from "./retry.js";
export type { RetryOptions } from "./retry.js";

export { ActivityClient } from "./activity.js";
export { UsersClient } from "./users.js";
export {
  ReservationsClient,
  type ListReservationsParams,
  type ReservationUpdateResult,
} from "./reservations.js";
export { VenuesClient, VenueGroupsClient } from "./venues.js";
export { VenueTeamClient } from "./venue-team.js";
export {
  TimeUpgradesClient,
  type ListTimeUpgradeChangesParams,
  type GetTimeUpgradeReportParams,
  type ReservationEventEntry,
} from "./time-upgrades.js";
export { AccessTokensClient } from "./access-tokens.js";
export { GuestAgentTokensClient } from "./guest-agent-tokens.js";
export { TablesClient, type ListTablesParams, type TableStatusChange } from "./tables.js";
export {
  GuestsClient,
  type ListGuestsParams,
  type SearchGuestsParams,
  type FindOrCreateGuestRequest,
  type InviteMemberRequest,
} from "./guests.js";
export { FloorPlansClient } from "./floor-plans.js";
export { FloorPlanSectionsClient } from "./floor-plan-sections.js";
export { TableCombinationsClient } from "./table-combinations.js";
export { MenusClient } from "./menus.js";
export type { MenuWithSections } from "./menus.js";
export { DepositsClient, type CreateDepositRequest, type DepositTransition } from "./deposits.js";
export { PublicVenueClient } from "./public-venue.js";
export { WaitlistClient } from "./waitlist.js";
export { EventsClient, type PresenceHeartbeat } from "./events.js";
export { EventRequestsClient } from "./event-requests.js";
export type { ListEventRequestsParams } from "./event-requests.js";
export {
  BriefingClient,
  type GetBriefingParams,
  type BriefingEntry as ApiBriefingEntry,
  type BriefingGuest as ApiBriefingGuest,
} from "./briefing.js";
export {
  AvailabilityClient,
  HoldsClient,
  type GetTimeSlotsParams,
  type GetVenueTimeSlotsParams,
  type GetDatesParams,
  type PublicTableMap,
  type PublicTableMapTable,
  type PublicFloorPlanPeek,
  type PublicFloorPlanPeekTable,
} from "./availability.js";
export { streamNDJSON, StreamRequestError, type StreamConfig } from "./streaming.js";
export {
  AgentSessionClient,
  type SessionSummary,
  type PaginatedSessions,
  type CreateSessionRequest,
  type ListSessionsParams,
} from "./agent-sessions.js";
export {
  FeedbackClient,
  type FeedbackType,
  type FeedbackContext,
  type SubmitFeedbackRequest,
  type SubmittedFeedback,
  type ChatReplyRating,
} from "./feedback.js";
export { PreServiceNudgesClient } from "./pre-service-nudges.js";
export { AgentMemoryClient, type AgentMemoryNote } from "./agent-memory.js";
export {
  VenueKnowledgeClient,
  type VenueKnowledgeAudience,
  type VenueKnowledgeCategory,
  type VenueKnowledgeEntry,
  type ListVenueKnowledgeParams,
  type CreateVenueKnowledgeRequest,
  type UpdateVenueKnowledgeRequest,
} from "./venue-knowledge.js";
export {
  ChatHandoffsClient,
  type ChatHandoff,
  type ChatHandoffStatus,
  type CreateChatHandoffRequest,
} from "./chat-handoffs.js";
export {
  AgentAutonomyClient,
  type AgentAutonomyTaskType,
  type AgentAutonomyLevel,
  type AgentAutonomySettings,
} from "./agent-autonomy.js";
export { RecoveryCasesClient } from "./recovery-cases.js";
export {
  ChatConversationsClient,
  type ChatProposalState,
  type ChatConversationSummary,
  type StoredChatMessage,
  type StoredChatConversation,
  type PutChatMessageRequest,
  type SetChatProposalRequest,
} from "./chat-conversations.js";
export type { SystemHealth, ServiceHealth } from "./health.js";
export { HealthClient } from "./health.js";
export type {
  ManageReservationData,
  ManagedDeposit,
  InviteData,
  ProposalData,
  ProposalAcceptResult,
  ProposalDeclineResult,
  ManagedInviteSummary,
  InviteRsvp,
  ManagedRebookOffer,
  ManagedVenueCancellation,
  RebookedReservation,
  ManagedReservation,
  ManagedReservationChanges,
  ManagedReservationVenue,
  ManagedVenueAddress,
  GuestSignal,
} from "./reservations.js";

import { ApiClient } from "./client.js";
import type { ApiClientError, ApiValidationError } from "./client.js";
import { ActivityClient } from "./activity.js";
import { UsersClient } from "./users.js";
import { ReservationsClient } from "./reservations.js";
import { VenuesClient, VenueGroupsClient } from "./venues.js";
import { VenueTeamClient } from "./venue-team.js";
import { TimeUpgradesClient } from "./time-upgrades.js";
import { AccessTokensClient } from "./access-tokens.js";
import { GuestAgentTokensClient } from "./guest-agent-tokens.js";
import { TablesClient } from "./tables.js";
import { GuestsClient } from "./guests.js";
import { FloorPlansClient } from "./floor-plans.js";
import { FloorPlanSectionsClient } from "./floor-plan-sections.js";
import { TableCombinationsClient } from "./table-combinations.js";
import { MenusClient } from "./menus.js";
import { PublicVenueClient } from "./public-venue.js";
import { WaitlistClient } from "./waitlist.js";
import { EventsClient } from "./events.js";
import { EventRequestsClient } from "./event-requests.js";
import { AvailabilityClient, HoldsClient } from "./availability.js";
import { BriefingClient } from "./briefing.js";
import { DepositsClient } from "./deposits.js";
import { HealthClient } from "./health.js";
import { FeedbackClient } from "./feedback.js";
import { ChatConversationsClient } from "./chat-conversations.js";
import { PreServiceNudgesClient } from "./pre-service-nudges.js";
import { ChatHandoffsClient } from "./chat-handoffs.js";
import { AgentMemoryClient } from "./agent-memory.js";
import { VenueKnowledgeClient } from "./venue-knowledge.js";
import { AgentAutonomyClient } from "./agent-autonomy.js";
import { RecoveryCasesClient } from "./recovery-cases.js";
/**
 * Create a configured API client for the MBE platform
 */
export function createApiClient(config: {
  baseUrl?: string;
  getAccessToken?: () => string | null | Promise<string | null>;
  refreshAccessToken?: () => Promise<string | null>;
  timeout?: number;
  maxRetries?: number;
  onError?: (error: ApiClientError | ApiValidationError) => void;
  defaultHeaders?: Record<string, string>;
}) {
  const client = new ApiClient({
    baseUrl: config.baseUrl ?? "",
    getAccessToken: config.getAccessToken,
    refreshAccessToken: config.refreshAccessToken,
    timeout: config.timeout,
    maxRetries: config.maxRetries,
    onError: config.onError,
    defaultHeaders: config.defaultHeaders,
  });

  return {
    client,
    activity: new ActivityClient(client),
    users: new UsersClient(client),
    reservations: new ReservationsClient(client),
    venues: new VenuesClient(client),
    venueGroups: new VenueGroupsClient(client),
    venueTeam: new VenueTeamClient(client),
    timeUpgrades: new TimeUpgradesClient(client),
    accessTokens: new AccessTokensClient(client),
    guestAgentTokens: new GuestAgentTokensClient(client),
    tables: new TablesClient(client),
    guests: new GuestsClient(client),
    floorPlans: new FloorPlansClient(client),
    floorPlanSections: new FloorPlanSectionsClient(client),
    tableCombinations: new TableCombinationsClient(client),
    menus: new MenusClient(client),
    publicVenue: new PublicVenueClient(client),
    waitlist: new WaitlistClient(client),
    events: new EventsClient(client),
    eventRequests: new EventRequestsClient(client),
    availability: new AvailabilityClient(client),
    holds: new HoldsClient(client),
    briefing: new BriefingClient(client),
    deposits: new DepositsClient(client),
    health: new HealthClient(client),
    feedback: new FeedbackClient(client),
    chatConversations: new ChatConversationsClient(client),
    preServiceNudges: new PreServiceNudgesClient(client),
    chatHandoffs: new ChatHandoffsClient(client),
    agentMemory: new AgentMemoryClient(client),
    venueKnowledge: new VenueKnowledgeClient(client),
    agentAutonomy: new AgentAutonomyClient(client),
    recoveryCases: new RecoveryCasesClient(client),
  };
}
