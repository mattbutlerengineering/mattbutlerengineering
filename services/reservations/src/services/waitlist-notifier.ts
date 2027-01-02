import { isValidGuestPhone, type WaitlistNotificationChannel } from "@mbe/types";
import { JOB_TYPES } from "../jobs/job-types.js";
import type { NotificationPort, SmsPort } from "../notifications/index.js";
import { buildTimeWaitlistClaimUrl } from "../notifications/manage-url.js";
import { waitlistService } from "./waitlist.js";
import { JobQueueUnavailableError } from "./notifier-runtime.js";
import { getCurrentVenueId } from "./venue-context-store.js";
import { isDemoVenueId } from "./demo-venue.js";
import type { NotifierRuntime, NotifierScheduler } from "./notifier-runtime.js";

export interface WaitlistNotifierLogger {
  error(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
  info(obj: Record<string, unknown>, msg: string): void;
}

export interface WaitlistEntryRef {
  id: string;
  venueId?: string;
  guestPhone: string;
  guestName: string | null;
  guestEmail?: string | null;
  position?: number;
  estimatedWaitMinutes?: number | null;
  status?: string;
  /** The guest's language; en-US when absent. */
  locale?: string;
}

export interface WaitlistNotifierDeps {
  smsAdapter: SmsPort | null;
  emailAdapter?: Pick<NotificationPort, "emailEnabled" | "sendWaitlistTableReady"> | null;
  getVenueName?: (venueId: string) => Promise<string | null>;
  setNotifiedChannel?: (id: string, channel: WaitlistNotificationChannel) => Promise<unknown>;
  scheduler: Pick<NotifierScheduler, "schedule">;
  expireEntry(id: string): Promise<{ id: string; venueId: string; status: string } | null>;
  /** Parties to call next, in line order; the default wiring lists those a free table fits. */
  listWaiting(venueId: string): Promise<WaitlistEntryRef[]>;
  // Same shape as the public notifyTableReady method below — the default
  // wiring (createDefaultWaitlistNotifier) forwards this dep straight into
  // the notifier's own public method, so both must accept venueId.
  notifyTableReady(entry: NotifyTableReadyInput): Promise<boolean>;
  /**
   * Persists notified state on the row; null if the party is no longer waiting.
   * `positionChanges` are the parties behind it that moved up; the notifier texts
   * them only once the expiry job is scheduled, because a failed schedule reverts
   * the party and moves everyone back down.
   */
  markNotified(
    id: string
  ): Promise<{ id: string; positionChanges?: readonly NotifyPositionUpdateInput[] } | null>;
  /** Rolls a notified row back to waiting when the expiry job can't be scheduled. */
  revertNotified(id: string): Promise<{ id: string } | null>;
  logger: WaitlistNotifierLogger;
}

export interface NotifyAddedInput {
  id: string;
  guestPhone: string;
  guestName: string | null;
  position: number;
  estimatedWaitMinutes: number | null;
  /** The guest's language; en-US when absent. */
  locale?: string;
}

export interface NotifyPositionUpdateInput {
  id: string;
  guestPhone: string;
  guestName: string | null;
  previousPosition: number;
  newPosition: number;
  estimatedWaitMinutes: number | null;
  /** The guest's language; en-US when absent. */
  locale?: string;
}

export interface NotifyTableReadyInput {
  id: string;
  guestPhone: string;
  guestName: string | null;
  guestEmail?: string | null;
  /**
   * Passed straight through to the WAITLIST_EXPIRY job payload at enqueue
   * time (ADR-026 §3.3 item 7), so the job worker can run the expiry handler
   * inside `runWithVenueContext(venueId, ...)` instead of deriving it from an
   * RLS-protected read.
   */
  venueId: string;
  /** The guest's language; en-US when absent. */
  locale?: string;
}

export interface HandleExpiryInput {
  /**
   * The venue is derived from the expired entry itself (expireEntry returns
   * it), so the WAITLIST_EXPIRY job payload only needs the entry id — which is
   * all notifyTableReady enqueues.
   */
  waitlistEntryId: string;
}

export interface NotifyTimeWaitlistOfferInput {
  id: string;
  venueId: string;
  venueName: string;
  venueSlug: string;
  guestPhone: string;
  guestName: string | null;
  serviceDate: string;
  requestedTime: string;
  partySize: number;
  claimToken: string;
  claimBaseUrl?: string;
  /** The guest's language; en-US when absent. */
  locale?: string;
}

export interface WaitlistNotifier {
  notifyAdded(input: NotifyAddedInput): Promise<void>;
  notifyPositionUpdate(input: NotifyPositionUpdateInput): Promise<void>;
  /** Resolves false when the entry was no longer waiting: nothing was sent (#12443). */
  notifyTableReady(input: NotifyTableReadyInput): Promise<boolean>;
  /** Sends SMS offer for a freed time-based waitlist slot (ADR-042). */
  notifyTimeWaitlistOffer?(input: NotifyTimeWaitlistOfferInput): Promise<void>;
  handleExpiry(input: HandleExpiryInput): Promise<void>;
}

const FIVE_MINUTES_MS = 5 * 60 * 1000;
// Any move up the queue is worth a text: renumbering closes the gap, so a seat,
// cancel or notify moves each party behind it up by exactly one.
const POSITION_UPDATE_THRESHOLD = 1;

/**
 * Thrown when `notifyTableReady` is called without a configured SMS adapter
 * (e.g. Twilio env vars missing). The entry is never marked `notified` (#12989).
 */
export class SmsNotConfiguredError extends Error {
  readonly code = "sms-not-configured" as const;

  constructor(
    message = "SMS notifications are not configured for this environment; the guest was not texted."
  ) {
    super(message);
    this.name = "SmsNotConfiguredError";
  }
}

/**
 * Thrown when `smsAdapter.sendWaitlistTableReady` rejects. The entry is
 * reverted to `waiting` so the host knows no text went out and can retry (#12989).
 */
export class SmsDeliveryFailedError extends Error {
  readonly code = "sms-delivery-failed" as const;

  constructor(
    message = "Could not deliver the table-ready SMS; the guest was not texted.",
    options?: { cause?: unknown }
  ) {
    super(message, options);
    this.name = "SmsDeliveryFailedError";
  }
}

/** The single guest-phone validity check; see `@mbe/types`'s `isValidGuestPhone`. */
export function validatePhone(phone: string): boolean {
  return isValidGuestPhone(phone);
}

export function createWaitlistNotifier(deps: WaitlistNotifierDeps): WaitlistNotifier {
  const {
    smsAdapter,
    emailAdapter = null,
    getVenueName,
    setNotifiedChannel,
    scheduler,
    expireEntry,
    listWaiting,
    notifyTableReady: notifyNextTableReady,
    markNotified,
    revertNotified,
    logger,
  } = deps;

  /** Null when it cannot be read: the notice still goes out, without the name. */
  async function venueNameOf(venueId: string | null): Promise<string | null> {
    if (!getVenueName || !venueId) return null;
    try {
      return await getVenueName(venueId);
    } catch (err) {
      logger.warn({ err, venueId }, "waitlist notice: failed to load venue name");
      return null;
    }
  }

  async function notifyAdded(input: NotifyAddedInput): Promise<void> {
    if (isDemoVenueId(getCurrentVenueId() ?? "")) return;
    if (!smsAdapter) return;
    try {
      await smsAdapter.sendWaitlistAdded({
        venueName: await venueNameOf(getCurrentVenueId()),
        guestPhone: input.guestPhone,
        ...(input.locale ? { locale: input.locale } : {}),
        guestName: input.guestName,
        position: input.position,
        estimatedWaitMinutes: input.estimatedWaitMinutes,
      });
    } catch (err) {
      logger.error({ err }, "waitlist SMS failed: added");
    }
  }

  async function notifyPositionUpdate(input: NotifyPositionUpdateInput): Promise<void> {
    if (isDemoVenueId(getCurrentVenueId() ?? "")) return;
    const improvement = input.previousPosition - input.newPosition;
    if (improvement < POSITION_UPDATE_THRESHOLD) return;
    if (!smsAdapter) return;
    try {
      await smsAdapter.sendWaitlistPositionUpdate({
        venueName: await venueNameOf(getCurrentVenueId()),
        guestPhone: input.guestPhone,
        ...(input.locale ? { locale: input.locale } : {}),
        guestName: input.guestName,
        position: input.newPosition,
        estimatedWaitMinutes: input.estimatedWaitMinutes,
      });
    } catch (err) {
      logger.error({ err }, "waitlist SMS failed: position-update");
    }
  }

  async function notifyTableReady(input: NotifyTableReadyInput): Promise<boolean> {
    if (isDemoVenueId(input.venueId)) {
      const marked = await markNotified(input.id);
      return Boolean(marked);
    }
    const hasSms = Boolean(smsAdapter);
    const guestEmail = input.guestEmail?.trim() || null;
    const hasEmail = Boolean(
      guestEmail && emailAdapter?.emailEnabled && emailAdapter.sendWaitlistTableReady
    );

    // Fail honestly before mutating the row when neither SMS nor email can deliver (#12989, #13793).
    if (!hasSms && !hasEmail) {
      throw new SmsNotConfiguredError();
    }

    // Record notified state first: a party that was seated/cancelled in the
    // meantime gets no notification and no expiry job.
    const marked = await markNotified(input.id);
    if (!marked) return false;

    const venueName = await venueNameOf(input.venueId);
    let channel: WaitlistNotificationChannel | null = null;
    let lastError: unknown;

    if (smsAdapter) {
      try {
        await smsAdapter.sendWaitlistTableReady({
          guestPhone: input.guestPhone,
          ...(input.locale ? { locale: input.locale } : {}),
          guestName: input.guestName,
          venueName,
        });
        channel = "sms";
      } catch (err) {
        logger.error({ err }, "waitlist SMS failed: table-ready");
        lastError = err;
      }
    }

    if (!channel && hasEmail && guestEmail && emailAdapter?.sendWaitlistTableReady) {
      if (hasSms) {
        logger.warn(
          { waitlistEntryId: input.id, venueId: input.venueId },
          "waitlist SMS failed; falling back to table-ready email"
        );
      }
      try {
        await emailAdapter.sendWaitlistTableReady({
          guestEmail,
          ...(input.locale ? { locale: input.locale } : {}),
          guestName: input.guestName,
          venueName,
          waitlistEntryId: input.id,
        });
        channel = "email";
      } catch (err) {
        logger.error({ err }, "waitlist email failed: table-ready");
        lastError = err;
      }
    }

    if (!channel) {
      await revertNotified(input.id);
      throw new SmsDeliveryFailedError(undefined, { cause: lastError });
    }

    if (setNotifiedChannel) {
      await setNotifiedChannel(input.id, channel);
    }

    // Schedule expiry only after the SMS was accepted by the provider. If
    // scheduling fails the row would stay notified forever (host can't retry,
    // next guest never notified), so roll it back to waiting and surface the error.
    //
    // Exception (#8257): with no job queue configured at all (production has
    // no Redis, #3763) the row stays notified — the guest has been texted and
    // `expiresAt` already records the claim deadline — and only the automatic
    // expiry is skipped; the host expires or seats the party by hand.
    try {
      await scheduler.schedule(
        JOB_TYPES.WAITLIST_EXPIRY,
        { waitlistEntryId: input.id, venueId: input.venueId },
        FIVE_MINUTES_MS,
        `${JOB_TYPES.WAITLIST_EXPIRY}_${input.id}`
      );
    } catch (err) {
      if (!(err instanceof JobQueueUnavailableError)) {
        await revertNotified(input.id);
        throw err;
      }
      logger.warn(
        { err, waitlistEntryId: input.id, venueId: input.venueId },
        "waitlist expiry job not scheduled: job queue unavailable; the party stays notified until a host expires or seats it"
      );
    }

    // Queue positions are final only now that the notified state stuck.
    for (const change of marked.positionChanges ?? []) {
      notifyPositionUpdate(change).catch(() => {
        // Already logged inside notifyPositionUpdate
      });
    }

    return true;
  }

  async function handleExpiry(input: HandleExpiryInput): Promise<void> {
    const expired = await expireEntry(input.waitlistEntryId);
    if (!expired) return;

    const waiting = await listWaiting(expired.venueId);
    // A party that cannot be reached, or left meanwhile, must not hold up the ones behind it.
    let undelivered: Error | null = null;
    for (const next of waiting) {
      try {
        // expired.venueId (not next.venueId — WaitlistEntryRef declares it
        // optional for looser test doubles) is the venue this whole call is
        // already scoped to; listWaiting(expired.venueId) guarantees `next`
        // belongs to it.
        const notified = await notifyNextTableReady({
          id: next.id,
          guestPhone: next.guestPhone,
          ...(next.locale ? { locale: next.locale } : {}),
          guestName: next.guestName,
          ...(next.guestEmail !== undefined ? { guestEmail: next.guestEmail } : {}),
          venueId: expired.venueId,
        });
        if (notified) return;
      } catch (err) {
        // "Not configured" is about this party too: with email only, the next one may have an email.
        if (!(err instanceof SmsDeliveryFailedError || err instanceof SmsNotConfiguredError)) {
          throw err;
        }
        undelivered = err;
      }
    }
    if (undelivered) throw undelivered;
  }

  async function notifyTimeWaitlistOffer(input: NotifyTimeWaitlistOfferInput): Promise<void> {
    if (isDemoVenueId(input.venueId)) return;
    if (!smsAdapter) return;
    const claimUrl = buildTimeWaitlistClaimUrl(
      input.claimBaseUrl ?? "",
      input.venueSlug,
      input.claimToken
    );
    try {
      if (smsAdapter.sendTimeWaitlistOffer) {
        await smsAdapter.sendTimeWaitlistOffer({
          guestPhone: input.guestPhone,
          ...(input.locale ? { locale: input.locale } : {}),
          guestName: input.guestName,
          venueName: input.venueName,
          serviceDate: input.serviceDate,
          requestedTime: input.requestedTime,
          partySize: input.partySize,
          claimUrl,
        });
      } else {
        await smsAdapter.sendWaitlistTableReady({
          guestPhone: input.guestPhone,
          ...(input.locale ? { locale: input.locale } : {}),
          guestName: input.guestName,
          venueName: input.venueName,
        });
      }
    } catch (err) {
      logger.error({ err, timeWaitlistEntryId: input.id }, "waitlist SMS failed: time-offer");
      // The caller gives the guest's place back and offers the next one.
      throw err;
    }
  }

  return {
    notifyAdded,
    notifyPositionUpdate,
    notifyTableReady,
    notifyTimeWaitlistOffer,
    handleExpiry,
  };
}

const consoleLogger: WaitlistNotifierLogger = {
  error: (obj, msg) => process.stderr.write(JSON.stringify({ ...obj, msg }) + "\n"),
  warn: (obj, msg) => process.stderr.write(JSON.stringify({ level: "warn", ...obj, msg }) + "\n"),
  info: (obj, msg) => process.stdout.write(JSON.stringify({ ...obj, msg }) + "\n"),
};

export interface DefaultWaitlistNotifierDeps {
  emailAdapter?: Pick<NotificationPort, "emailEnabled" | "sendWaitlistTableReady"> | null;
  getVenueName?: (venueId: string) => Promise<string | null>;
  /** Called when a party was called, put back or expired, so open screens can refetch (#14358). */
  onQueueChanged?: (venueId: string) => void;
}

/**
 * Creates the production WaitlistNotifier from the shared NotifierRuntime. The
 * runtime owns the Twilio SMS adapter and the typed, lazily-connected scheduler
 * (its Redis connection opens on first use), so buildApp() stays side-effect-free.
 */
export function createDefaultWaitlistNotifier(
  runtime: NotifierRuntime,
  extra: DefaultWaitlistNotifierDeps = {}
): WaitlistNotifier {
  // notifyTableReady re-notifies the next waiting guest via the notifier's own
  // public method; a ref lets that self-referential callback capture the
  // instance after construction (const-safe).
  const ref: { value: WaitlistNotifier | null } = { value: null };

  const notifier = createWaitlistNotifier({
    smsAdapter: runtime.smsAdapter,
    emailAdapter: extra.emailAdapter ?? null,
    getVenueName: extra.getVenueName,
    setNotifiedChannel: (id, channel) => waitlistService.setNotifiedChannel(id, channel),
    scheduler: runtime.scheduler,
    expireEntry: async (id) => {
      const expired = await waitlistService.expire(id);
      if (expired) extra.onQueueChanged?.(expired.venueId);
      return expired;
    },
    listWaiting: (venueId) => waitlistService.listSeatableNow(venueId),
    notifyTableReady: (entry) => ref.value!.notifyTableReady(entry),
    markNotified: async (id) => {
      const positionChanges: NotifyPositionUpdateInput[] = [];
      const entry = await waitlistService.markNotified(id, (changes) => {
        positionChanges.push(...changes);
      });
      return entry ? { id: entry.id, positionChanges } : null;
    },
    revertNotified: (id) => waitlistService.revertNotified(id),
    logger: consoleLogger,
  });

  const announced: WaitlistNotifier = {
    ...notifier,
    // After the channel is stored, or after a failed text put the party back in line.
    notifyTableReady: async (entry) => {
      try {
        return await notifier.notifyTableReady(entry);
      } finally {
        extra.onQueueChanged?.(entry.venueId);
      }
    },
  };
  ref.value = announced;
  return announced;
}
