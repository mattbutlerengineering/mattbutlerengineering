import { UnrecoverableError } from "bullmq";
import type { BigTableEmailPayload, JOB_TYPES } from "../jobs/job-types.js";
import {
  confirmationEmail,
  eventReminderEmail,
  requestDeclinedEmail,
  venueAnswerEmail,
  type BigTableMailer,
  type EventDetails,
} from "../notifications/big-table-emails.js";
import type { ClosureEmailInput } from "../notifications/port.js";
import { InvalidRecipientError } from "../notifications/provider-rejected-error.js";
import { toVenueLocalTime } from "../notifications/venue-time.js";
import { bigTableJobId } from "./big-table-jobs.js";
import { prisma } from "./database.js";
import { inVenueTransaction } from "./in-venue-transaction.js";

/** The anchor reservation a reminder job targets, as the job worker holds it. */
export interface ReminderTarget {
  id: string;
  venueId: string | null;
  guestEmail: string | null;
  startTime: string;
}

export interface BigTableEmailJobs {
  handle(payload: BigTableEmailPayload): Promise<void>;
  /** True when the reservation belongs to an event, whether or not this job sent its email. */
  sendEventReminder(
    reservation: ReminderTarget,
    venue: { settings?: { reminderEmailEnabled?: boolean } | null },
    kind: typeof JOB_TYPES.BOOKING_REMINDER | typeof JOB_TYPES.DAY_OF_REMINDER
  ): Promise<boolean>;
}

type RequestRow = {
  guestName: string;
  guestEmail: string;
  partySize: number;
  requestedDate: Date;
};

type VenueRow = { name: string; ianaTimezone: string; currencyCode: string; settings: unknown };

function detailsOf(request: RequestRow, venue: VenueRow): EventDetails {
  return {
    venueName: venue.name,
    guestName: request.guestName,
    partySize: request.partySize,
    requestedDate: request.requestedDate.toISOString().slice(0, 10),
  };
}

const ownerAddress = (venue: VenueRow): string | null => {
  const address = (venue.settings as { ownerNotificationEmail?: unknown } | null)
    ?.ownerNotificationEmail;
  return typeof address === "string" && address ? address : null;
};

/** `cents` are the currency's minor units, so yen are whole yen. */
const money = (cents: number, currency: string): string | null => {
  if (cents <= 0) return null;
  const format = new Intl.NumberFormat("en-US", { style: "currency", currency });
  return format.format(cents / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
};

/** Reads the current rows and renders the email, or null when there is nothing to say. */
async function compose({
  emailKind,
  venueId,
  id,
}: BigTableEmailPayload): Promise<ClosureEmailInput | null> {
  return inVenueTransaction(prisma, venueId, async (tx) => {
    const venue = await tx.venue.findFirst({ where: { id: venueId } });
    if (!venue) return null;

    if (emailKind === "request-declined") {
      const request = await tx.eventRequest.findFirst({ where: { id, venueId } });
      if (request?.status !== "DECLINED") return null;
      return requestDeclinedEmail(request.guestEmail, detailsOf(request, venue));
    }

    const proposal = await tx.eventProposal.findFirst({
      where: { id, venueId },
      include: { request: true },
    });
    if (!proposal) return null;
    const details = detailsOf(proposal.request, venue);

    if (emailKind === "declined") {
      const to = ownerAddress(venue);
      if (proposal.status !== "DECLINED" || !to) return null;
      return venueAnswerEmail(to, details, "declined", proposal.declineNote);
    }

    if (proposal.status !== "ACCEPTED") return null;
    if (emailKind === "accepted") {
      const to = ownerAddress(venue);
      return to ? venueAnswerEmail(to, details, "accepted", null) : null;
    }

    const anchor = proposal.eventId
      ? await tx.reservation.findFirst({
          where: { venueId, eventId: proposal.eventId },
          orderBy: { id: "asc" },
        })
      : null;
    // The booking's own date and time: a table may have moved since the request.
    const start = anchor
      ? toVenueLocalTime(anchor.startTime.toISOString(), venue.ianaTimezone, details.requestedDate)
      : null;
    return confirmationEmail(proposal.request.guestEmail, {
      ...details,
      requestedDate: start?.date ?? details.requestedDate,
      startTime: start?.display ?? null,
      deposit: money(proposal.depositCents, venue.currencyCode),
    });
  });
}

export function createBigTableEmailJobs(mailer: BigTableMailer): BigTableEmailJobs {
  /** A refused address fails the same way every time, so it is never retried. */
  const deliver = async (mail: ClosureEmailInput): Promise<void> => {
    try {
      await mailer.sendClosureEmail(mail);
    } catch (error) {
      if (error instanceof InvalidRecipientError) throw new UnrecoverableError(error.message);
      throw error;
    }
  };

  return {
    async handle(payload) {
      if (!mailer.emailEnabled) return;
      const mail = await compose(payload);
      if (!mail) return;
      // The provider drops a repeat of this key, so a retry after a lost receipt sends once.
      await deliver({ ...mail, idempotencyKey: bigTableJobId(payload.emailKind, payload.id) });
    },

    async sendEventReminder(reservation, venueSettings, kind) {
      const { id, venueId, guestEmail } = reservation;
      if (!venueId) return false;
      const found = await inVenueTransaction(prisma, venueId, async (tx) => {
        const row = await tx.reservation.findFirst({
          where: { id, venueId, source: "event_proposal", eventId: { not: null } },
          select: { eventId: true },
        });
        if (!row?.eventId) return null;
        const proposal = await tx.eventProposal.findFirst({
          where: { venueId, eventId: row.eventId },
          include: { request: true },
        });
        const venue = await tx.venue.findFirst({ where: { id: venueId } });
        if (!proposal || !venue) return null;
        // Every table has a reminder job; the lowest-id live one sends for the event.
        const speaker = await tx.reservation.findFirst({
          where: { venueId, eventId: row.eventId, status: { in: ["PENDING", "CONFIRMED"] } },
          orderBy: { id: "asc" },
          select: { id: true },
        });
        return { request: proposal.request, venue, speaks: speaker?.id === id };
      });
      if (!found) return false;
      if (!found.speaks) return true;
      const emailOff = venueSettings.settings?.reminderEmailEnabled === false;
      if (emailOff || !guestEmail || !mailer.emailEnabled) return true;
      const details = detailsOf(found.request, found.venue);
      const start = toVenueLocalTime(
        reservation.startTime,
        found.venue.ianaTimezone,
        details.requestedDate
      );
      await deliver({
        ...eventReminderEmail(guestEmail, {
          ...details,
          requestedDate: start.date,
          startTime: start.display,
        }),
        idempotencyKey: `big-table_reminder_${kind}_${id}_${reservation.startTime}`,
      });
      return true;
    },
  };
}
