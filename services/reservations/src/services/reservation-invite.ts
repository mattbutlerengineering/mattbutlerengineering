import { createHash, randomBytes } from "node:crypto";
import { prisma } from "./database.js";
import { nightOfVenueFields, type VenueAddress } from "./night-of-venue.js";
import { runWithVenueContext } from "./venue-context-store.js";

/**
 * Shareable party-invite tokens (The Invitation, #8661).
 *
 * The token is `<venueId>.<secret>`. `secret` is 128+ random bits and only its
 * SHA-256 hash is stored, so the row cannot be turned back into a link. It is
 * independent of `MANAGE_TOKEN_SECRET` and carries no PII or signature: an invite is
 * meant to be forwarded, so it must never grant manage/cancel rights. The venue id
 * prefix is not a secret; it lets the public lookup enter the venue (RLS) context
 * before it queries.
 */
const SECRET_BYTES = 16;

export function hashInviteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createInvite(input: {
  venueId: string;
  reservationId: string;
}): Promise<{ id: string; token: string }> {
  const token = `${input.venueId}.${randomBytes(SECRET_BYTES).toString("base64url")}`;
  const row = await runWithVenueContext(input.venueId, () =>
    prisma.reservationInvite.create({
      data: {
        venueId: input.venueId,
        reservationId: input.reservationId,
        tokenHash: hashInviteToken(token),
      },
    })
  );
  return { id: row.id, token };
}

/** The live (un-revoked) invite for a token, or null for any malformed or unknown token. */
export async function findLiveInviteByToken(
  token: string
): Promise<{ id: string; venueId: string; reservationId: string } | null> {
  const dot = token.indexOf(".");
  if (dot <= 0 || dot === token.length - 1) return null;
  const venueId = token.slice(0, dot);
  const row = await runWithVenueContext(venueId, () =>
    prisma.reservationInvite.findFirst({
      where: { tokenHash: hashInviteToken(token), revokedAt: null },
    })
  );
  return row ? { id: row.id, venueId, reservationId: row.reservationId } : null;
}

/** Revokes every live invite on a reservation (called when it is cancelled). */
export async function revokeInvitesForReservation(input: {
  venueId: string;
  reservationId: string;
}): Promise<number> {
  const { count } = await runWithVenueContext(input.venueId, () =>
    prisma.reservationInvite.updateMany({
      where: { reservationId: input.reservationId, revokedAt: null },
      data: { revokedAt: new Date() },
    })
  );
  return count;
}

/** The only fields an invite link may reveal. Never the booker's identity, notes or ids. */
export interface InvitePublicView {
  venue: { name: string; slug: string; address?: VenueAddress };
  date: string;
  time: string;
  /** How long the table is booked, for the friend's calendar entry. */
  durationMinutes: number;
  partySize: number;
  rsvps: Array<{ firstName: string; status: string }>;
  status: string;
}

export type InviteLookup =
  { kind: "ok"; view: InvitePublicView } | { kind: "gone" } | { kind: "missing" };

function localParts(at: Date, timeZone: string): { date: string; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value])
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}

type LiveInvite =
  | {
      kind: "ok";
      inviteId: string;
      reservationId: string;
      venueId: string;
      reservation: {
        startTime: Date;
        endTime: Date;
        partySize: number;
        status: string;
        venue: { name: string; slug: string; ianaTimezone: string; settings: unknown };
      };
    }
  | { kind: "gone" }
  | { kind: "missing" };

const ENDED_RESERVATION_STATUSES = new Set(["CANCELLED", "COMPLETED", "NO_SHOW"]);

/** Must run inside the venue context. Unknown: `missing`. Revoked, cancelled, completed, no-show or past: `gone`. */
async function resolveLiveInvite(token: string, venueId: string, now: Date): Promise<LiveInvite> {
  const invite = await prisma.reservationInvite.findFirst({
    where: { tokenHash: hashInviteToken(token) },
  });
  if (!invite) return { kind: "missing" };
  if (invite.revokedAt) return { kind: "gone" };
  const reservation = await prisma.reservation.findFirst({
    where: { id: invite.reservationId, venueId },
    select: {
      startTime: true,
      endTime: true,
      partySize: true,
      status: true,
      venue: { select: { name: true, slug: true, ianaTimezone: true, settings: true } },
    },
  });
  if (!reservation?.venue) return { kind: "missing" };
  if (
    ENDED_RESERVATION_STATUSES.has(reservation.status) ||
    reservation.endTime.getTime() < now.getTime()
  ) {
    return { kind: "gone" };
  }
  return {
    kind: "ok",
    inviteId: invite.id,
    reservationId: invite.reservationId,
    venueId,
    reservation: { ...reservation, venue: reservation.venue },
  };
}

/**
 * The replies on every live link of one booking. Each share mints its own link, so a guest
 * reads, and the places limit counts, the booking's replies rather than one link's (#14649).
 */
function bookingReplies(reservationId: string) {
  return { invite: { reservationId, revokedAt: null } };
}

/**
 * Resolves an invite token to its public view (The Invitation, #8662). Unknown or malformed
 * token: `missing`. Revoked, cancelled, completed, no-show or past reservation: `gone`. RSVPs are
 * first name and status only (#8663).
 */
export async function getInvitePublicView(
  token: string,
  now: Date = new Date()
): Promise<InviteLookup> {
  const dot = token.indexOf(".");
  if (dot <= 0 || dot === token.length - 1) return { kind: "missing" };
  const venueId = token.slice(0, dot);
  return runWithVenueContext(venueId, async (): Promise<InviteLookup> => {
    const live = await resolveLiveInvite(token, venueId, now);
    if (live.kind !== "ok") return live;
    const { reservation } = live;
    const rsvps = await prisma.reservationRsvp.findMany({
      where: bookingReplies(live.reservationId),
      orderBy: { createdAt: "asc" },
    });
    const { date, time } = localParts(reservation.startTime, reservation.venue.ianaTimezone);
    const { address } = nightOfVenueFields(reservation.venue.settings);
    return {
      kind: "ok",
      view: {
        venue: {
          name: reservation.venue.name,
          slug: reservation.venue.slug,
          ...(address ? { address } : {}),
        },
        date,
        time,
        durationMinutes: Math.round(
          (reservation.endTime.getTime() - reservation.startTime.getTime()) / 60_000
        ),
        partySize: reservation.partySize,
        rsvps: rsvps.map((r) => ({ firstName: r.firstName, status: r.status })),
        status: reservation.status,
      },
    };
  });
}

/** Guests may RSVP up to this many beyond the booked party size (plus-ones). */
const RSVP_EXTRA_SLOTS = 2;

/** Declines take no place; this only bounds how many one booking can store. */
const MAX_DECLINES = 50;

export type RsvpResult =
  { kind: "ok"; replyId: string } | { kind: "full" } | { kind: "gone" } | { kind: "missing" };

/**
 * Records one RSVP (first name and IN/OUT only, no contact data) on a live invite (#8663).
 * Guests who are coming are capped at partySize + {@link RSVP_EXTRA_SLOTS}. The cap check is count-then-insert, so two
 * simultaneous writes at the boundary can overshoot by one; the per-IP rate limit bounds it.
 * `replyId` names the guest's earlier reply on this booking, which is changed instead (#14679);
 * an id this booking does not have adds a reply.
 */
export async function addInviteRsvp(
  token: string,
  input: { firstName: string; status: "IN" | "OUT"; replyId?: string },
  now: Date = new Date()
): Promise<RsvpResult> {
  const dot = token.indexOf(".");
  if (dot <= 0 || dot === token.length - 1) return { kind: "missing" };
  const venueId = token.slice(0, dot);
  return runWithVenueContext(venueId, async (): Promise<RsvpResult> => {
    const live = await resolveLiveInvite(token, venueId, now);
    if (live.kind !== "ok") return live;
    const replies = bookingReplies(live.reservationId);
    const earlier = input.replyId
      ? await prisma.reservationRsvp.findFirst({ where: { ...replies, id: input.replyId } })
      : null;
    const taken = await prisma.reservationRsvp.count({
      where: {
        ...replies,
        status: input.status,
        ...(earlier ? { id: { not: earlier.id } } : {}),
      },
    });
    const cap =
      input.status === "IN" ? live.reservation.partySize + RSVP_EXTRA_SLOTS : MAX_DECLINES;
    if (taken >= cap) return { kind: "full" };
    const answer = { firstName: input.firstName, status: input.status };
    const reply = earlier
      ? await prisma.reservationRsvp.update({ where: { id: earlier.id }, data: answer })
      : await prisma.reservationRsvp.create({
          data: { venueId, inviteId: live.inviteId, ...answer },
        });
    return { kind: "ok", replyId: reply.id };
  });
}

export interface InviteSummary {
  /** Whether the booker has shared at least one live invite. */
  invited: boolean;
  confirmed: number;
  declined: number;
}

/**
 * RSVP counts across every live invite on a reservation, for the booker's manage page
 * (#8665). Counts only; first names stay on the invite page.
 */
export async function getInviteSummaryForReservation(input: {
  venueId: string;
  reservationId: string;
}): Promise<InviteSummary> {
  return runWithVenueContext(input.venueId, async () => {
    const invites = await prisma.reservationInvite.findMany({
      where: { reservationId: input.reservationId, revokedAt: null },
      select: { id: true },
    });
    if (invites.length === 0) return { invited: false, confirmed: 0, declined: 0 };
    const grouped = await prisma.reservationRsvp.groupBy({
      by: ["status"],
      where: { inviteId: { in: invites.map((i) => i.id) } },
      _count: { _all: true },
    });
    const count = (status: "IN" | "OUT"): number =>
      grouped.find((g) => g.status === status)?._count._all ?? 0;
    return { invited: true, confirmed: count("IN"), declined: count("OUT") };
  });
}
