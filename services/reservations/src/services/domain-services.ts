import { availabilityService } from "./availability.js";
import { availabilityConfigService } from "./availability-config.js";
import { availabilityChangesService } from "./availability-changes.js";
import { holidayDecisionService } from "./holiday-decision.js";
import { closureImpactService } from "./closure-impact-v2.js";
import type { ClosureNoticeService } from "./closure-notice-service.js";
import type { ClosureCommandService, TonightCommandService } from "./closure-verbs.js";
import { venueService, venueGroupService } from "./venue.js";
import { venueGroupTonightService } from "./venue-group-tonight.js";
import { activityService } from "./activity.js";
import { tableService } from "./table.js";
import { reservationService } from "./reservation.js";
import { guestService } from "./guest.js";
import { floorPlanService } from "./floor-plan.js";
import { floorPlanProposalService } from "./floor-plan-proposal.js";
import { menuService } from "./menu.js";
import { floorPlanSectionService } from "./floor-plan-section.js";
import { tableCombinationService } from "./table-combination.js";
import { holdService } from "./hold.js";
import type { DepositService } from "./deposit.js";
import { waitlistService } from "./waitlist.js";
import type { TimeWaitlistService } from "./time-waitlist.js";
import type { SlotAlertService } from "./slot-alert-backfill.js";
import { briefingService } from "./briefing.js";
import { venueTeamService } from "./venue-team.js";
import { lostDemandService } from "./lost-demand.js";
import { accessTokenService } from "./access-token.js";
import { accessTokenAuditService } from "./access-token-audit.js";
import { guestAgentTokenService } from "./guest-agent-token.js";
import { guestFeedbackService } from "./guest-feedback.js";
import { recoveryCaseService } from "./recovery-case.js";
import { bookingStepsService } from "./booking-steps.js";
import { eventRequestService } from "./event-request.js";
import { eventProposalService } from "./eventProposal.js";

/**
 * The reservations domain-service seam (issue #3357).
 *
 * Every domain module (`reservationService`, `venueService`, `availabilityService`,
 * ...) is a module-level singleton that imports the Prisma client at module scope.
 * Historically that made *module identity* the de-facto test seam: a route test had
 * to `vi.mock` the full ring of sibling service modules just to register the app.
 *
 * This type collects those singletons behind one injectable record so `buildApp`
 * can decorate the resolved services onto Fastify once. Routes then resolve their
 * dependencies from `fastify.services` instead of importing the singleton directly,
 * and tests inject fakes through `buildApp({ services })` — no `vi.mock` ring needed.
 *
 * The default composition ({@link defaultDomainServices}) is exactly the existing
 * production singletons, so runtime wiring is unchanged — except the members
 * `buildApp` constructs over its own adapters ({@link BuiltInApp}).
 *
 * Adoption is complete: `routes/domain-services-adoption.test.ts` fails if any
 * route imports one of these singletons at value level.
 */
export interface DomainServices {
  availabilityService: typeof availabilityService;
  availabilityConfigService: typeof availabilityConfigService;
  availabilityChangesService: typeof availabilityChangesService;
  holidayDecisionService: typeof holidayDecisionService;
  closureImpactService: typeof closureImpactService;
  /** Built in `buildApp` over the after-commit effect ports — never a module singleton. */
  closureCommandService: ClosureCommandService;
  /** Built in `buildApp` over the notifier scheduler — never a module singleton. */
  closureNoticeService: ClosureNoticeService;
  /** Built in `buildApp` over the after-commit effect ports — never a module singleton. */
  tonightCommandService: TonightCommandService;
  venueService: typeof venueService;
  venueGroupService: typeof venueGroupService;
  venueGroupTonightService: typeof venueGroupTonightService;
  activityService: typeof activityService;
  tableService: typeof tableService;
  reservationService: typeof reservationService;
  guestService: typeof guestService;
  floorPlanService: typeof floorPlanService;
  floorPlanProposalService: typeof floorPlanProposalService;
  menuService: typeof menuService;
  floorPlanSectionService: typeof floorPlanSectionService;
  tableCombinationService: typeof tableCombinationService;
  holdService: typeof holdService;
  /** Built in `buildApp` over the one payments adapter — never a module singleton. */
  depositService: DepositService;
  waitlistService: typeof waitlistService;
  /** Built in `buildApp` over the waitlist notifier and scheduler — never a module singleton. */
  timeWaitlistService: TimeWaitlistService;
  /** Built in `buildApp` over the email/SMS adapters — never a module singleton. */
  slotAlertService: SlotAlertService;
  briefingService: typeof briefingService;
  venueTeamService: typeof venueTeamService;
  lostDemandService: typeof lostDemandService;
  accessTokenService: typeof accessTokenService;
  accessTokenAuditService: typeof accessTokenAuditService;
  guestAgentTokenService: typeof guestAgentTokenService;
  guestFeedbackService: typeof guestFeedbackService;
  recoveryCaseService: typeof recoveryCaseService;
  bookingStepsService: typeof bookingStepsService;
  eventRequestService: typeof eventRequestService;
  eventProposalService: typeof eventProposalService;
}

/** The members with no module singleton: `buildApp` builds each over its adapters. */
type BuiltInApp =
  | "depositService"
  | "closureNoticeService"
  | "closureCommandService"
  | "tonightCommandService"
  | "timeWaitlistService"
  | "slotAlertService";

/**
 * Production wiring: the existing Prisma-backed module singletons. `buildApp`
 * spreads any `options.services` overrides on top of this, so callers that pass
 * nothing get identical runtime behaviour.
 */
export const defaultDomainServices: Omit<DomainServices, BuiltInApp> = {
  availabilityService,
  availabilityConfigService,
  availabilityChangesService,
  holidayDecisionService,
  closureImpactService,
  venueService,
  venueGroupService,
  venueGroupTonightService,
  activityService,
  tableService,
  reservationService,
  guestService,
  floorPlanService,
  floorPlanProposalService,
  menuService,
  floorPlanSectionService,
  tableCombinationService,
  holdService,
  waitlistService,
  briefingService,
  venueTeamService,
  lostDemandService,
  accessTokenService,
  accessTokenAuditService,
  guestAgentTokenService,
  guestFeedbackService,
  recoveryCaseService,
  bookingStepsService,
  eventRequestService,
  eventProposalService,
};
