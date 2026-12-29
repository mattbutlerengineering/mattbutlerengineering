import { rebookOfferId } from "@mbe/availability";
import type { CommunicationPreference, GuestNoticeLocale, ReservationStatus } from "@mbe/types";
import type { ClosureNoticePayload, JobContext } from "../jobs/index.js";
import {
  buildClosureEmail,
  buildClosureSms,
  offerLabel,
  type ClosureNoticeContent,
  type ClosureNoticeKind,
} from "../notifications/closure-content.js";
import { generateBookingIcal } from "../notifications/ical.js";
import type { ClosureEmailInput } from "../notifications/port.js";
import type { ClosureSmsInput } from "../notifications/sms-port.js";
import { calendarSequence } from "../notifications/venue-time.js";
import { closureNoticeChannels, type NoticeChannel } from "./contact-policy.js";
import { runWithVenueContext } from "./venue-context-store.js";

/**
 * CLOSURE_NOTICE: render and deliver one guest's closure notice, then write
 * each channel's status back onto the `ClosureOutcome`
 * (docs/features/venue-availability/architecture.md § Closure notifications).
 *
 * Runs inside `runWithVenueContext(payload.venueId, …)`: a BullMQ consumer has
 * no request, so without it every RLS-scoped read here returns zero rows
 * (ADR-026 §3.3 item 7).
 */

export type DeliveryStatus = "sent" | "failed" | "skipped";
export type ChannelStatuses = Partial<Record<NoticeChannel, DeliveryStatus>>;
/** `ClosureOutcome.deliveries`; `reopen` holds the opt-in reopen notice's own statuses. */
export type Deliveries = ChannelStatuses & { reopen?: ChannelStatuses };

export interface NoticeOutcome {
  outcomeId: string;
  venueId: string;
  reservationId: string;
  action: "cancel" | "move" | "keep_notify" | "keep_silent";
  deliveries: Deliveries;
  /** The guest rebooked after the cancel. */
  rebooked: boolean;
  /** Venue-local service date the closure affects, "YYYY-MM-DD". */
  closureDate: string;
  message: string | null;
  /** The reservation's start as it stands now (the new time, for a move). */
  startTime: Date;
  /** The reservation's status as it stands now: it can change before a delayed notice goes out. */
  status: ReservationStatus;
  endTime: Date;
  /** The reservation's last write, which orders its calendar files. */
  updatedAt: Date;
  partySize: number;
  guestName: string | null;
  guestEmail: string | null;
  guestPhone: string | null;
  preference: CommunicationPreference | null;
  refund: { amountCents: number; currency: string } | null;
  venueName: string;
  /** The venue's one-line address, or null when it has saved none. */
  venueAddress: string | null;
  timezone: string;
  /** The host the guest booked on (#7892); null keeps the mattbutlerengineering.com brand. */
  originHost: string | null;
  /** The language the guest booked in; their notice is written in it. */
  locale: GuestNoticeLocale;
  /** The booking was for a named experience, which a one-tap time cannot book. */
  experience: boolean;
}

export interface ClosureNoticeDeps {
  load(outcomeId: string): Promise<NoticeOutcome | null>;
  /** Open rebook times, computed now so they are still open when the message goes out. */
  offers(outcome: NoticeOutcome): Promise<Date[]>;
  /** The guest's manage link (a fresh token), with an optional one-tap rebook slot. */
  manageUrl(outcome: NoticeOutcome, rebook?: string): string;
  record(outcomeId: string, deliveries: Deliveries): Promise<void>;
  sendEmail(input: ClosureEmailInput): Promise<void>;
  sendSms(input: ClosureSmsInput): Promise<void>;
  smsEnabled: boolean;
  logger: { warn(details: object, msg: string): void };
}

const KIND_OF_ACTION: Record<NoticeOutcome["action"], ClosureNoticeKind | null> = {
  cancel: "cancelled",
  move: "moved",
  keep_notify: "kept",
  keep_silent: null,
};

/** The booking the closure moved or kept has since been cancelled, so its notice would mislead. */
function cancelledSince(o: Pick<NoticeOutcome, "action" | "status">): boolean {
  return o.status === "CANCELLED" && o.action !== "cancel";
}

/** Guests the call list is for: told, but with no confirmed delivery and no rebooking. */
export function isOnCallList(
  o: Pick<NoticeOutcome, "action" | "status" | "deliveries" | "rebooked">
): boolean {
  if (o.action === "keep_silent" || o.rebooked || cancelledSince(o)) return false;
  return o.deliveries.email !== "sent" && o.deliveries.sms !== "sent";
}

async function contentFor(
  o: NoticeOutcome,
  kind: ClosureNoticeKind,
  deps: ClosureNoticeDeps
): Promise<ClosureNoticeContent> {
  let slots: Date[] = [];
  if (kind === "cancelled") {
    try {
      slots = await deps.offers(o);
    } catch (error) {
      // The notice must still go out: link the full picker instead of offers.
      deps.logger.warn({ err: error, outcomeId: o.outcomeId }, "closure rebook offers failed");
    }
  }
  return {
    kind,
    venueName: o.venueName,
    guestName: o.guestName,
    locale: o.locale,
    closureDate: o.closureDate,
    startTime: o.startTime.toISOString(),
    timezone: o.timezone,
    partySize: o.partySize,
    message: o.message,
    refund: kind === "cancelled" ? o.refund : null,
    manageUrl: deps.manageUrl(o),
    offers: slots.map((s) => ({
      label: offerLabel(s, o.timezone, o.locale),
      url: deps.manageUrl(o, rebookOfferId(s)),
    })),
  };
}

/** What the closure did to the booking, for the guest's calendar; nothing when the booking stands. */
function calendarFor(o: NoticeOutcome, kind: ClosureNoticeKind): ClosureEmailInput["calendar"] {
  if (kind !== "cancelled" && kind !== "moved") return undefined;
  const method = kind === "cancelled" ? "CANCEL" : "REQUEST";
  const content = generateBookingIcal(
    {
      reservationId: o.reservationId,
      date: o.closureDate,
      startTime: o.startTime.toISOString(),
      endTime: o.endTime.toISOString(),
      partySize: o.partySize,
      guestName: o.guestName,
      guestEmail: null,
      venueName: o.venueName,
      venueTimezone: o.timezone,
      venueAddress: o.venueAddress,
      sequence: calendarSequence(o.updatedAt.toISOString()),
      locale: o.locale,
    },
    method
  );
  return { content, method };
}

async function send(
  channel: NoticeChannel,
  o: NoticeOutcome,
  content: ClosureNoticeContent,
  deps: ClosureNoticeDeps
): Promise<void> {
  if (channel === "email") {
    const { subject, html } = buildClosureEmail(content);
    const calendar = calendarFor(o, content.kind);
    return deps.sendEmail({
      to: o.guestEmail!.trim(),
      subject,
      html,
      originHost: o.originHost,
      ...(calendar ? { calendar } : {}),
    });
  }
  return deps.sendSms({ to: o.guestPhone!.trim(), body: buildClosureSms(content) });
}

export function createClosureNoticeHandler(deps: ClosureNoticeDeps) {
  async function deliver(payload: ClosureNoticePayload, ctx: JobContext): Promise<void> {
    const o = await deps.load(payload.outcomeId);
    if (!o || cancelledSince(o)) return;
    const reopened = payload.variant === "reopened";
    // A reopen notice goes only to guests the closure cancelled.
    const kind = reopened ? (o.action === "cancel" ? "reopened" : null) : KIND_OF_ACTION[o.action];
    if (!kind) return;

    const prior: ChannelStatuses = (reopened ? o.deliveries.reopen : o.deliveries) ?? {};
    const contacts = {
      hasEmail: Boolean(o.guestEmail?.trim()),
      hasSms: deps.smsEnabled && Boolean(o.guestPhone?.trim()),
    };
    const chosen = closureNoticeChannels(o.preference, contacts, payload.urgent ?? false);
    const todo = chosen.filter((c) => prior[c] !== "sent");
    const next: ChannelStatuses = { ...prior };
    for (const c of ["email", "sms"] as const) {
      if (!chosen.includes(c) && prior[c] !== "sent") next[c] = "skipped";
    }

    const content = todo.length > 0 ? await contentFor(o, kind, deps) : null;
    const results = await Promise.allSettled(todo.map((c) => send(c, o, content!, deps)));
    const failures: unknown[] = [];
    todo.forEach((channel, i) => {
      const result = results[i]!;
      if (result.status === "fulfilled") next[channel] = "sent";
      else {
        failures.push(result.reason);
        // Only the last attempt may call a channel failed; earlier ones retry.
        if (ctx.isFinalAttempt) next[channel] = "failed";
      }
    });

    await deps.record(
      o.outcomeId,
      reopened
        ? { ...o.deliveries, reopen: next }
        : { ...next, ...(o.deliveries.reopen ? { reopen: o.deliveries.reopen } : {}) }
    );
    if (failures.length > 0) throw failures[0];
  }

  return (payload: ClosureNoticePayload, ctx: JobContext): Promise<void> =>
    runWithVenueContext(payload.venueId, () => deliver(payload, ctx));
}
