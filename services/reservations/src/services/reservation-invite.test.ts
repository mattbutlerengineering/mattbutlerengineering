import { describe, it, expect, vi, beforeEach } from "vitest";

const { rows, rsvpRows, reservation } = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  rsvpRows: [] as Array<Record<string, unknown>>,
  reservation: { current: null as Record<string, unknown> | null },
}));

/** Replies matching a `where` that names either one invite or a relation filter on the invite. */
function matchingRsvps(where: Record<string, unknown>) {
  const invite = where.invite as { reservationId: string; revokedAt: null } | undefined;
  const inviteIds = invite
    ? rows
        .filter((r) => r.reservationId === invite.reservationId && r.revokedAt === invite.revokedAt)
        .map((r) => r.id)
    : [where.inviteId];
  const { not } = (where.id ?? {}) as { not?: string };
  return rsvpRows.filter(
    (r) =>
      inviteIds.includes(r.inviteId) &&
      (!where.status || r.status === where.status) &&
      (typeof where.id !== "string" || r.id === where.id) &&
      (not === undefined || r.id !== not)
  );
}

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      reservation: { findFirst: vi.fn(async () => reservation.current) },
      reservationRsvp: {
        findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) =>
          matchingRsvps(where).map((r) => ({ ...r }))
        ),
        count: vi.fn(
          async ({ where }: { where: Record<string, unknown> }) => matchingRsvps(where).length
        ),
        findFirst: vi.fn(
          async ({ where }: { where: Record<string, unknown> }) => matchingRsvps(where)[0] ?? null
        ),
        update: vi.fn(
          async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) =>
            Object.assign(
              rsvpRows.find((r) => r.id === where.id)!,
              data
            )
        ),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const row = { id: `rsvp-${rsvpRows.length + 1}`, createdAt: new Date(), ...data };
          rsvpRows.push(row);
          return { ...row };
        }),
      },
      reservationInvite: {
        findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
          const hit = rows.find(
            (r) =>
              (where.reservationId === undefined || r.reservationId === where.reservationId) &&
              (where.tokenHash === undefined || r.tokenHash === where.tokenHash) &&
              (where.revokedAt !== null || r.revokedAt === null)
          );
          return hit ? { ...hit } : null;
        }),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const row = { id: `inv-${rows.length + 1}`, revokedAt: null, ...data };
          rows.push(row);
          return { ...row };
        }),
        updateMany: vi.fn(
          async ({
            where,
            data,
          }: {
            where: Record<string, unknown>;
            data: Record<string, unknown>;
          }) => {
            let count = 0;
            for (const r of rows) {
              if (r.reservationId === where.reservationId && r.revokedAt === null) {
                Object.assign(r, data);
                count += 1;
              }
            }
            return { count };
          }
        ),
      },
    },
  });
});

import {
  createInvite,
  findLiveInviteByToken,
  revokeInvitesForReservation,
  hashInviteToken,
  getInvitePublicView,
  addInviteRsvp,
} from "./reservation-invite.js";

beforeEach(() => {
  rows.length = 0;
  rsvpRows.length = 0;
  reservation.current = {
    startTime: new Date("2026-07-10T22:00:00Z"),
    endTime: new Date("2026-07-10T23:30:00Z"),
    partySize: 4,
    status: "CONFIRMED",
    guestEmail: "jane@example.com",
    venue: { name: "The Oak Table", slug: "oak", ianaTimezone: "America/New_York" },
  };
});

describe("reservation invite", () => {
  it("issues a token of >=128 bits and stores only its hash", async () => {
    const { token } = await createInvite({ venueId: "v1", reservationId: "r1" });
    const secret = token.slice(token.indexOf(".") + 1);
    expect(Buffer.from(secret, "base64url").length).toBeGreaterThanOrEqual(16);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).toBe(hashInviteToken(token));
    expect(JSON.stringify(rows[0])).not.toContain(secret);
  });

  it("does not use the manage-token shape (no email, no signature)", async () => {
    const { token } = await createInvite({ venueId: "v1", reservationId: "r1" });
    expect(token).not.toContain("@");
    expect(token).not.toContain(":");
  });

  it("finds a live invite by token, and rejects a wrong token", async () => {
    const { token } = await createInvite({ venueId: "v1", reservationId: "r1" });
    const found = await findLiveInviteByToken(token);
    expect(found).toMatchObject({ reservationId: "r1", venueId: "v1" });
    expect(await findLiveInviteByToken(`${token}x`)).toBeNull();
    expect(await findLiveInviteByToken("garbage")).toBeNull();
  });

  it("revokes invites for a cancelled reservation", async () => {
    const { token } = await createInvite({ venueId: "v1", reservationId: "r1" });
    await revokeInvitesForReservation({ venueId: "v1", reservationId: "r1" });
    expect(rows[0]!.revokedAt).toBeInstanceOf(Date);
    expect(await findLiveInviteByToken(token)).toBeNull();
  });

  describe("getInvitePublicView", () => {
    const now = new Date("2026-07-10T20:00:00Z");

    it("returns the allow-listed view in the venue's local date and time", async () => {
      const { token } = await createInvite({ venueId: "v1", reservationId: "r1" });
      expect(await getInvitePublicView(token, now)).toEqual({
        kind: "ok",
        view: {
          venue: { name: "The Oak Table", slug: "oak" },
          date: "2026-07-10",
          time: "18:00",
          durationMinutes: 90,
          partySize: 4,
          rsvps: [],
          status: "CONFIRMED",
        },
      });
    });

    it("says where the venue is when it has saved its address (#15152)", async () => {
      const address = {
        line1: "1 Market St",
        city: "Portland",
        region: "OR",
        postalCode: "97201",
        country: "US",
      };
      const venue = reservation.current!.venue as { settings?: unknown };
      venue.settings = { profile: { address }, tonightNote: "Side door" };
      const { token } = await createInvite({ venueId: "v1", reservationId: "r1" });
      const found = await getInvitePublicView(token, now);
      expect(found.kind === "ok" && found.view.venue).toEqual({
        name: "The Oak Table",
        slug: "oak",
        address,
      });
    });

    it("is missing for unknown or malformed tokens", async () => {
      expect(await getInvitePublicView("v1.nope", now)).toEqual({ kind: "missing" });
      expect(await getInvitePublicView("garbage", now)).toEqual({ kind: "missing" });
    });

    it("is gone once revoked, cancelled or past", async () => {
      const { token } = await createInvite({ venueId: "v1", reservationId: "r1" });
      expect((await getInvitePublicView(token, new Date("2026-07-11T00:00:00Z"))).kind).toBe(
        "gone"
      );
      reservation.current!.status = "CANCELLED";
      expect((await getInvitePublicView(token, now)).kind).toBe("gone");
      reservation.current!.status = "CONFIRMED";
      await revokeInvitesForReservation({ venueId: "v1", reservationId: "r1" });
      expect((await getInvitePublicView(token, now)).kind).toBe("gone");
    });

    it.each(["NO_SHOW", "COMPLETED"])(
      "is gone when reservation status is %s before endTime",
      async (resStatus) => {
        const { token } = await createInvite({ venueId: "v1", reservationId: "r1" });
        reservation.current!.status = resStatus;
        expect((await getInvitePublicView(token, now)).kind).toBe("gone");
      }
    );
  });

  describe("addInviteRsvp", () => {
    const now = new Date("2026-07-10T20:00:00Z");

    it("stores a first-name-only RSVP and the public view reflects it", async () => {
      const { token } = await createInvite({ venueId: "v1", reservationId: "r1" });
      const res = await addInviteRsvp(token, { firstName: "Sam", status: "IN" }, now);
      expect(res).toEqual({ kind: "ok", replyId: rsvpRows[0]!.id });
      expect(rsvpRows).toHaveLength(1);
      expect(Object.keys(rsvpRows[0]!).sort()).toEqual(
        ["createdAt", "firstName", "id", "inviteId", "status", "venueId"].sort()
      );
      const view = await getInvitePublicView(token, now);
      expect(view.kind === "ok" && view.view.rsvps).toEqual([{ firstName: "Sam", status: "IN" }]);
    });

    it("caps RSVPs at partySize + 2", async () => {
      const { token } = await createInvite({ venueId: "v1", reservationId: "r1" });
      for (let i = 0; i < 6; i += 1) {
        expect(await addInviteRsvp(token, { firstName: `G${i}`, status: "IN" }, now)).toMatchObject(
          {
            kind: "ok",
          }
        );
      }
      expect(await addInviteRsvp(token, { firstName: "Late", status: "IN" }, now)).toEqual({
        kind: "full",
      });
      expect(rsvpRows).toHaveLength(6);
    });

    describe("a changed answer (#14679)", () => {
      const reply = async (
        token: string,
        firstName: string,
        status: "IN" | "OUT",
        replyId?: string
      ) => {
        const result = await addInviteRsvp(token, { firstName, status, replyId }, now);
        if (result.kind !== "ok") throw new Error(result.kind);
        return result.replyId;
      };

      it("replaces the earlier reply", async () => {
        const { token } = await createInvite({ venueId: "v1", reservationId: "r1" });
        const id = await reply(token, "Ana", "IN");
        expect(await reply(token, "Ana", "OUT", id)).toBe(id);
        const view = await getInvitePublicView(token, now);
        expect(view.kind === "ok" && view.view.rsvps).toEqual([
          { firstName: "Ana", status: "OUT" },
        ]);
      });

      it("takes no second place when a full party's guest says so again", async () => {
        const { token } = await createInvite({ venueId: "v1", reservationId: "r1" });
        const id = await reply(token, "Ana", "IN");
        for (let i = 0; i < 5; i += 1) await reply(token, `G${i}`, "IN");
        expect(await reply(token, "Ana", "IN", id)).toBe(id);
        expect(rsvpRows).toHaveLength(6);
      });

      it("never touches another booking's reply", async () => {
        const mine = await createInvite({ venueId: "v1", reservationId: "r1" });
        const other = await createInvite({ venueId: "v1", reservationId: "r2" });
        const theirs = await reply(other.token, "Alex", "IN");
        expect(await reply(mine.token, "Ana", "OUT", theirs)).not.toBe(theirs);
        expect(rsvpRows.find((r) => r.id === theirs)).toMatchObject({
          firstName: "Alex",
          status: "IN",
        });
      });
    });

    it("keeps places for people who are coming when others can't make it (#14266)", async () => {
      const { token } = await createInvite({ venueId: "v1", reservationId: "r1" });
      for (let i = 0; i < 8; i += 1) {
        expect(
          await addInviteRsvp(token, { firstName: `G${i}`, status: "OUT" }, now)
        ).toMatchObject({
          kind: "ok",
        });
      }
      expect(await addInviteRsvp(token, { firstName: "Sam", status: "IN" }, now)).toMatchObject({
        kind: "ok",
      });
    });

    it("is missing for unknown tokens and gone when revoked, cancelled or past", async () => {
      expect(await addInviteRsvp("v1.nope", { firstName: "A", status: "IN" }, now)).toEqual({
        kind: "missing",
      });
      const { token } = await createInvite({ venueId: "v1", reservationId: "r1" });
      const later = new Date("2026-07-11T00:00:00Z");
      expect((await addInviteRsvp(token, { firstName: "A", status: "IN" }, later)).kind).toBe(
        "gone"
      );
      reservation.current!.status = "CANCELLED";
      expect((await addInviteRsvp(token, { firstName: "A", status: "IN" }, now)).kind).toBe("gone");
      expect(rsvpRows).toHaveLength(0);
    });

    it.each(["NO_SHOW", "COMPLETED"])(
      "is gone and stores no RSVP when reservation status is %s before endTime",
      async (resStatus) => {
        const { token } = await createInvite({ venueId: "v1", reservationId: "r1" });
        reservation.current!.status = resStatus;
        expect((await addInviteRsvp(token, { firstName: "A", status: "IN" }, now)).kind).toBe(
          "gone"
        );
        expect(rsvpRows).toHaveLength(0);
      }
    );
  });

  describe("two links for one booking (#14649)", () => {
    const now = new Date("2026-07-10T20:00:00Z");
    const share = () => createInvite({ venueId: "v1", reservationId: "r1" });

    it("shows the replies given on the other link", async () => {
      const first = await share();
      const second = await share();
      await addInviteRsvp(first.token, { firstName: "Sam", status: "IN" }, now);
      const view = await getInvitePublicView(second.token, now);
      expect(view.kind === "ok" && view.view.rsvps).toEqual([{ firstName: "Sam", status: "IN" }]);
    });

    it("shares one places limit between them", async () => {
      const first = await share();
      const second = await share();
      for (let i = 0; i < 6; i += 1) {
        await addInviteRsvp(first.token, { firstName: `G${i}`, status: "IN" }, now);
      }
      expect(await addInviteRsvp(second.token, { firstName: "Late", status: "IN" }, now)).toEqual({
        kind: "full",
      });
    });

    it("leaves out another booking's replies", async () => {
      const mine = await share();
      const other = await createInvite({ venueId: "v1", reservationId: "r2" });
      await addInviteRsvp(other.token, { firstName: "Alex", status: "IN" }, now);
      const view = await getInvitePublicView(mine.token, now);
      expect(view.kind === "ok" && view.view.rsvps).toEqual([]);
    });

    it("leaves out replies given on a revoked link", async () => {
      const first = await share();
      await addInviteRsvp(first.token, { firstName: "Sam", status: "IN" }, now);
      await revokeInvitesForReservation({ venueId: "v1", reservationId: "r1" });
      const second = await share();
      const view = await getInvitePublicView(second.token, now);
      expect(view.kind === "ok" && view.view.rsvps).toEqual([]);
    });
  });
});
