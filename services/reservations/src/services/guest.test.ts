import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Prisma } from "../generated/prisma/index.js";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      venue: { findUnique: vi.fn().mockResolvedValue(null) },
      guest: {
        findMany: vi.fn(),
        findUnique: vi.fn(),
        findFirst: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
        count: vi.fn(),
      },
      $queryRaw: vi.fn(),
      $transaction: vi.fn(),
    },
  });
});

vi.mock("./guest-old-phone.js", () => ({
  findGuestIdByOldPhone: vi.fn().mockResolvedValue(null),
}));

import {
  classifyGuestSegment,
  REPEAT_VISIT_THRESHOLD,
  VIP_TAG,
  VIP_VISIT_THRESHOLD,
} from "@mbe/types";
import { guestService } from "./guest.js";
import { findGuestIdByOldPhone } from "./guest-old-phone.js";
import { prisma } from "./database.js";

const NOW = new Date("2026-05-01T12:00:00Z");
const LAST_VISIT = new Date("2026-04-15T19:00:00Z");
const LAST_NO_SHOW = new Date("2026-03-10T19:00:00Z");

function makePrismaGuest(overrides: Record<string, unknown> = {}) {
  return {
    id: "guest-1",
    venueId: "venue-1",
    email: "guest@example.com",
    phone: "+15551234567",
    name: "Jane Doe",
    notes: "Prefers booth seating",
    visitCount: 3,
    noShowCount: 0,
    lastNoShowAt: null,
    lifetimeSpend: { toString: () => "450.00" },
    lastVisit: LAST_VISIT,
    tags: ["vip", "regular"],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe("guestService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(findGuestIdByOldPhone).mockResolvedValue(null);
  });

  describe("list", () => {
    it("returns paginated guests", async () => {
      vi.mocked(prisma.guest.findMany).mockResolvedValueOnce([makePrismaGuest()] as never);
      vi.mocked(prisma.guest.count).mockResolvedValueOnce(1 as never);

      const result = await guestService.list("venue-1", 1, 10);

      expect(result.data).toHaveLength(1);
      const [guest] = result.data;
      if (!guest) throw new Error("expected a guest");
      expect(guest.name).toBe("Jane Doe");
      expect(guest.lifetimeSpend).toBe("450.00");
      expect(guest.lastVisit).toBe(LAST_VISIT.toISOString());
      expect(guest.tags).toEqual(["vip", "regular"]);
      expect(result.pagination.total).toBe(1);
    });

    it("reads noShowCount from guest record without querying reservations", async () => {
      vi.mocked(prisma.guest.findMany).mockResolvedValueOnce([
        makePrismaGuest({ noShowCount: 2, lastNoShowAt: LAST_NO_SHOW }),
      ] as never);
      vi.mocked(prisma.guest.count).mockResolvedValueOnce(1 as never);

      const result = await guestService.list("venue-1", 1, 10);

      const [guest] = result.data;
      if (!guest) throw new Error("expected a guest");
      expect(guest.noShowCount).toBe(2);
      // No reservation sub-queries should be fired
      expect((prisma as unknown as Record<string, unknown>).reservation).toBeUndefined();
    });

    it("handles null lifetimeSpend and lastVisit", async () => {
      vi.mocked(prisma.guest.findMany).mockResolvedValueOnce([
        makePrismaGuest({ lifetimeSpend: null, lastVisit: null }),
      ] as never);
      vi.mocked(prisma.guest.count).mockResolvedValueOnce(1 as never);

      const result = await guestService.list("venue-1", 1, 10);

      const [guest] = result.data;
      if (!guest) throw new Error("expected a guest");
      expect(guest.lifetimeSpend).toBeNull();
      expect(guest.lastVisit).toBeNull();
    });
  });

  describe("getById", () => {
    it("returns guest when found", async () => {
      vi.mocked(prisma.guest.findUnique).mockResolvedValueOnce(makePrismaGuest() as never);

      const result = await guestService.getById("guest-1");

      expect(result!.id).toBe("guest-1");
      expect(result!.email).toBe("guest@example.com");
    });

    it("returns noShowCount from guest record without querying reservations", async () => {
      vi.mocked(prisma.guest.findUnique).mockResolvedValueOnce(
        makePrismaGuest({ noShowCount: 3, lastNoShowAt: LAST_NO_SHOW }) as never
      );

      const result = await guestService.getById("guest-1");

      expect(result!.noShowCount).toBe(3);
      // Only one DB query — the guest lookup, no reservation sub-query
      expect(prisma.guest.findUnique).toHaveBeenCalledTimes(1);
      expect((prisma as unknown as Record<string, unknown>).reservation).toBeUndefined();
    });

    it("returns null when not found", async () => {
      vi.mocked(prisma.guest.findUnique).mockResolvedValueOnce(null as never);

      expect(await guestService.getById("missing")).toBeNull();
    });
  });

  describe("findByEmail", () => {
    it("finds guest by venue + email, case-insensitively", async () => {
      vi.mocked(prisma.guest.findFirst).mockResolvedValueOnce(makePrismaGuest() as never);

      const result = await guestService.findByEmail("venue-1", "guest@example.com");

      expect(result!.email).toBe("guest@example.com");
      expect(prisma.guest.findFirst).toHaveBeenCalledWith({
        where: { venueId: "venue-1", email: { equals: "guest@example.com", mode: "insensitive" } },
      });
    });

    it("matches a guest on file under a different email casing than the one looked up", async () => {
      vi.mocked(prisma.guest.findFirst).mockResolvedValueOnce(
        makePrismaGuest({ email: "Guest@Example.com" }) as never
      );

      const result = await guestService.findByEmail("venue-1", "guest@example.com");

      expect(result!.id).toBe("guest-1");
    });
  });

  describe("findByPhone", () => {
    it("finds guest by venue + phone compound key", async () => {
      vi.mocked(prisma.guest.findUnique).mockResolvedValueOnce(makePrismaGuest() as never);

      const result = await guestService.findByPhone("venue-1", "+15551234567");

      expect(result!.phone).toBe("+15551234567");
      expect(prisma.guest.findUnique).toHaveBeenCalledWith({
        where: { venueId_phone: { venueId: "venue-1", phone: "+15551234567" } },
      });
    });

    it("finds a guest whose phone was stored before phones were normalised (#14563)", async () => {
      vi.mocked(findGuestIdByOldPhone).mockResolvedValueOnce("regular");
      vi.mocked(prisma.guest.findUnique)
        .mockResolvedValueOnce(null as never)
        .mockResolvedValueOnce(
          makePrismaGuest({ id: "regular", phone: "+1 (555) 123-4567" }) as never
        );

      const result = await guestService.findByPhone("venue-1", "+1-555-123-4567");

      expect(result?.id).toBe("regular");
      expect(findGuestIdByOldPhone).toHaveBeenCalledWith("venue-1", "+15551234567", null);
    });

    it("prefers the normalised profile over an old-format one", async () => {
      vi.mocked(prisma.guest.findUnique).mockResolvedValueOnce(
        makePrismaGuest({ id: "current" }) as never
      );
      vi.mocked(findGuestIdByOldPhone).mockResolvedValueOnce("old");

      const result = await guestService.findByPhone("venue-1", "+15551234567");

      expect(result?.id).toBe("current");
    });
  });

  describe("findOrCreate", () => {
    // Inserting a guest with an email runs under the per-address lock (#15004).
    beforeEach(() => {
      vi.mocked(prisma.$transaction).mockImplementation(((fn: (client: unknown) => unknown) =>
        fn({
          guest: { findFirst: vi.fn().mockResolvedValue(null), create: prisma.guest.create },
          $executeRaw: vi.fn(),
          $executeRawUnsafe: vi.fn(),
        })) as never);
    });
    afterEach(() => {
      vi.mocked(prisma.$transaction).mockReset();
    });

    it("returns existing guest found by email without updates", async () => {
      const existing = makePrismaGuest();
      vi.mocked(prisma.guest.findFirst).mockResolvedValueOnce(existing as never);

      const result = await guestService.findOrCreate("venue-1", {
        email: "guest@example.com",
        name: "Jane Doe",
      });

      expect(result.id).toBe("guest-1");
      expect(prisma.guest.update).not.toHaveBeenCalled();
      expect(prisma.guest.create).not.toHaveBeenCalled();
    });

    it("matches an existing guest when the booked email differs only in case, instead of creating a duplicate", async () => {
      const existing = makePrismaGuest({ email: "Guest@Example.com" });
      vi.mocked(prisma.guest.findFirst).mockResolvedValueOnce(existing as never);
      // Same identity, different casing: the stored email is refreshed to what was just typed,
      // same as any other email change on a matched guest (buildGuestUpdateData).
      vi.mocked(prisma.guest.update).mockResolvedValueOnce(
        makePrismaGuest({ email: "guest@example.com" }) as never
      );

      const result = await guestService.findOrCreate("venue-1", {
        email: "guest@example.com",
        name: "Jane Doe",
      });

      expect(result.id).toBe("guest-1");
      expect(prisma.guest.create).not.toHaveBeenCalled();
    });

    it("keeps the matched guest's own name and phone (#14821)", async () => {
      const existing = makePrismaGuest({ name: "Bob", phone: "+10000000000" });
      vi.mocked(prisma.guest.findFirst).mockResolvedValueOnce(existing as never);

      const result = await guestService.findOrCreate("venue-1", {
        email: "guest@example.com",
        phone: "+19999999999",
        name: "Ana",
      });

      expect(result).toMatchObject({ name: "Bob", phone: "+10000000000" });
      expect(prisma.guest.update).not.toHaveBeenCalled();
    });

    it("updates phone on email-matched guest when phone differs", async () => {
      const existing = makePrismaGuest({ phone: "+10000000000" });
      vi.mocked(prisma.guest.findFirst).mockResolvedValueOnce(existing as never);
      const updated = makePrismaGuest({ phone: "+19999999999" });
      vi.mocked(prisma.guest.update).mockResolvedValueOnce(updated as never);

      const result = await guestService.findOrCreate("venue-1", {
        email: "guest@example.com",
        phone: "+19999999999",
        name: "Jane Doe",
      });

      expect(result.phone).toBe("+19999999999");
    });

    it("saves notes on a matched guest that has none", async () => {
      vi.mocked(prisma.guest.findFirst).mockResolvedValueOnce(
        makePrismaGuest({ notes: null }) as never
      );
      vi.mocked(prisma.guest.update).mockResolvedValueOnce(
        makePrismaGuest({ notes: "nut allergy" }) as never
      );

      await guestService.findOrCreate("venue-1", {
        email: "guest@example.com",
        name: "Jane Doe",
        notes: "nut allergy",
      });

      expect(prisma.guest.update).toHaveBeenCalledWith({
        where: { id: "guest-1" },
        data: expect.objectContaining({ notes: "nut allergy" }),
      });
    });

    it("appends notes to existing notes on a matched guest", async () => {
      vi.mocked(prisma.guest.findFirst).mockResolvedValueOnce(
        makePrismaGuest({ notes: "VIP" }) as never
      );
      vi.mocked(prisma.guest.update).mockResolvedValueOnce(
        makePrismaGuest({ notes: "VIP\nnut allergy" }) as never
      );

      await guestService.findOrCreate("venue-1", {
        email: "guest@example.com",
        name: "Jane Doe",
        notes: "nut allergy",
      });

      expect(prisma.guest.update).toHaveBeenCalledWith({
        where: { id: "guest-1" },
        data: expect.objectContaining({ notes: "VIP\nnut allergy" }),
      });
    });

    it("does not duplicate a note the matched guest already has", async () => {
      vi.mocked(prisma.guest.findFirst).mockResolvedValueOnce(
        makePrismaGuest({ notes: "VIP\nnut allergy" }) as never
      );

      await guestService.findOrCreate("venue-1", {
        email: "guest@example.com",
        name: "Jane Doe",
        notes: "nut allergy",
      });

      expect(prisma.guest.update).not.toHaveBeenCalled();
    });

    it("falls back to phone lookup when email not found", async () => {
      vi.mocked(prisma.guest.findFirst).mockResolvedValueOnce(null as never); // email lookup
      vi.mocked(prisma.guest.findUnique).mockResolvedValueOnce(makePrismaGuest() as never); // phone lookup
      // Phone-matched guest gets email updated since "new@example.com" differs from existing
      vi.mocked(prisma.guest.update).mockResolvedValueOnce(
        makePrismaGuest({ email: "new@example.com" }) as never
      );

      const result = await guestService.findOrCreate("venue-1", {
        email: "new@example.com",
        phone: "+15551234567",
        name: "Jane Doe",
      });

      expect(result.id).toBe("guest-1");
    });

    it("attaches to a profile stored with an old-format phone instead of forking (#14563)", async () => {
      vi.mocked(findGuestIdByOldPhone).mockResolvedValueOnce("regular");
      vi.mocked(prisma.guest.findUnique)
        .mockResolvedValueOnce(null as never)
        .mockResolvedValueOnce(
          makePrismaGuest({ id: "regular", phone: "(555) 123-4567" }) as never
        );
      vi.mocked(prisma.guest.update).mockResolvedValueOnce(
        makePrismaGuest({ id: "regular", phone: "5551234567" }) as never
      );

      const result = await guestService.findOrCreate("venue-1", {
        phone: "555-123-4567",
        name: "Test Guest",
      });

      expect(result.id).toBe("regular");
      expect(prisma.guest.create).not.toHaveBeenCalled();
    });

    it("creates new guest when neither email nor phone match", async () => {
      vi.mocked(prisma.guest.findFirst).mockResolvedValueOnce(null as never); // email lookup
      vi.mocked(prisma.guest.findUnique).mockResolvedValueOnce(null as never); // phone lookup
      vi.mocked(prisma.guest.create).mockResolvedValueOnce(
        makePrismaGuest({ id: "guest-new", email: "brand-new@test.com" }) as never
      );

      const result = await guestService.findOrCreate("venue-1", {
        email: "brand-new@test.com",
        phone: "+10000000000",
        name: "New Guest",
      });

      expect(result.id).toBe("guest-new");
      expect(prisma.guest.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          venueId: "venue-1",
          email: "brand-new@test.com",
          phone: "+10000000000",
          name: "New Guest",
        }),
      });
    });

    it("creates guest with name only (no email or phone)", async () => {
      vi.mocked(prisma.guest.create).mockResolvedValueOnce(
        makePrismaGuest({ email: null, phone: null }) as never
      );

      const result = await guestService.findOrCreate("venue-1", {
        name: "Walk-in Guest",
      });

      expect(result).not.toBeNull();
      expect(prisma.guest.create).toHaveBeenCalled();
    });

    it("recovers from a P2002 create race by re-reading and merging the winning guest", async () => {
      vi.mocked(prisma.guest.findFirst)
        .mockResolvedValueOnce(null as never)
        .mockResolvedValueOnce(makePrismaGuest({ id: "guest-raced", notes: "VIP" }) as never);
      vi.mocked(prisma.guest.findUnique).mockResolvedValueOnce(null as never);
      vi.mocked(prisma.guest.create).mockRejectedValueOnce({ code: "P2002" } as never);
      vi.mocked(prisma.guest.update).mockResolvedValueOnce(
        makePrismaGuest({ id: "guest-raced", notes: "VIP\nwindow seat" }) as never
      );

      const result = await guestService.findOrCreate("venue-1", {
        email: "guest@example.com",
        phone: "+15551234567",
        name: "Jane Doe",
        notes: "window seat",
      });

      expect(result.id).toBe("guest-raced");
      expect(result.notes).toBe("VIP\nwindow seat");
      expect(prisma.guest.update).toHaveBeenCalledWith({
        where: { id: "guest-raced" },
        data: expect.objectContaining({ notes: "VIP\nwindow seat" }),
      });
    });

    it("rethrows non-P2002 errors from create", async () => {
      vi.mocked(prisma.guest.findFirst).mockResolvedValueOnce(null as never);
      vi.mocked(prisma.guest.create).mockRejectedValueOnce(new Error("DB error") as never);

      await expect(
        guestService.findOrCreate("venue-1", {
          email: "new@example.com",
          name: "New Guest",
        })
      ).rejects.toThrow("DB error");
    });
  });

  describe("create", () => {
    it("creates guest with all fields", async () => {
      vi.mocked(prisma.$transaction).mockImplementationOnce(((fn: (client: unknown) => unknown) =>
        fn({ ...prisma, $executeRaw: vi.fn(), $executeRawUnsafe: vi.fn() })) as never);
      vi.mocked(prisma.guest.create).mockResolvedValueOnce(makePrismaGuest() as never);

      const result = await guestService.create({
        venueId: "venue-1",
        name: "Jane Doe",
        email: "guest@example.com",
        phone: "+15551234567",
        notes: "Prefers booth seating",
        tags: ["vip"],
      });

      expect(result.name).toBe("Jane Doe");
    });
  });

  describe("update", () => {
    it("updates specified fields", async () => {
      vi.mocked(prisma.guest.update).mockResolvedValueOnce(
        makePrismaGuest({ notes: "Updated notes" }) as never
      );

      const result = await guestService.update("guest-1", { notes: "Updated notes" });

      expect(result!.notes).toBe("Updated notes");
    });

    it("writes null through to clear email, phone and notes", async () => {
      vi.mocked(prisma.guest.update).mockResolvedValueOnce(makePrismaGuest() as never);

      await guestService.update("guest-1", { email: null, phone: null, notes: null });

      expect(prisma.guest.update).toHaveBeenCalledWith({
        where: { id: "guest-1" },
        data: { email: null, phone: null, notes: null },
      });
    });

    it("clears tags and dietary restrictions with a database null (#15769)", async () => {
      vi.mocked(prisma.guest.update).mockResolvedValueOnce(makePrismaGuest() as never);

      await guestService.update("guest-1", { tags: null, dietaryRestrictions: null });

      expect(prisma.guest.update).toHaveBeenCalledWith({
        where: { id: "guest-1" },
        data: { tags: Prisma.DbNull, dietaryRestrictions: Prisma.DbNull },
      });
    });

    it("returns null for P2025", async () => {
      vi.mocked(prisma.guest.update).mockRejectedValueOnce({ code: "P2025" } as never);

      expect(await guestService.update("missing", { name: "X" })).toBeNull();
    });

    it("re-throws non-P2025 errors", async () => {
      vi.mocked(prisma.guest.update).mockRejectedValueOnce(new Error("DB error") as never);

      await expect(guestService.update("g1", { name: "X" })).rejects.toThrow("DB error");
    });
  });

  describe("an email that differs only in capitals (#14998)", () => {
    function transaction(holder: unknown, currentEmail = "john@example.com") {
      const tx = {
        $executeRawUnsafe: vi.fn().mockResolvedValue(0),
        $executeRaw: vi.fn().mockResolvedValue(0),
        $queryRaw: vi
          .fn()
          .mockResolvedValue([{ venue_id: "venue-1", email: currentEmail, phone: null }]),
        guest: {
          findFirst: vi.fn().mockResolvedValue(holder),
          create: vi.fn().mockResolvedValue(makePrismaGuest()),
          update: vi.fn().mockResolvedValue(makePrismaGuest()),
        },
      };
      vi.mocked(prisma.$transaction).mockImplementationOnce(((fn: (client: unknown) => unknown) =>
        fn(tx)) as never);
      return tx;
    }
    /** The statements that took the per-address lock. */
    const lockKeys = (tx: ReturnType<typeof transaction>) =>
      tx.$executeRaw.mock.calls
        .filter(([sql]) => String(sql).includes("pg_advisory_xact_lock"))
        .map(([, key]) => key);

    it("is not created, checked under a lock on the lowercased address", async () => {
      const tx = transaction(makePrismaGuest());

      await expect(
        guestService.create({ venueId: "venue-1", name: "Ana", email: "Ana@Example.com" })
      ).rejects.toMatchObject({ code: "P2002" });

      expect(tx.guest.create).not.toHaveBeenCalled();
      expect(lockKeys(tx)).toEqual(["guest_email:venue-1:ana@example.com"]);
    });

    it("is created when no guest has the address", async () => {
      const tx = transaction(null);

      await guestService.create({ venueId: "venue-1", name: "Ana", email: "ana@example.com" });

      expect(tx.guest.create).toHaveBeenCalledTimes(1);
    });

    it("is not saved onto another guest", async () => {
      const tx = transaction(makePrismaGuest({ id: "guest-2" }));

      const result = await guestService.updateContactGuarded("guest-1", {
        email: "Ana@Example.com",
      });

      expect(result).toEqual({ kind: "email_taken" });
      expect(tx.guest.update).not.toHaveBeenCalled();
      expect(lockKeys(tx)).toEqual(["guest_email:venue-1:ana@example.com"]);
    });

    it("lets a guest with a case-variant twin recapitalise their own address", async () => {
      const tx = transaction(makePrismaGuest({ id: "guest-2" }));

      const result = await guestService.updateContactGuarded("guest-1", {
        email: "John@example.com",
      });

      expect(result.kind).toBe("ok");
      expect(tx.guest.update).toHaveBeenCalledTimes(1);
    });
  });

  describe("updateContactGuarded", () => {
    /** A transaction-client mock with the methods updateContactGuarded needs. */
    function makeTx(overrides: Record<string, unknown> = {}) {
      return {
        $executeRawUnsafe: vi.fn().mockResolvedValue(0),
        $executeRaw: vi.fn().mockResolvedValue(0),
        $queryRaw: vi
          .fn()
          .mockResolvedValue([{ email: "guest@example.com", phone: "+15551234567" }]),
        guest: { update: vi.fn().mockResolvedValue(makePrismaGuest()) },
        ...overrides,
      };
    }

    function useTxOnce(tx: unknown): void {
      vi.mocked(prisma.$transaction).mockImplementationOnce(((
        fn: (client: unknown) => Promise<unknown>
      ) => fn(tx)) as never);
    }

    it("skips the transaction entirely when the patch touches neither email nor phone", async () => {
      vi.mocked(prisma.guest.update).mockResolvedValueOnce(
        makePrismaGuest({ name: "New Name" }) as never
      );

      const result = await guestService.updateContactGuarded("guest-1", { name: "New Name" });

      expect(result).toEqual({ kind: "ok", guest: expect.objectContaining({ name: "New Name" }) });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    // The race this guards against (#11980 review): two concurrent patches each
    // clearing a different field, both reading the pre-change row outside a
    // lock, could each independently see the other field still populated and
    // both pass. Locking the row (FOR UPDATE) and re-reading inside the same
    // transaction that writes closes that window.
    it("locks and re-reads the row inside one transaction before deciding", async () => {
      const tx = makeTx({
        $queryRaw: vi.fn().mockResolvedValue([{ email: null, phone: "+15551234567" }]),
      });
      useTxOnce(tx);

      const result = await guestService.updateContactGuarded("guest-1", { phone: null });

      expect(result).toEqual({ kind: "no_contact" });
      expect(tx.guest.update).not.toHaveBeenCalled();
      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    });

    it("writes inside the same locked transaction when a contact method remains", async () => {
      const tx = makeTx({
        $queryRaw: vi
          .fn()
          .mockResolvedValue([{ email: "guest@example.com", phone: "+15551234567" }]),
        guest: { update: vi.fn().mockResolvedValue(makePrismaGuest({ phone: null })) },
      });
      useTxOnce(tx);

      const result = await guestService.updateContactGuarded("guest-1", { phone: null });

      expect(result.kind).toBe("ok");
      expect(tx.guest.update).toHaveBeenCalledWith({
        where: { id: "guest-1" },
        data: { phone: null },
      });
      // The un-transacted singleton must never be touched once a transaction opens.
      expect(prisma.guest.update).not.toHaveBeenCalled();
    });

    it("returns ok with a null guest when the row is gone by the time it locks", async () => {
      const tx = makeTx({ $queryRaw: vi.fn().mockResolvedValue([]) });
      useTxOnce(tx);

      const result = await guestService.updateContactGuarded("missing", { email: null });

      expect(result).toEqual({ kind: "ok", guest: null });
      expect(tx.guest.update).not.toHaveBeenCalled();
    });
  });

  describe("delete", () => {
    it("returns true on success", async () => {
      vi.mocked(prisma.guest.delete).mockResolvedValueOnce(undefined as never);

      expect(await guestService.delete("guest-1")).toBe(true);
    });

    it("returns false for P2025", async () => {
      vi.mocked(prisma.guest.delete).mockRejectedValueOnce({ code: "P2025" } as never);

      expect(await guestService.delete("missing")).toBe(false);
    });
  });

  describe("addNote", () => {
    function makeTx(overrides: Record<string, unknown> = {}) {
      return {
        $executeRawUnsafe: vi.fn().mockResolvedValue(0),
        $executeRaw: vi.fn().mockResolvedValue(0),
        $queryRaw: vi.fn().mockResolvedValue([{ staff_notes: [] }]),
        guest: { update: vi.fn().mockResolvedValue(makePrismaGuest()) },
        ...overrides,
      };
    }

    function useTxOnce(tx: unknown): void {
      vi.mocked(prisma.$transaction).mockImplementationOnce(((
        fn: (client: unknown) => Promise<unknown>
      ) => fn(tx)) as never);
    }

    it("locks the guest row (FOR UPDATE) inside a venue transaction and appends the note without using the un-transacted singleton", async () => {
      const existingNote = {
        text: "Prefers corner",
        createdBy: "u1",
        createdAt: "2026-05-01T10:00:00.000Z",
      };
      const tx = makeTx({
        $queryRaw: vi.fn().mockResolvedValue([{ staff_notes: [existingNote] }]),
        guest: {
          update: vi.fn().mockResolvedValue(
            makePrismaGuest({
              staffNotes: [
                existingNote,
                { text: "Shellfish allergy", createdBy: "u2", createdAt: NOW.toISOString() },
              ],
            })
          ),
        },
      });
      useTxOnce(tx);

      const result = await guestService.addNote("guest-1", "Shellfish allergy", "u2");

      expect(result).not.toBeNull();
      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(tx.guest.update).toHaveBeenCalledWith({
        where: { id: "guest-1" },
        data: {
          staffNotes: [
            existingNote,
            { text: "Shellfish allergy", createdBy: "u2", createdAt: expect.any(String) },
          ],
        },
      });
      expect(prisma.guest.findUnique).not.toHaveBeenCalled();
      expect(prisma.guest.update).not.toHaveBeenCalled();
    });

    it("returns null without updating when the guest row is missing at lock time", async () => {
      const tx = makeTx({ $queryRaw: vi.fn().mockResolvedValue([]) });
      useTxOnce(tx);

      expect(await guestService.addNote("missing", "Note", "u1")).toBeNull();
      expect(tx.guest.update).not.toHaveBeenCalled();
    });

    it("handles null staff_notes safely when appending the first note", async () => {
      const tx = makeTx({
        $queryRaw: vi.fn().mockResolvedValue([{ staff_notes: null }]),
        guest: {
          update: vi.fn().mockResolvedValue(
            makePrismaGuest({
              staffNotes: [{ text: "First note", createdBy: "u1", createdAt: NOW.toISOString() }],
            })
          ),
        },
      });
      useTxOnce(tx);

      await guestService.addNote("guest-1", "First note", "u1");

      expect(tx.guest.update).toHaveBeenCalledWith({
        where: { id: "guest-1" },
        data: {
          staffNotes: [{ text: "First note", createdBy: "u1", createdAt: expect.any(String) }],
        },
      });
    });
  });

  describe("recordNoShow", () => {
    it("increments noShowCount and sets lastNoShowAt on the guest record", async () => {
      const noShowDate = new Date("2026-05-15T19:00:00Z");
      vi.mocked(prisma.guest.update)
        .mockResolvedValueOnce(makePrismaGuest({ noShowCount: 1 }) as never)
        .mockResolvedValueOnce(
          makePrismaGuest({ noShowCount: 1, lastNoShowAt: noShowDate }) as never
        );

      const result = await guestService.recordNoShow("guest-1", noShowDate);

      expect(result!.noShowCount).toBe(1);
      expect(prisma.guest.update).toHaveBeenCalledWith({
        where: { id: "guest-1" },
        data: { noShowCount: { increment: 1 } },
      });
      expect(prisma.guest.update).toHaveBeenCalledWith({
        where: { id: "guest-1" },
        data: { lastNoShowAt: noShowDate },
      });
    });

    it("returns null for P2025", async () => {
      vi.mocked(prisma.guest.update).mockRejectedValueOnce({ code: "P2025" } as never);

      expect(await guestService.recordNoShow("missing", new Date())).toBeNull();
    });
  });

  // The mock guest was last here on 15 April and last failed to show on 10 March.
  describe("a booking closed late (#14375)", () => {
    afterEach(() => {
      vi.mocked(prisma.guest.update).mockReset();
    });

    const applyUpdates = () => {
      let row = makePrismaGuest({ lastNoShowAt: LAST_NO_SHOW });
      vi.mocked(prisma.guest.update).mockImplementation((({ data }: { data: object }) => {
        const dates = Object.entries(data).filter(([, value]) => value instanceof Date);
        row = { ...row, ...Object.fromEntries(dates) };
        return Promise.resolve(row);
      }) as never);
    };

    it("moves the last visit forward, never back", async () => {
      applyUpdates();
      const old = await guestService.recordVisit("guest-1", new Date("2026-04-08T19:00:00Z"));
      expect(old!.lastVisit).toBe(LAST_VISIT.toISOString());
      const recent = await guestService.recordVisit("guest-1", new Date("2026-04-20T19:00:00Z"));
      expect(recent!.lastVisit).toBe("2026-04-20T19:00:00.000Z");
    });

    it("moves the last no-show forward, never back", async () => {
      applyUpdates();
      const old = await guestService.recordNoShow("guest-1", new Date("2025-04-08T19:00:00Z"));
      expect(old!.lastNoShowAt).toBe(LAST_NO_SHOW.toISOString());
      const recent = await guestService.recordNoShow("guest-1", new Date("2026-04-20T19:00:00Z"));
      expect(recent!.lastNoShowAt).toBe("2026-04-20T19:00:00.000Z");
    });
  });

  describe("recordVisit", () => {
    it("increments visitCount and sets lastVisit", async () => {
      const visitDate = new Date("2026-05-01T20:00:00Z");
      vi.mocked(prisma.guest.update)
        .mockResolvedValueOnce(makePrismaGuest({ visitCount: 4 }) as never)
        .mockResolvedValueOnce(makePrismaGuest({ visitCount: 4, lastVisit: visitDate }) as never);

      const result = await guestService.recordVisit("guest-1", visitDate);

      expect(result!.visitCount).toBe(4);
      expect(prisma.guest.update).toHaveBeenCalledWith({
        where: { id: "guest-1" },
        data: { visitCount: { increment: 1 } },
      });
      expect(prisma.guest.update).toHaveBeenCalledWith({
        where: { id: "guest-1" },
        data: { lastVisit: visitDate },
      });
    });

    it("increments lifetimeSpend when spendAmount provided", async () => {
      const visitDate = new Date("2026-05-01T20:00:00Z");
      vi.mocked(prisma.guest.update).mockResolvedValueOnce(
        makePrismaGuest({ lastVisit: visitDate }) as never
      );

      await guestService.recordVisit("guest-1", visitDate, 150.5);

      expect(prisma.guest.update).toHaveBeenCalledWith({
        where: { id: "guest-1" },
        data: expect.objectContaining({
          lifetimeSpend: { increment: 150.5 },
        }),
      });
    });

    it("does not include lifetimeSpend when spendAmount is undefined", async () => {
      const visitDate = new Date("2026-05-01T20:00:00Z");
      vi.mocked(prisma.guest.update).mockResolvedValueOnce(
        makePrismaGuest({ lastVisit: visitDate }) as never
      );

      await guestService.recordVisit("guest-1", visitDate);

      const updateCall = vi.mocked(prisma.guest.update).mock.calls[0]?.[0];
      if (!updateCall) throw new Error("expected a guest.update call");
      const callData = updateCall.data as Record<string, unknown>;
      expect(callData).not.toHaveProperty("lifetimeSpend");
    });

    it("returns null for P2025", async () => {
      vi.mocked(prisma.guest.update).mockRejectedValueOnce({ code: "P2025" } as never);

      expect(await guestService.recordVisit("missing", new Date())).toBeNull();
    });
  });

  describe("search", () => {
    beforeEach(() => {
      // The accented-name lookup; guest-search.integration.test.ts covers it.
      vi.mocked(prisma.$transaction).mockImplementation((async (
        work: (tx: unknown) => Promise<unknown>
      ) =>
        work({
          $executeRaw: vi.fn(),
          $executeRawUnsafe: vi.fn(),
          $queryRaw: vi.fn(async () => []),
        })) as never);
    });

    it("lists guests who have visited first, so the result cap never drops them", async () => {
      vi.mocked(prisma.guest.findMany).mockResolvedValueOnce([]);
      vi.mocked(prisma.guest.count).mockResolvedValueOnce(0);

      await guestService.search({ venueId: "venue-1", query: "mar" });

      expect(prisma.guest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [{ lastVisit: { sort: "desc", nulls: "last" } }, { name: "asc" }],
        })
      );
    });

    it("searches by query across name, email, phone", async () => {
      vi.mocked(prisma.guest.findMany).mockResolvedValueOnce([makePrismaGuest()] as never);
      vi.mocked(prisma.guest.count).mockResolvedValueOnce(1 as never);

      const result = await guestService.search({
        venueId: "venue-1",
        query: "jane",
      });

      expect(result.data).toHaveLength(1);
      const findManyCall = vi.mocked(prisma.guest.findMany).mock.calls[0]?.[0] as
        { where: { AND?: unknown[] } } | undefined;
      if (!findManyCall) throw new Error("expected a guest.findMany call");
      expect(findManyCall.where.AND).toBeDefined();
    });

    it("filters by tags", async () => {
      vi.mocked(prisma.guest.findMany).mockResolvedValueOnce([] as never);
      vi.mocked(prisma.guest.count).mockResolvedValueOnce(0 as never);

      await guestService.search({
        venueId: "venue-1",
        tags: ["vip"],
      });

      expect(prisma.guest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tags: { array_contains: ["vip"] },
          }),
        })
      );
    });

    it("filters by hasNotVisitedInDays", async () => {
      vi.mocked(prisma.guest.findMany).mockResolvedValueOnce([] as never);
      vi.mocked(prisma.guest.count).mockResolvedValueOnce(0 as never);

      await guestService.search({
        venueId: "venue-1",
        hasNotVisitedInDays: 30,
      });

      const findManyCall = vi.mocked(prisma.guest.findMany).mock.calls[0]?.[0] as
        { where: { AND?: unknown[] } } | undefined;
      if (!findManyCall) throw new Error("expected a guest.findMany call");
      expect(findManyCall.where.AND).toBeDefined();
    });

    it("filters by minVisitCount and maxVisitCount", async () => {
      vi.mocked(prisma.guest.findMany).mockResolvedValueOnce([] as never);
      vi.mocked(prisma.guest.count).mockResolvedValueOnce(0 as never);

      await guestService.search({
        venueId: "venue-1",
        minVisitCount: 2,
        maxVisitCount: 10,
      });

      expect(prisma.guest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            visitCount: { gte: 2, lte: 10 },
          }),
        })
      );
    });

    it("limits results to 50", async () => {
      vi.mocked(prisma.guest.findMany).mockResolvedValueOnce([] as never);
      vi.mocked(prisma.guest.count).mockResolvedValueOnce(0 as never);

      await guestService.search({ venueId: "venue-1" });

      expect(prisma.guest.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 50 }));
    });
  });

  describe("getSegments", () => {
    const order: string[] = [];
    let txQueryRaw: ReturnType<typeof vi.fn>;
    let txExecuteRaw: ReturnType<typeof vi.fn>;

    /** Mirrors a real interactive transaction: the callback receives a tx; calls are recorded in order. */
    function mockCounts(vip: number, fresh: number) {
      order.length = 0;
      txQueryRaw = vi.fn(async () => {
        order.push("queryRaw");
        return [{ vip, fresh }];
      });
      txExecuteRaw = vi.fn(async () => {
        order.push("setVenueContext");
        return 0;
      });
      vi.mocked(prisma.$transaction).mockImplementation((async (fn: (tx: unknown) => unknown) =>
        fn({
          $queryRaw: txQueryRaw,
          $executeRaw: txExecuteRaw,
          $executeRawUnsafe: txExecuteRaw,
        })) as never);
    }

    it("returns all six segment categories with the shared VIP/New counts", async () => {
      vi.mocked(prisma.guest.count)
        .mockResolvedValueOnce(100 as never) // total
        .mockResolvedValueOnce(30 as never) // recent
        .mockResolvedValueOnce(20 as never) // at risk
        .mockResolvedValueOnce(15 as never); // lapsed
      mockCounts(10, 25);

      const segments = await guestService.getSegments("venue-1");

      expect(segments.map((s) => [s.name, s.count])).toEqual([
        ["All Guests", 100],
        ["VIP", 10],
        ["Recent", 30],
        ["At Risk", 20],
        ["Lapsed", 15],
        ["New", 25],
      ]);
    });

    it("all prisma segment count queries include venueId for index utilisation", async () => {
      vi.mocked(prisma.guest.count).mockResolvedValue(0 as never);
      mockCounts(0, 0);

      await guestService.getSegments("venue-1");

      const calls = vi.mocked(prisma.guest.count).mock.calls;
      expect(calls).toHaveLength(4);
      for (const [args] of calls) {
        expect((args as { where: { venueId: string } }).where.venueId).toBe("venue-1");
      }
    });

    it("VIP/New are counted in SQL from the shared thresholds and the vip tag, scoped to the venue", async () => {
      vi.mocked(prisma.guest.count).mockResolvedValue(0 as never);
      mockCounts(0, 0);

      await guestService.getSegments("venue-1");

      const [strings, ...values] = txQueryRaw.mock.calls[0] as unknown as [
        TemplateStringsArray,
        ...unknown[],
      ];
      const sql = strings.join("?");
      expect(sql).toContain("jsonb_array_elements_text");
      expect(sql).toContain("venue_id");
      expect(values).toEqual(
        expect.arrayContaining([VIP_VISIT_THRESHOLD, REPEAT_VISIT_THRESHOLD, VIP_TAG, "venue-1"])
      );
    });

    it("sets the venue RLS context in the same transaction before the raw count (guests is FORCE RLS)", async () => {
      vi.mocked(prisma.guest.count).mockResolvedValue(0 as never);
      mockCounts(2, 5);

      const segments = await guestService.getSegments("venue-1");

      expect(prisma.$queryRaw).not.toHaveBeenCalled();
      expect(order.at(-1)).toBe("queryRaw");
      expect(order.length).toBeGreaterThan(1);
      expect(order.slice(0, -1).every((c) => c === "setVenueContext")).toBe(true);
      expect(segments.find((x) => x.name === "VIP")?.count).toBe(2);
    });

    it("a 7-visit untagged guest is Repeat, so neither VIP nor New (shared predicate)", () => {
      expect(classifyGuestSegment(7, null)).toBe("Repeat");
      expect(classifyGuestSegment(2, ["vip"])).toBe("VIP");
    });
  });
});
