import type { FastifyInstance } from "fastify";
import { createServiceApp, type AppOptions } from "@mbe/service-bootstrap";
import type { NotificationDispatcher } from "./notifications/index.js";
import { registerSchemas } from "./schemas/index.js";
import { tableRoutes } from "./routes/tables.js";
import { reservationRoutes } from "./routes/reservations.js";
import { venueRoutes, venueGroupTonightRoutes } from "./routes/venues.js";
import { activityRoutes } from "./routes/activity.js";
import { venueTeamRoutes } from "./routes/venue-team.js";
import { venueThemeRoutes } from "./routes/venue-theme.js";
import { accessTokenRoutes, currentAccessTokenRoutes } from "./routes/access-tokens.js";
import { availabilityConfigRoutes } from "./routes/availability-config.js";
import { availabilityChangesRoutes } from "./routes/availability-changes.js";
import { holidayDecisionRoutes } from "./routes/holiday-decisions.js";
import { closureRoutes } from "./routes/closures.js";
import { tonightRoutes } from "./routes/tonight.js";
import {
  ACCESS_TOKENS_PREFIX,
  AVAILABILITY_CONFIG_PREFIX,
  CURRENT_ACCESS_TOKEN_PATH,
  GUEST_AGENT_INTERNAL_PREFIX,
  GUEST_AGENT_TOKEN_VERIFY_PATH,
  GUESTS_PREFIX,
  RECOVERY_CASES_PREFIX,
  TABLE_COMBINATIONS_PREFIX,
  TIME_WAITLIST_PREFIX,
  VENUE_GROUP_TONIGHT_PREFIX,
} from "@mbe/types";
import { availabilityRoutes } from "./routes/availability.js";
import { holdRoutes } from "./routes/holds.js";
import { eventRoutes } from "./routes/events.js";
import { floorPlanRoutes } from "./routes/floor-plans.js";
import { menuRoutes } from "./routes/menus.js";
import { floorPlanSectionRoutes } from "./routes/floor-plan-sections.js";
import { tableCombinationRoutes } from "./routes/table-combinations.js";
import { guestRoutes } from "./routes/guests.js";
import { publicVenueRoutes } from "./routes/public-venues.js";
import { publicMenuRoutes } from "./routes/public-menus.js";
import { publicAvailabilityRoutes } from "./routes/public-availability.js";
import { publicSectionsRoutes } from "./routes/public-sections.js";
import { publicHoldRoutes } from "./routes/public-holds.js";
import { publicTableMapRoutes } from "./routes/public-table-map.js";
import { publicFloorPlanPeekRoutes } from "./routes/public-floor-plan-peek.js";
import { publicReservationRoutes } from "./routes/public-reservations.js";
import { publicGuestRecognitionRoutes } from "./routes/public-guest-recognition.js";
import { publicGuestTokenRoutes } from "./routes/public-guest-tokens.js";
import { publicWaitlistRoutes } from "./routes/public-waitlist.js";
import { publicTimeWaitlistRoutes } from "./routes/public-time-waitlist.js";
import { publicSlotAlertRoutes } from "./routes/public-slot-alerts.js";
import { eventRequestRoutes } from "./routes/event-requests.js";
import { recoveryCaseRoutes } from "./routes/recovery-cases.js";
import { publicBookingStepRoutes } from "./routes/public-booking-steps.js";
import { publicEventRequestRoutes } from "./routes/public-event-requests.js";
import { confirmAttendanceRoutes } from "./routes/confirm-attendance.js";
import { manageReservationRoutes } from "./routes/manage-reservation.js";
import { manageRebookRoutes } from "./routes/manage-rebook.js";
import { cancelReservationRoutes } from "./routes/cancel-reservation.js";
import { manageSignalRoutes } from "./routes/manage-signal.js";
import { manageInviteRoutes } from "./routes/manage-invite.js";
import { manageTimeUpgradeRoutes } from "./routes/manage-time-upgrade.js";
import { venueTimeUpgradeRoutes } from "./routes/venue-time-upgrade.js";
import { publicInviteRoutes } from "./routes/public-invites.js";
import { publicProposalRoutes } from "./routes/public-proposals.js";
import { modifyReservationRoutes } from "./routes/modify-reservation.js";
import { depositRoutes } from "./routes/deposits.js";
import { publicDepositRoutes } from "./routes/public-deposits.js";
import { stripeWebhookRoutes, setStripeWebhookLogger } from "./routes/stripe-webhook.js";
import { waitlistRoutes } from "./routes/waitlist.js";
import { timeWaitlistRoutes } from "./routes/time-waitlist.js";
import { publicUnsubscribeRoutes } from "./routes/public-unsubscribe.js";
import { publicFeedbackRoutes } from "./routes/public-feedback.js";
import { briefingRoutes } from "./routes/briefing.js";
import { bookingMetricsRoutes } from "./routes/booking-metrics.js";
import { reservationEventRoutes } from "./routes/reservation-events.js";
import { reservationDepositStatusRoutes } from "./routes/reservation-deposit-status.js";
import { createNotificationPort } from "./notifications.js";
import {
  createDefaultWaitlistNotifier,
  type WaitlistNotifier,
} from "./services/waitlist-notifier.js";
import { suppressDemoWaitlistNotifier } from "./services/demo-waitlist-notifier.js";
import { createClaimedHoldWatch } from "./services/claimed-hold-watch.js";
import { createDefaultTimeWaitlistService } from "./services/time-waitlist.js";
import {
  createDefaultSlotAlertService,
  slotAlertExpiryJobId,
} from "./services/slot-alert-backfill.js";
import { getCurrentVenueId, runWithVenueContext } from "./services/venue-context-store.js";
import { JOB_TYPES } from "./jobs/job-types.js";
import { JobQueueUnavailableError } from "./services/notifier-runtime.js";
import {
  createDefaultPostVisitNotifier,
  resolvePostVisitDelayMs,
} from "./services/post-visit-notifier.js";
import { createNotifierRuntime } from "./services/notifier-runtime.js";
import { createLapsedGuestMonitor, getAllVenueIds } from "./services/lapsed-guest-cron.js";
import { createCompletedVisitDepositSweeper } from "./services/completed-visit-deposits.js";
import { createClosureOutcomeSweeper } from "./services/closure-outcome-sweeper.js";
import { createPrismaClosureOutcomeSweepStore } from "./services/closure-outcome-sweep-store.js";
import { createClosureNoticeService } from "./services/closure-notice-service.js";
import { loadClosureChanges } from "./services/closure-changes.js";
import {
  createClosureCommandService,
  createTonightCommandService,
} from "./services/closure-verbs.js";
import { createClosureNoticeDeps } from "./services/closure-notice-runtime.js";
import {
  createClosureRefunds,
  runClosureRefundJob,
  type ClosureRefunds,
} from "./services/closure-refund.js";
import { createPrismaClosureRefundStore } from "./services/closure-refund-store.js";
import { defaultDomainServices, type DomainServices } from "./services/domain-services.js";
import { generateManageToken } from "./services/manage-token.js";
import type { PrismaClient } from "./generated/prisma/index.js";
import { runSeedDemoVenue } from "./scripts/seed-demo-venue.js";
import { db, prisma } from "./services/database.js";
import { logServerVersion } from "./services/log-server-version.js";
import { venueScopeOf } from "./routes/venue-scope.js";
import {
  createHasAnyVenueMembership,
  createHasManagingVenueMembership,
  createVenueMembershipLookup,
  createVenueRoleLookup,
} from "./services/venue-membership.js";
import type {
  HasAnyVenueMembership,
  VenueMembershipLookup,
  VenueRoleLookup,
} from "@mbe/auth/fastify";
import { getStripeConfig } from "./config/stripe.js";
import { getManageTokenConfig } from "./config/manage-token.js";
import { ReservationEventEmitter } from "./services/events.js";
import { setRlsTripwireLogger } from "./services/rls-context-mode.js";
import { setDepositServiceLogger } from "./services/deposit.js";
import { expireEventHold } from "./services/event-hold-expiry.js";
import { setEventAcceptLogger } from "./services/eventAccept.js";
import {
  createDepartedPartyCompletion,
  type DepartedPartyCompletion,
} from "./services/departed-party-completion.js";
import { setBigTableJobs } from "./services/big-table-jobs.js";
import { createBigTableEmailJobs } from "./services/big-table-email-job.js";
import { setServiceLogger } from "./services/service-log.js";
import {
  createPrismaShadowRollupPersister,
  flushShadowTallies,
  setShadowRollupPersister,
} from "./services/shadow-summary.js";
import { createReservationTransitions, type ReservationTransitions } from "./transitions/index.js";
import { createDispatcherMessaging } from "./transitions/adapters/dispatcher-messaging.js";
import { createEmitterEvents } from "./transitions/adapters/emitter-events.js";
import type { JobsPort, PaymentsPort } from "./transitions/ports.js";
import { StripeService } from "./services/stripe.js";
import { DepositService } from "./services/deposit.js";
import { createHoldDepositVoider } from "./services/hold-deposit.js";
import { setHoldExpiryHandler, setHoldReleasedHandler } from "./services/hold-expiry.js";
import {
  evaluateTimeUpgradeOpening,
  setTimeUpgradeChannelAvailability,
  setTimeUpgradeVacatedHandler,
} from "./services/time-upgrade-matcher.js";
import {
  createPrismaTimeUpgradeNoticeDeps,
  deliverTimeUpgradeNotice,
  timeUpgradeNoticeJobId,
} from "./services/time-upgrade-notifications.js";
import { registerPatWriteAudit } from "./middleware/pat-audit.js";
import { registerActedVia } from "./middleware/acted-via.js";
import { createPatAwareVerifier, registerPatReadOnlyGuard } from "./middleware/pat-auth.js";
import { createDemoAwareVerifier, registerDemoSessionGuard } from "./middleware/demo-auth.js";
import { getDemoSessionConfig } from "./config/demo-session.js";
import { publicDemoRoutes } from "./routes/public-demo.js";
import { sweepExpiredDemoSessions } from "./services/demo-session.js";
import { demoAwareOutboundPolicy } from "./transitions/venue-policy.js";
import { isDemoUserSub } from "./services/demo-session-token.js";
import { isDemoVenueId } from "./services/demo-venue.js";
import { resolveManageBaseUrl } from "./config/manage-base-url.js";
import { createHostBrandResolver } from "./config/host-brand.js";
import { withGuestAgentTokenRedaction } from "./lib/redact-guest-token.js";

export interface ReservationsAppOptions extends AppOptions {
  notificationPort?: NotificationDispatcher;
  /**
   * Reminder-job scheduler the reservation transitions use. Defaults to the
   * notifier runtime's lazily connected scheduler; tests inject a recorder.
   */
  jobs?: JobsPort;
  /**
   * Stripe operations. Defaults to one `StripeService` built here from
   * `STRIPE_SECRET_KEY`; tests inject `createInMemoryPayments`.
   */
  payments?: PaymentsPort;
  /** Closure refund enqueue/retry. Defaults to the Prisma store over the job scheduler. */
  closureRefunds?: ClosureRefunds;
  reservationEvents?: ReservationEventEmitter;
  waitlistNotifier?: WaitlistNotifier;
  venueMembershipLookup?: VenueMembershipLookup;
  venueRoleLookup?: VenueRoleLookup;
  hasAnyVenueMembership?: HasAnyVenueMembership;
  hasManagingVenueMembership?: HasAnyVenueMembership;
  /**
   * Domain-service overrides (issue #3357). Defaults to the production Prisma-backed
   * singletons ({@link defaultDomainServices}); tests inject fakes here instead of
   * `vi.mock`-ing the sibling service modules. Routes resolve their services from the
   * `fastify.services` decoration, so an override here is the single seam.
   */
  services?: Partial<DomainServices>;
  /**
   * Seeds the public demo venue on production start (#9877). Defaults to
   * {@link runSeedDemoVenue}; tests inject a stub. Never runs outside production.
   */
  seedDemoVenue?: (prisma: PrismaClient) => Promise<unknown>;
}

/** A view of `map` with no mutators, so callers cannot rewrite the registry. */
function readOnlyView<K, V>(map: Map<K, V>): ReadonlyMap<K, V> {
  const view: ReadonlyMap<K, V> = {
    get size() {
      return map.size;
    },
    get: (key) => map.get(key),
    has: (key) => map.has(key),
    keys: () => map.keys(),
    values: () => map.values(),
    entries: () => map.entries(),
    forEach: (callback, thisArg) =>
      map.forEach((value, key) => callback.call(thisArg, value, key, view)),
    [Symbol.iterator]: () => map[Symbol.iterator](),
  };
  return view;
}

/**
 * Creates the Fastify application instance.
 */
export async function buildApp(options: ReservationsAppOptions = {}): Promise<FastifyInstance> {
  // Validate Stripe secrets at startup — warns (does not throw) if missing so an
  // unconfigured optional deposits feature never takes down the whole service.
  // The webhook route fails closed (503) without a real signing secret.
  getStripeConfig({
    nodeEnv: process.env.NODE_ENV,
    secretKey: process.env.STRIPE_SECRET_KEY,
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
  });

  // Validate manage-token HMAC secret at startup — throws in production if missing.
  // In test/dev, warns but continues to allow local development without real tokens.
  getManageTokenConfig({
    nodeEnv: process.env.NODE_ENV,
    secret: process.env.MANAGE_TOKEN_SECRET,
  });
  getDemoSessionConfig({
    nodeEnv: process.env.NODE_ENV,
    secret: process.env.DEMO_SESSION_SECRET,
  });

  const fastify = await createServiceApp(
    {
      swagger: {
        title: "MBE Reservations API",
        description: "API for managing table reservations and availability",
        serverUrl: "http://localhost:3004",
      },
      registerSchemas,
      // Personal access tokens (#9664) authenticate through the same plugin as
      // Auth0 JWTs. The service resolves lazily from `fastify.services`:
      // it is decorated after the app shell, before any request arrives.
      wrapAuthVerifier: (fallback) =>
        createDemoAwareVerifier(
          createPatAwareVerifier(
            (token) => fastify.services.accessTokenService.authenticate(token),
            fallback
          )
        ),
      // Guest manage tokens are HMAC bearers, not Auth0 JWTs. The global auth
      // hook rejects any Bearer it cannot verify (401 "Invalid token") before
      // the route runs, which is what broke "Invite your party": the booking
      // client sends the manage token as Authorization. Public routes
      // authenticate themselves (manage token, x-member-token, or nothing).
      // The trailing slash keeps a path like /publicity on the JWT hook.
      // Internal guest-agent token verifier and write routes authenticate with
      // x-internal-service-token and validate mbe_gat_ bearers themselves.
      authExcludePaths: [
        "/public/",
        GUEST_AGENT_TOKEN_VERIFY_PATH,
        `${GUEST_AGENT_INTERNAL_PREFIX}/`,
      ],
      // Manage tokens in `/public/manage/:token/agent-tokens` are base64url HMAC
      // payloads that exceed Fastify's 100-char default param limit (414).
      maxParamLength: 512,
      database: {
        db,
        healthRoutes: [
          { path: "/health", operationId: "getHealth" },
          { path: "/api/health", operationId: "getHealthApi" },
          { path: "/api/v1/reservations/health", operationId: "getHealthApiReservations" },
        ],
      },
    },
    { ...options, logger: withGuestAgentTokenRedaction(options.logger) }
  );

  registerPatReadOnlyGuard(fastify);
  registerDemoSessionGuard(fastify);
  registerPatWriteAudit(fastify);
  registerActedVia(fastify);

  // Venue-scope registry (docs/fixes/venue-scoped-routes/architecture.md):
  // records every route's `venueScoped` descriptor, or null, keyed
  // "METHOD /url" (trailing slash stripped, as the RLS sweep keys routes).
  // Installed before the first route plugin registers, so child plugins
  // inherit the hook; routes/venue-scope-coverage.test.ts reads it with no
  // database.
  const venueScopes = new Map<string, string | null>();
  fastify.addHook("onRoute", (route) => {
    const url =
      route.url.length > 1 && route.url.endsWith("/") ? route.url.slice(0, -1) : route.url;
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    for (const method of methods) {
      venueScopes.set(`${method} ${url}`, venueScopeOf(route.handler));
    }
  });
  fastify.decorate("venueScopes", readOnlyView(venueScopes));

  // ADR-026 §3.3 / #5369 PR 1: wire the app's real logger into the
  // unscoped-RLS-query tripwire, so its default `"warn"` mode produces real
  // shadow telemetry in production rather than logging into the module's
  // no-op default (see `services/rls-context-mode.ts`).
  setRlsTripwireLogger(fastify.log);

  // #5722 M1/M3: wire the app's real logger into DepositService's
  // reconciliation logging (ambiguous capture statuses, lost CAS races on
  // rollback/write-off), and into the Stripe webhook's charge.refunded
  // handler, rather than the modules' no-op defaults.
  setDepositServiceLogger(fastify.log);
  setStripeWebhookLogger(fastify.log);
  setEventAcceptLogger(fastify.log);
  setServiceLogger(fastify.log);

  // Durable Postgres shadow-summary rollups (#12769, #10476, #12838).
  // Guarded for partial database mocks in unit tests; flushed on graceful close
  // before `db.shutdown()` tears down the pool.
  if (typeof prisma.$executeRaw === "function") {
    setShadowRollupPersister(createPrismaShadowRollupPersister(prisma));
  }
  fastify.addHook("onClose", async () => {
    await flushShadowTallies();
  });

  // Wire notification port (injected or default Resend-backed)
  const notificationPort = options.notificationPort ?? createNotificationPort();
  fastify.decorate("notificationPort", notificationPort);

  // Single owner of the notifier infrastructure (issue #3088): reads env
  // (Twilio, REDIS_URL) once and hands the notifiers + worker a typed,
  // lazily-connected scheduler. Construction opens no Redis connection, so
  // buildApp() stays side-effect-free.
  const notifierRuntime = createNotifierRuntime();
  setBigTableJobs(options.jobs ?? notifierRuntime.scheduler, fastify.log, {
    // Without Redis the queue is a Postgres table, so jobs can commit with the answer.
    outbox: !options.jobs && !notifierRuntime.redisUrl,
  });

  // Wire waitlist notifier — injectable for testing, default env-backed for production
  const waitlistNotifier = suppressDemoWaitlistNotifier(
    options.waitlistNotifier ??
      createDefaultWaitlistNotifier(notifierRuntime, {
        emailAdapter: notificationPort,
        getVenueName: async (venueId) => {
          const venue = await fastify.services.venueService.getById(venueId);
          return venue?.name ?? null;
        },
        onQueueChanged: (venueId) => fastify.reservationEvents.emitWaitlistChanged(venueId),
      })
  );
  fastify.decorate("waitlistNotifier", waitlistNotifier);

  // Wire the live reservation events emitter — the single instance SSE clients
  // subscribe to (routes/events.ts); injectable for testing
  const reservationEvents = options.reservationEvents ?? new ReservationEventEmitter();
  fastify.decorate("reservationEvents", reservationEvents);

  // Wire venue-membership lookup (ADR-020) — injectable for testing, default
  // Prisma-backed for production. requireVenueAccess consults it per request so
  // a revoked membership denies access immediately. Decorated before route
  // registration so child route plugins inherit it.
  const innerMembershipLookup =
    options.venueMembershipLookup ?? createVenueMembershipLookup(prisma);
  const venueMembershipLookup: typeof innerMembershipLookup = async (userSub, venueId) => {
    const member = await innerMembershipLookup(userSub, venueId);
    if (!member) return false;
    if (!isDemoUserSub(userSub)) return true;
    const session = await prisma.demoSession.findUnique({ where: { userSub } });
    return Boolean(session && session.venueId === venueId && session.expiresAt > new Date());
  };
  fastify.decorate("venueMembershipLookup", venueMembershipLookup);

  // Wire the venue-role lookup (requireVenueRole) the same way: per request,
  // so a demotion from manager takes effect on the next call.
  const venueRoleLookup = options.venueRoleLookup ?? createVenueRoleLookup(prisma);
  fastify.decorate("venueRoleLookup", venueRoleLookup);

  // Wire the "holds any venue membership" lookup (ADR-020, third case) —
  // injectable for testing, Prisma-backed for production.
  // requireVenueCreateAccess consults it to recognise the first-venue
  // bootstrap. Decorated before route registration so child route plugins
  // inherit it.
  const hasAnyVenueMembership =
    options.hasAnyVenueMembership ?? createHasAnyVenueMembership(prisma);
  fastify.decorate("hasAnyVenueMembership", hasAnyVenueMembership);
  fastify.decorate(
    "hasManagingVenueMembership",
    options.hasManagingVenueMembership ?? createHasManagingVenueMembership(prisma)
  );

  // Wire the domain-service seam (issue #3357) — resolve the injectable services
  // once (production singletons by default, test fakes via options.services) and
  // decorate them so route plugins resolve dependencies from `fastify.services`
  // instead of importing the sibling singleton at module scope. Adoption is
  // complete and `routes/domain-services-adoption.test.ts` enforces it. Decorated
  // before route registration so child route plugins inherit it.
  //
  // Payments are constructed exactly once, here: one StripeService (same env
  // name and placeholder fallback as before; getStripeConfig above still
  // validates it) unless a test injects `options.payments`, and one
  // DepositService over it.
  const payments: PaymentsPort =
    options.payments ?? new StripeService(process.env.STRIPE_SECRET_KEY ?? "sk_test_placeholder");
  fastify.decorate("payments", payments);
  const claimedHolds = createClaimedHoldWatch({
    schedule: (...job) => (options.jobs ?? notifierRuntime.scheduler).schedule(...job),
    getHold: (id) => baseServices.holdService.getById(id),
    log: fastify.log,
  });
  const timeWaitlistService =
    options.services?.timeWaitlistService ??
    createDefaultTimeWaitlistService({
      notifyOffer: async (offer) => {
        if (!waitlistNotifier.notifyTimeWaitlistOffer) return;
        await waitlistNotifier.notifyTimeWaitlistOffer({
          id: offer.id,
          venueId: offer.venueId,
          venueName: offer.venueName,
          venueSlug: offer.venueSlug,
          guestPhone: offer.guestPhone,
          ...(offer.locale ? { locale: offer.locale } : {}),
          guestName: offer.guestName,
          serviceDate: offer.serviceDate,
          requestedTime: offer.requestedTime,
          partySize: offer.partySize,
          claimToken: offer.claimToken,
          claimBaseUrl: resolveManageBaseUrl(process.env),
        });
      },
      watchHold: claimedHolds.start,
      scheduleExpiry: async ({ timeWaitlistEntryId, venueId, delayMs, jobId }) => {
        const scheduler = options.jobs ?? notifierRuntime.scheduler;
        try {
          await scheduler.schedule(
            JOB_TYPES.TIME_WAITLIST_EXPIRY,
            { timeWaitlistEntryId, venueId },
            delayMs,
            jobId
          );
        } catch (err) {
          if (err instanceof JobQueueUnavailableError) {
            fastify.log.warn(
              { err, timeWaitlistEntryId, venueId },
              "time-waitlist expiry job not scheduled: job queue unavailable"
            );
            return;
          }
          throw err;
        }
      },
    });

  const slotAlertService =
    options.services?.slotAlertService ??
    createDefaultSlotAlertService({
      dispatcher: notificationPort,
      smsAdapter: notifierRuntime.smsAdapter,
      claimBaseUrl: resolveManageBaseUrl(process.env),
      watchHold: claimedHolds.start,
      scheduleExpiry: async ({ alertId, venueId, claimToken, delayMs, rescheduledAt }) => {
        const scheduler = options.jobs ?? notifierRuntime.scheduler;
        try {
          await scheduler.schedule(
            JOB_TYPES.SLOT_ALERT_EXPIRY,
            { alertId, venueId },
            delayMs,
            slotAlertExpiryJobId(alertId, claimToken, rescheduledAt)
          );
        } catch (err) {
          if (err instanceof JobQueueUnavailableError) {
            fastify.log.warn(
              { err, alertId, venueId },
              "slot-alert expiry job not scheduled: job queue unavailable"
            );
            return;
          }
          throw err;
        }
      },
    });

  // The closure and Tonight verbs join below, once their effects exist.
  const baseServices = {
    ...defaultDomainServices,
    ...options.services,
    timeWaitlistService,
    slotAlertService,
    depositService: options.services?.depositService ?? new DepositService(payments),
    closureNoticeService:
      options.services?.closureNoticeService ??
      createClosureNoticeService({ scheduler: options.jobs ?? notifierRuntime.scheduler }),
  };

  // Wire the reservation transitions (maintenance:reservation-transition-effects):
  // the one module that decides what a transition sets off. Every effect
  // adapter is constructed exactly once, here — messaging over the single
  // NotificationDispatcher, jobs over the notifier runtime's scheduler (or an
  // injected one), events over the single live emitter — and the venue effect
  // policy source is chosen in this one place. Decorated before route
  // registration so child route plugins inherit it.
  const hostBrandResolver = createHostBrandResolver(process.env);
  setTimeUpgradeChannelAvailability({
    emailEnabled: notificationPort.emailEnabled,
    smsEnabled: notificationPort.smsEnabled,
  });

  const timeUpgradeNoticeDeps = createPrismaTimeUpgradeNoticeDeps({
    sendEmail: (input) =>
      isDemoVenueId(getCurrentVenueId() ?? "")
        ? Promise.resolve({ providerMessageId: null })
        : notificationPort.sendTimeUpgradeEmail(input),
    sendSms: (input) =>
      isDemoVenueId(getCurrentVenueId() ?? "")
        ? Promise.resolve({ providerMessageId: null })
        : notificationPort.sendTimeUpgradeSms(input),
    emailEnabled: notificationPort.emailEnabled,
    smsEnabled: notificationPort.smsEnabled,
    generateManageToken,
    manageBaseUrl: (originHost) => hostBrandResolver(originHost).manageBaseUrl,
    jobs: options.jobs ?? notifierRuntime.scheduler,
    logger: fastify.log,
  });

  const emitTimeUpgradeMoved = async (
    venueId: string,
    result: Awaited<ReturnType<typeof evaluateTimeUpgradeOpening>>
  ) => {
    if (!result.moved || !result.matchedReservationId) return result;
    const updated = await runWithVenueContext(venueId, () =>
      baseServices.reservationService.getById(result.matchedReservationId!)
    );
    if (updated) {
      fastify.reservationEvents.emitChange({
        type: "reservation:updated",
        venueId,
        timestamp: new Date().toISOString(),
        data: updated,
      });
    }
    if (result.matchedNotificationId) {
      const notificationId = result.matchedNotificationId;
      const scheduler = options.jobs ?? notifierRuntime.scheduler;
      try {
        await scheduler.schedule(
          JOB_TYPES.TIME_UPGRADE_NOTICE,
          { notificationId, venueId },
          0,
          timeUpgradeNoticeJobId(notificationId)
        );
      } catch (err) {
        if (err instanceof JobQueueUnavailableError) {
          fastify.log.warn(
            { err, venueId, notificationId },
            "time-upgrade notice queue unavailable; delivering inline"
          );
          try {
            await deliverTimeUpgradeNotice({ notificationId, venueId }, timeUpgradeNoticeDeps, {
              isFinalAttempt: true,
            });
          } catch (inlineErr) {
            fastify.log.warn(
              { err: inlineErr, venueId, notificationId },
              "inline time-upgrade notice delivery failed"
            );
          }
        } else {
          fastify.log.warn(
            { err, venueId, notificationId },
            "failed to enqueue time-upgrade notice job"
          );
        }
      }
    }
    return result;
  };

  const postVisitNotifier = createDefaultPostVisitNotifier(notificationPort);

  const transitions = createReservationTransitions({
    ports: {
      messaging: createDispatcherMessaging({
        dispatcher: notificationPort,
        postVisitNotifier,
        getVenue: (venueId) => baseServices.venueService.getById(venueId),
        logger: fastify.log,
      }),
      jobs: options.jobs ?? notifierRuntime.scheduler,
      events: createEmitterEvents(reservationEvents),
    },
    policy: demoAwareOutboundPolicy(async (venueId) => isDemoVenueId(venueId)),
    reservationService: baseServices.reservationService,
    deposits: baseServices.depositService,
    logger: fastify.log,
    getPostVisitDelayMs: async (venueId) => {
      const venue = await baseServices.venueService.getById(venueId);
      return resolvePostVisitDelayMs(venue?.settings);
    },
    onSlotFreed: ({ venueId, serviceDate, startTime, endTime }) =>
      runWithVenueContext(venueId, async () => {
        await baseServices.timeWaitlistService.onBookingFreed(venueId, {
          startTime: new Date(startTime),
          endTime: new Date(endTime),
          serviceDate,
        });
      }),
    onCancelledBackfill: (reservation) =>
      reservation.venueId
        ? runWithVenueContext(reservation.venueId, () =>
            baseServices.slotAlertService.backfillCancelledReservation(reservation)
          )
        : Promise.resolve(),
    onHoldConfirmed: ({ venueId, holdId }) =>
      runWithVenueContext(venueId, () =>
        baseServices.slotAlertService.markClaimedByHoldId(venueId, holdId)
      ),
    onOpeningFreed: async (event) => {
      const result = await runWithVenueContext(event.venueId, () =>
        evaluateTimeUpgradeOpening(event)
      );
      await emitTimeUpgradeMoved(event.venueId, result);
    },
  });
  fastify.decorate("transitions", transitions);
  const departedParties = createDepartedPartyCompletion({
    schedule: (...job) => (options.jobs ?? notifierRuntime.scheduler).schedule(...job),
    transitions,
    reservations: baseServices.reservationService,
    logger: fastify.log,
  });
  fastify.decorate("departedParties", departedParties);

  // A hold that runs out releases the deposit its guest authorised (ADR-040, #10479): the intent is
  // cancelled and nothing is captured. The hold module stays free of the payments port, so the
  // handler is wired here, where both exist.
  setHoldExpiryHandler(
    createHoldDepositVoider({
      deposits: baseServices.depositService,
      payments,
      logger: fastify.log,
    }).onHoldsExpiring
  );

  // When a time-upgrade move commits and vacates its original slot, offer it to
  // canonical SlotAlert first, then legacy TimeWaitlist only if unmatched (#13626).
  setTimeUpgradeVacatedHandler(async (vacated) => {
    await runWithVenueContext(vacated.venueId, async () => {
      const backfill = await baseServices.slotAlertService.backfillCancelledReservation(vacated);
      if (backfill.matched) return;
      await baseServices.timeWaitlistService.onInstantFreed(
        vacated.venueId,
        new Date(vacated.startTime),
        vacated.date
      );
    });
  });

  // Released or expired holds evaluate canonical SlotAlert first (for hold_expiry;
  // hold_release routes run SlotAlert -> TimeWaitlist -> notifyHoldsReleased in order),
  // then legacy TimeWaitlist, then time-upgrade openings (#13121, #13626).
  setHoldReleasedHandler(async (holds) => {
    for (const hold of holds) {
      try {
        if (hold.source === "hold_expiry") {
          const matched = await runWithVenueContext(hold.venueId, async () => {
            const backfill = await baseServices.slotAlertService.backfillCancelledReservation({
              venueId: hold.venueId,
              date: hold.serviceDate,
              startTime: hold.startTime.toISOString(),
              tableId: hold.tableId,
              partySize: 1,
            });
            if (backfill.matched) return true;
            await baseServices.timeWaitlistService.onInstantFreed(
              hold.venueId,
              hold.startTime,
              hold.serviceDate
            );
            return false;
          });
          if (matched) continue;
        }
        const result = await runWithVenueContext(hold.venueId, () =>
          evaluateTimeUpgradeOpening({
            eventKey: `${hold.source}:${hold.id}`,
            venueId: hold.venueId,
            source: hold.source,
            serviceDate: hold.serviceDate,
            slotStartTime: hold.startTime,
            slotEndTime: hold.endTime,
            tableId: hold.tableId,
            sourceHoldId: hold.id,
            occurredAt: hold.occurredAt,
          })
        );
        await emitTimeUpgradeMoved(hold.venueId, result);
      } catch (err) {
        fastify.log.warn(
          { err, holdId: hold.id, venueId: hold.venueId, source: hold.source },
          "Opening evaluation after hold release/expiry failed"
        );
      }
    }
  });

  // CLOSURE_REFUND (#7524): the closure verbs enqueue after commit; the worker
  // below settles each deposit through DepositService.
  const closureRefundStore = createPrismaClosureRefundStore();
  const closureRefunds =
    options.closureRefunds ??
    createClosureRefunds({
      store: closureRefundStore,
      jobs: options.jobs ?? notifierRuntime.scheduler,
      log: fastify.log,
    });
  fastify.decorate("closureRefunds", closureRefunds);

  // The closure and Tonight verbs commit and then settle through these (#11329).
  const closureEffects = {
    loadChanges: loadClosureChanges,
    transitions,
    refunds: closureRefunds,
    notices: baseServices.closureNoticeService,
  };
  const services: DomainServices = {
    ...baseServices,
    closureCommandService:
      options.services?.closureCommandService ?? createClosureCommandService(closureEffects),
    tonightCommandService:
      options.services?.tonightCommandService ?? createTonightCommandService(closureEffects),
  };
  fastify.decorate("services", services);

  // Register routes
  await fastify.register(tableRoutes, { prefix: "/api/v1/tables" });
  await fastify.register(reservationRoutes, { prefix: "/api/v1/reservations" });
  await fastify.register(reservationEventRoutes, { prefix: "/api/v1/reservations" });
  await fastify.register(reservationDepositStatusRoutes, { prefix: "/api/v1/reservations" });
  // Split from the version so the route-string ratchet counts one place, not each prefix.
  const API_ROOT = "/api";
  const venuesPrefix = "/api/v1/venues";
  await fastify.register(venueRoutes, { prefix: venuesPrefix });
  await fastify.register(venueGroupTonightRoutes, { prefix: VENUE_GROUP_TONIGHT_PREFIX });
  await fastify.register(activityRoutes);
  await fastify.register(venueTeamRoutes, { prefix: venuesPrefix });
  await fastify.register(venueThemeRoutes, { prefix: venuesPrefix });
  await fastify.register(venueTimeUpgradeRoutes, { prefix: venuesPrefix });
  await fastify.register(accessTokenRoutes, { prefix: ACCESS_TOKENS_PREFIX });
  await fastify.register(currentAccessTokenRoutes, { prefix: CURRENT_ACCESS_TOKEN_PATH });
  await fastify.register(availabilityConfigRoutes, { prefix: AVAILABILITY_CONFIG_PREFIX });
  await fastify.register(availabilityChangesRoutes, { prefix: AVAILABILITY_CONFIG_PREFIX });
  await fastify.register(holidayDecisionRoutes, { prefix: AVAILABILITY_CONFIG_PREFIX });
  await fastify.register(closureRoutes, { prefix: AVAILABILITY_CONFIG_PREFIX });
  await fastify.register(tonightRoutes, { prefix: AVAILABILITY_CONFIG_PREFIX });
  await fastify.register(availabilityRoutes, {
    prefix: "/api/v1/availability",
  });
  await fastify.register(holdRoutes, { prefix: "/api/v1/holds" });
  await fastify.register(eventRoutes, { prefix: "/api/v1/events" });
  await fastify.register(floorPlanRoutes, { prefix: "/api/v1/floor-plans" });
  await fastify.register(floorPlanSectionRoutes, { prefix: "/api/v1/floor-plan-sections" });
  await fastify.register(tableCombinationRoutes, { prefix: TABLE_COMBINATIONS_PREFIX });
  await fastify.register(menuRoutes, { prefix: "/api/v1/menus" });
  await fastify.register(guestRoutes, { prefix: GUESTS_PREFIX });
  await fastify.register(waitlistRoutes, { prefix: "/api/v1/waitlist" });
  await fastify.register(timeWaitlistRoutes, { prefix: TIME_WAITLIST_PREFIX });
  await fastify.register(eventRequestRoutes, { prefix: `${API_ROOT}/v1/event-requests` });
  await fastify.register(recoveryCaseRoutes, { prefix: RECOVERY_CASES_PREFIX });
  await fastify.register(briefingRoutes, { prefix: "/api/v1/briefing" });
  await fastify.register(bookingMetricsRoutes, { prefix: "/api/v1/reservations/metrics" });

  // Public routes (no auth required)
  await fastify.register(publicDemoRoutes, { prefix: "/public/v1/demo" });
  await fastify.register(publicVenueRoutes, { prefix: "/public/v1/venues" });
  await fastify.register(publicMenuRoutes, { prefix: "/public/v1/venues" });
  await fastify.register(publicAvailabilityRoutes, {
    prefix: "/public/v1/venues",
  });
  await fastify.register(publicSectionsRoutes, { prefix: "/public/v1/venues" });
  await fastify.register(publicHoldRoutes, { prefix: "/public/v1/venues" });
  await fastify.register(publicTableMapRoutes, { prefix: "/public/v1/venues" });
  await fastify.register(publicFloorPlanPeekRoutes, { prefix: "/public/v1/venues" });
  await fastify.register(publicReservationRoutes, {
    prefix: "/public/v1/venues",
  });
  await fastify.register(publicGuestRecognitionRoutes, {
    prefix: "/public/v1/venues",
  });
  await fastify.register(publicWaitlistRoutes, { prefix: "/public/v1/venues" });
  await fastify.register(publicTimeWaitlistRoutes, { prefix: "/public/v1/venues" });
  await fastify.register(publicSlotAlertRoutes, { prefix: "/public/v1/venues" });
  await fastify.register(publicEventRequestRoutes, { prefix: "/public/v1/venues" });
  await fastify.register(confirmAttendanceRoutes);
  await fastify.register(manageReservationRoutes);
  await fastify.register(manageRebookRoutes);
  await fastify.register(cancelReservationRoutes);
  await fastify.register(manageSignalRoutes);
  await fastify.register(manageInviteRoutes);
  await fastify.register(manageTimeUpgradeRoutes);
  await fastify.register(publicBookingStepRoutes);
  await fastify.register(publicGuestTokenRoutes);
  await fastify.register(publicInviteRoutes);
  await fastify.register(publicProposalRoutes);
  await fastify.register(modifyReservationRoutes);
  await fastify.register(publicUnsubscribeRoutes);
  await fastify.register(publicFeedbackRoutes);

  // Deposit routes
  await fastify.register(depositRoutes, { prefix: "/api/v1/deposits" });
  await fastify.register(publicDepositRoutes, { prefix: "/public/v1/venues" });
  await fastify.register(stripeWebhookRoutes);

  // Wire lapsed-guest monitor with lifecycle hooks
  const lapsedGuestMonitor = createLapsedGuestMonitor({
    prisma,
    emitLapsingGuests: (venueId, guests) => reservationEvents.emitLapsingGuests(venueId, guests),
    notificationPort,
  });

  if (process.env.NODE_ENV !== "test") {
    fastify.addHook("onReady", async () => lapsedGuestMonitor.start(fastify.log));
    fastify.addHook("onClose", async () => lapsedGuestMonitor.stop());

    // Wire the in-process job worker (issue #3078 / ADR-019 / #13681):
    // dequeues lifecycle jobs enqueued via notifierRuntime.scheduler and
    // delivers them through the notification dispatcher + domain handlers.
    // Handlers are built eagerly (pure closures); worker construction — which
    // opens either the BullMQ Redis consumer or starts the Postgres poller —
    // is deferred to onReady so buildApp() stays side-effect-free.
    const { createReservationJobHandlers, createReservationJobWorker } =
      await import("./services/job-worker.js");
    const bigTableEmails = createBigTableEmailJobs(notificationPort);
    const jobHandlers = createReservationJobHandlers({
      handleBigTableEmail: bigTableEmails.handle,
      sendEventReminder: bigTableEmails.sendEventReminder,
      deferEventThankYou: bigTableEmails.deferEventThankYou,
      getReservation: (id) => services.reservationService.getById(id),
      getVenue: (id) => services.venueService.getById(id),
      dispatcher: notificationPort,
      postVisitNotifier,
      generateManageToken,
      closureNotice: createClosureNoticeDeps({
        dispatcher: notificationPort,
        generateManageToken,
        manageBaseUrl: resolveManageBaseUrl(process.env),
        // Closure-notice manage links follow the booking's origin host (#7892).
        hostBrand: createHostBrandResolver(process.env),
        logger: fastify.log,
      }),
      handleWaitlistExpiry: (input) => waitlistNotifier.handleExpiry(input),
      handleTimeWaitlistExpiry: async (input) => {
        await services.timeWaitlistService.handleOfferExpiry(
          input.venueId,
          input.timeWaitlistEntryId
        );
      },
      handleSlotAlertExpiry: async (input) => {
        await services.slotAlertService.handleAlertExpiry(input.venueId, input.alertId);
      },
      handleHoldExpiry: claimedHolds.check,
      handleEventHoldExpiry: (input) =>
        expireEventHold(input, { payments, deposits: services.depositService }),
      completeDepartedParty: departedParties.complete,
      handleTimeUpgradeNotice: async (input, opts) => {
        await deliverTimeUpgradeNotice(input, timeUpgradeNoticeDeps, opts);
      },
      logger: fastify.log,
      runClosureRefund: (payload, opts) =>
        runClosureRefundJob(
          { deposits: services.depositService, payments, store: closureRefundStore },
          payload,
          opts
        ),
    });
    const jobWorker = createReservationJobWorker(
      notifierRuntime.redisUrl
        ? { redisUrl: notifierRuntime.redisUrl, handlers: jobHandlers }
        : { redisUrl: null, prisma, handlers: jobHandlers }
    );
    fastify.addHook("onReady", async () => jobWorker.start(fastify.log));
    fastify.addHook("onClose", async () => jobWorker.stop());

    // Re-enqueues closure refunds/notices lost after commit (#7681).
    const closureOutcomeSweeper = createClosureOutcomeSweeper({
      getVenueIds: () => getAllVenueIds(prisma),
      store: createPrismaClosureOutcomeSweepStore(),
      jobs: notifierRuntime.scheduler,
      notices: services.closureNoticeService,
      log: fastify.log,
    });
    fastify.addHook("onReady", async () => closureOutcomeSweeper.start());
    fastify.addHook("onClose", async () => closureOutcomeSweeper.stop());

    // Releases deposits still held after their visit was completed (#14685).
    const visitDepositSweeper = createCompletedVisitDepositSweeper({
      getVenueIds: () => getAllVenueIds(prisma),
      deposits: services.depositService,
      log: fastify.log,
    });
    fastify.addHook("onReady", async () => visitDepositSweeper.start());
    fastify.addHook("onClose", async () => visitDepositSweeper.stop());
  }

  // Self-heal the public demo venue (#9877). Production only: NODE_ENV=production is
  // baked into the image (node.Dockerfile / services/reservations/Dockerfile) and set
  // by the Pulumi DO spec, while vitest runs with NODE_ENV=test. Fire-and-forget so
  // readiness never waits on or fails because of seeding; failures are logged.
  const demoSweeper = setInterval(
    () => {
      void sweepExpiredDemoSessions(prisma).catch((error: unknown) =>
        fastify.log.error({ err: error }, "demo session sweep failed")
      );
    },
    15 * 60 * 1000
  );
  demoSweeper.unref();
  fastify.addHook("onClose", async () => clearInterval(demoSweeper));

  if (process.env.NODE_ENV === "production") {
    const seedDemoVenue =
      options.seedDemoVenue ??
      ((client: PrismaClient) => runSeedDemoVenue(client, () => undefined));
    fastify.addHook("onReady", async () => {
      void seedDemoVenue(prisma).then(
        (result) => {
          const failure = result as { ok?: boolean; slug?: string; message?: string } | undefined;
          if (failure?.ok === false) {
            fastify.log.error(
              { slug: failure.slug, message: failure.message },
              "demo venue seed failed"
            );
          } else {
            fastify.log.info({ result }, "demo venue seed complete");
          }
        },
        (error: unknown) => fastify.log.error({ err: error }, "demo venue seed failed")
      );
    });
  }

  // Record the Postgres version production runs on (#13993). Fire-and-forget.
  if (process.env.NODE_ENV === "production") {
    fastify.addHook("onReady", async () => void logServerVersion(prisma, fastify.log));
  }

  // AppError serialization is handled centrally by errorHandlerPlugin →
  // classifyError (in @mbe/service-bootstrap), which emits the AppError `code`
  // as an RFC 9457 extension member. No per-service error handler is needed.

  return fastify;
}

declare module "fastify" {
  interface FastifyContextConfig {
    /** Explicit marker for intentionally unauthenticated (e.g. token-gated) routes (ADR-068). */
    public?: boolean;
  }

  interface FastifyInstance {
    notificationPort: NotificationDispatcher;
    waitlistNotifier: WaitlistNotifier;
    reservationEvents: ReservationEventEmitter;
    /** Stripe operations — the one StripeService (or an injected fake). */
    payments: PaymentsPort;
    /** Reservation transitions — one verb per transition, effects planned in one table. */
    transitions: ReservationTransitions;
    /** Completes the booking of a party whose table was cleared, after the undo window. */
    departedParties: DepartedPartyCompletion;
    /** Enqueues/retries a closure's refund jobs (services/closure-refund.ts). */
    closureRefunds: ClosureRefunds;
    venueMembershipLookup: VenueMembershipLookup;
    venueRoleLookup: VenueRoleLookup;
    hasAnyVenueMembership: HasAnyVenueMembership;
    hasManagingVenueMembership: HasAnyVenueMembership;
    /** Resolved domain-service seam (issue #3357) — see {@link DomainServices}. */
    services: DomainServices;
    /** Every route's `venueScoped` descriptor, or null (see `venueScopeOf`). */
    venueScopes: ReadonlyMap<string, string | null>;
  }
}
