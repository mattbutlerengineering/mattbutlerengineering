import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { prisma } from "./database.js";
import { addInviteRsvp, createInvite, getInvitePublicView } from "./reservation-invite.js";
import { runWithVenueContext } from "./venue-context-store.js";

/**
 * Real-Postgres proof (#14679) that the app's database role may change a reply: a mocked client
 * cannot show a missing UPDATE grant on `reservation_rsvps`.
 *
 * Skips when `DATABASE_URL` is unset. Shares the FORCE-toggling suites' advisory lock.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RLS_SUITE_LOCK_KEY = 5369;
const HOUR_MS = 3_600_000;

describe.skipIf(!DATABASE_URL)("a changed answer on a party invite (real Postgres)", () => {
  const venueId = `invite-it-${randomUUID()}`;
  let reservationId: string;
  let lockClient: pg.Client;

  const inVenue = <T>(work: () => Promise<T>): Promise<T> => runWithVenueContext(venueId, work);

  beforeAll(async () => {
    lockClient = new pg.Client({ connectionString: DATABASE_URL! });
    await lockClient.connect();
    await lockClient.query("SELECT pg_advisory_lock($1)", [RLS_SUITE_LOCK_KEY]);
    const startTime = new Date(Date.now() + 24 * HOUR_MS);
    reservationId = await inVenue(async () => {
      await prisma.venue.create({
        data: { id: venueId, name: "Invite IT", slug: venueId, ianaTimezone: "UTC" },
      });
      const table = await prisma.table.create({
        data: { venueId, name: "T1", capacity: 4 },
      });
      const booking = await prisma.reservation.create({
        data: {
          venueId,
          tableId: table.id,
          date: new Date(`${startTime.toISOString().slice(0, 10)}T00:00:00Z`),
          startTime,
          endTime: new Date(startTime.getTime() + 2 * HOUR_MS),
          partySize: 4,
          status: "CONFIRMED",
        },
      });
      return booking.id;
    });
  });

  afterAll(async () => {
    await inVenue(async () => {
      await prisma.reservation.deleteMany({ where: { venueId } });
      await prisma.table.deleteMany({ where: { venueId } });
      await prisma.venue.delete({ where: { id: venueId } });
    });
    await lockClient.query("SELECT pg_advisory_unlock($1)", [RLS_SUITE_LOCK_KEY]);
    await lockClient.end();
  });

  it("replaces the reply, also from a second link of the same booking", async () => {
    const first = await inVenue(() => createInvite({ venueId, reservationId }));
    const second = await inVenue(() => createInvite({ venueId, reservationId }));

    const reply = await addInviteRsvp(first.token, { firstName: "Ana", status: "IN" });
    if (reply.kind !== "ok") throw new Error(reply.kind);
    const { replyId } = reply;
    const changed = await addInviteRsvp(second.token, { firstName: "Ana", status: "OUT", replyId });

    expect(changed).toEqual({ kind: "ok", replyId });
    const view = await getInvitePublicView(first.token);
    expect(view.kind === "ok" && view.view.rsvps).toEqual([{ firstName: "Ana", status: "OUT" }]);
  });
});
