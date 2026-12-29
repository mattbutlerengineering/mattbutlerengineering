import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { prisma } from "./database.js";
import { eventRequestService } from "./event-request.js";
import { runWithVenueContext } from "./venue-context-store.js";

/**
 * Real-Postgres proof (#14853) that an unanswered event request reads as expired once its date has
 * passed at the venue, in the list, its page, the unread count and the pipeline alike.
 *
 * Skips when `DATABASE_URL` is unset. Shares the FORCE-toggling suites' advisory lock.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RLS_SUITE_LOCK_KEY = 5369;

describe.skipIf(!DATABASE_URL)("event requests whose date has passed (real Postgres)", () => {
  const venueId = `event-expiry-it-${randomUUID()}`;
  // 10 PM on 14 March in New York, already the 15th in UTC.
  const now = new Date("2027-03-15T02:00:00.000Z");
  let lockClient: pg.Client;
  const ids: Record<string, string> = {};

  const inVenue = <T>(work: () => Promise<T>): Promise<T> => runWithVenueContext(venueId, work);

  beforeAll(async () => {
    lockClient = new pg.Client({ connectionString: DATABASE_URL });
    await lockClient.connect();
    await lockClient.query("SELECT pg_advisory_lock($1)", [RLS_SUITE_LOCK_KEY]);
    await inVenue(async () => {
      await prisma.venue.create({
        data: {
          id: venueId,
          name: "Expiry",
          slug: venueId,
          ianaTimezone: "America/New_York",
          currencyCode: "USD",
        },
      });
      for (const [name, date, status] of [
        ["past new", "2027-03-13", "NEW"],
        ["past proposed", "2027-03-13", "PROPOSED"],
        ["past accepted", "2027-03-13", "ACCEPTED"],
        ["past declined", "2027-03-13", "DECLINED"],
        ["tonight new", "2027-03-14", "NEW"],
      ] as const) {
        const row = await prisma.eventRequest.create({
          data: {
            venueId,
            guestName: name,
            guestEmail: "ada@example.com",
            partySize: 20,
            requestedDate: new Date(`${date}T00:00:00.000Z`),
            budgetBand: "under_1k",
            status,
          },
        });
        ids[name] = row.id;
      }
    });
  });

  afterAll(async () => {
    // The service's own role may not delete event requests; the venue takes them with it.
    await inVenue(() => prisma.venue.deleteMany({ where: { id: venueId } }));
    await lockClient.query("SELECT pg_advisory_unlock($1)", [RLS_SUITE_LOCK_KEY]);
    await lockClient.end();
  });

  const listed = async (status?: "NEW" | "PROPOSED" | "EXPIRED") => {
    const { data, meta } = await eventRequestService.list(
      venueId,
      { ...(status && { status }), page: 1, pageSize: 25 },
      now
    );
    expect(meta.total).toBe(data.length);
    return Object.fromEntries(data.map((r) => [r.guestName, r.status]));
  };

  it("lists it as expired, and leaves answered requests alone", async () => {
    expect(await listed()).toEqual({
      "past new": "EXPIRED",
      "past proposed": "EXPIRED",
      "past accepted": "ACCEPTED",
      "past declined": "DECLINED",
      "tonight new": "NEW",
    });
  });

  it("filters by the status shown", async () => {
    expect(await listed("NEW")).toEqual({ "tonight new": "NEW" });
    expect(await listed("PROPOSED")).toEqual({});
    expect(await listed("EXPIRED")).toEqual({ "past new": "EXPIRED", "past proposed": "EXPIRED" });
  });

  it("shows it as expired on its own page", async () => {
    expect(await eventRequestService.getById(venueId, ids["past new"]!, now)).toMatchObject({
      status: "EXPIRED",
    });
  });

  it("leaves it out of the unread count and the pipeline", async () => {
    expect(await eventRequestService.countNew(venueId, now)).toBe(1);
    expect(await eventRequestService.pipeline(venueId, now)).toMatchObject({
      newCount: 1,
      proposedCount: 0,
      acceptedCount: 1,
    });
  });
});
