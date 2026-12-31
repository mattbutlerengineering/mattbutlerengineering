import { describe, it, expect, vi } from "vitest";
import { phoneSearchForms } from "@mbe/types";
import { guestTextMatch, bookingNameMatch } from "./guest-search-text.js";
import type { Prisma } from "../generated/prisma/index.js";

/** A transaction-client stub whose `$queryRaw` resolves to the given rows. */
function txReturning(rows: { id: string }[]) {
  return { $queryRaw: vi.fn().mockResolvedValue(rows) } as unknown as Prisma.TransactionClient;
}

/** An `inVenue` that hands `work` a transaction whose raw query resolves to `rows`. */
function inVenueReturning(rows: { id: string }[]) {
  const tx = txReturning(rows);
  return <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) => work(tx);
}

describe("guestTextMatch", () => {
  it("returns null for empty or whitespace-only input, without querying", async () => {
    const inVenue = vi.fn();
    expect(await guestTextMatch("   ", "venue-1", inVenue)).toBeNull();
    expect(inVenue).not.toHaveBeenCalled();
  });

  it("matches name, folded name, email and phone for the typed text", async () => {
    const where = await guestTextMatch("José", "venue-1", inVenueReturning([]));
    expect(where?.OR).toEqual(
      expect.arrayContaining([
        { name: { contains: "José", mode: "insensitive" } },
        { name: { contains: "jose", mode: "insensitive" } },
        { email: { contains: "José", mode: "insensitive" } },
        { phone: { contains: "José" } },
      ])
    );
  });

  it("escapes LIKE wildcards in the typed text (#14570/#14762 class: unescaped % or _ matches anything)", async () => {
    const where = await guestTextMatch("50%_off", "venue-1", inVenueReturning([]));
    expect(where?.OR).toEqual(
      expect.arrayContaining([{ name: { contains: "50\\%\\_off", mode: "insensitive" } }])
    );
  });

  it("includes every old-format phone form from phoneSearchForms (#14563)", async () => {
    const typed = "07700900123";
    const forms = phoneSearchForms(typed);
    expect(forms.length).toBeGreaterThan(0);
    const where = await guestTextMatch(typed, "venue-1", inVenueReturning([]));
    for (const digits of forms) {
      expect(where?.OR).toEqual(expect.arrayContaining([{ phone: { contains: digits } }]));
    }
  });

  it("adds an id-in clause for accent-folded matches found by the raw query (#14570)", async () => {
    const where = await guestTextMatch(
      "jose",
      "venue-1",
      inVenueReturning([{ id: "guest-1" }, { id: "guest-2" }])
    );
    expect(where?.OR).toEqual(expect.arrayContaining([{ id: { in: ["guest-1", "guest-2"] } }]));
  });

  it("adds no id-in clause when the raw query finds no accent-folded match", async () => {
    const where = await guestTextMatch("jose", "venue-1", inVenueReturning([]));
    expect(where?.OR?.some((clause) => "id" in clause)).toBe(false);
  });
});

describe("bookingNameMatch", () => {
  it("matches the booking's guest name and its folded form, without an id-in clause, when venueId is unset", async () => {
    const tx = txReturning([]);
    const where = await bookingNameMatch(tx, "José", undefined, undefined);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(where.OR).toEqual(
      expect.arrayContaining([
        { guestName: { contains: "José", mode: "insensitive" } },
        { guestName: { contains: "jose", mode: "insensitive" } },
      ])
    );
    expect(where.OR?.some((clause) => "id" in clause)).toBe(false);
  });

  it("adds an id-in clause for accented booking names the raw query finds (#14762)", async () => {
    const tx = txReturning([{ id: "res-1" }]);
    const where = await bookingNameMatch(tx, "jose", "venue-1", undefined);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(where.OR).toEqual(expect.arrayContaining([{ id: { in: ["res-1"] } }]));
  });

  it("escapes LIKE wildcards in the typed booking name", async () => {
    const tx = txReturning([]);
    const where = await bookingNameMatch(tx, "50%_off", "venue-1", undefined);
    expect(where.OR).toEqual(
      expect.arrayContaining([{ guestName: { contains: "50\\%\\_off", mode: "insensitive" } }])
    );
  });
});
