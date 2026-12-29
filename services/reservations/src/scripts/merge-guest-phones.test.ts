import { afterEach, describe, expect, it, vi } from "vitest";
import { Prisma, type PrismaClient } from "../generated/prisma/index.js";

vi.mock("../services/database.js", () => ({ db: { prisma: {} } }));
vi.mock("../services/lapsed-guest-cron.js", () => ({
  getAllVenueIds: vi.fn(async () => ["venue-1"]),
}));

const { mergeGuestPhones } = await import("./merge-guest-phones.js");

/**
 * What a real database cannot easily stage: rows that change between the scan and the merge, and a
 * single failing merge. The real writes are proven in `merge-guest-phones.integration.test.ts`.
 */

const row = (id: string, phone: string, over: Record<string, unknown> = {}) => ({
  id,
  venueId: "venue-1",
  name: "Ana Ruiz",
  phone,
  email: null,
  notes: null,
  visitCount: 0,
  noShowCount: 0,
  lastNoShowAt: null,
  lastVisit: null,
  lifetimeSpend: null as Prisma.Decimal | null,
  tags: null,
  dietaryRestrictions: null,
  staffNotes: null,
  communicationPreference: "both",
  stripeCustomerId: null,
  unsubscribed: false,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  memberships: [],
  guestAgentTokens: [] as Array<{ revokedAt: Date | null; expiresAt: Date | null }>,
  ...over,
});

type Row = ReturnType<typeof row>;

/** `scanned` is what the scan sees; `locked` is what the merge sees once it holds the rows. */
function fakeClient(scanned: Row[], locked: Row[] = scanned, winBacks: unknown[] = []) {
  const tx = {
    $executeRaw: vi.fn(async () => 0),
    $executeRawUnsafe: vi.fn(async () => 0),
    $queryRaw: vi.fn(async () => []),
    venue: { findUnique: vi.fn().mockResolvedValue(null) },
    guest: {
      findMany: vi.fn(async ({ where }: { where: { id?: { in: string[] } } }) =>
        where.id ? locked.filter((guest) => where.id?.in.includes(guest.id)) : scanned
      ),
      update: vi.fn(async () => ({})),
      deleteMany: vi.fn(async () => ({})),
    },
    guestMembership: { updateMany: vi.fn(async () => ({})) },
    guestAgentToken: { updateMany: vi.fn(async () => ({})) },
    guestWinBack: { findMany: vi.fn(async () => winBacks), update: vi.fn(async () => ({})) },
  };
  const client = {
    $transaction: (work: (client: typeof tx) => unknown) => work(tx),
  } as unknown as PrismaClient;
  return { tx, client };
}

const pair = () => [row("a", "+15551234567", { visitCount: 2 }), row("b", "+1 555 123 4567")];

describe("mergeGuestPhones", () => {
  afterEach(() => vi.clearAllMocks());

  it("locks the profiles before it reads and merges them", async () => {
    const { tx, client } = fakeClient(pair());
    await mergeGuestPhones(client, { apply: true });
    const [lock] = tx.$queryRaw.mock.invocationCallOrder;
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(lock).toBeLessThan(tx.guest.findMany.mock.invocationCallOrder[1]!);
    expect(tx.guest.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["b"] } } });
  });

  it("writes nothing on a dry run", async () => {
    const { tx, client } = fakeClient(pair());
    const report = await mergeGuestPhones(client, { apply: false });
    expect(report.merged).toEqual([{ venueId: "venue-1", survivorId: "a", absorbedIds: ["b"] }]);
    expect(tx.guest.update).not.toHaveBeenCalled();
    expect(tx.guest.deleteMany).not.toHaveBeenCalled();
  });

  it("leaves out a profile whose phone was edited after the scan", async () => {
    const [a, b] = pair();
    const { tx, client } = fakeClient([a!, b!], [a!, { ...b!, phone: "+15550001111" }]);
    const report = await mergeGuestPhones(client, { apply: true });
    expect(report).toMatchObject({ merged: [], rewritten: 0, failed: [] });
    expect(tx.guest.deleteMany).not.toHaveBeenCalled();
  });

  it("reports one failed merge by code alone and still does the rest", async () => {
    const { tx, client } = fakeClient([...pair(), row("c", "(555) 987-6543")]);
    tx.guest.deleteMany.mockRejectedValueOnce(
      Object.assign(new Error("Key (phone)=(+15551234567) exists"), { code: "P2002" })
    );
    const report = await mergeGuestPhones(client, { apply: true });
    expect(report.failed).toEqual([{ venueId: "venue-1", guestIds: ["a", "b"], code: "P2002" }]);
    expect(report).toMatchObject({ merged: [], rewritten: 1 });
    expect(JSON.stringify(report)).not.toContain("555");
  });

  it("holds back a live agent token but not an expired one", async () => {
    const withToken = (expiresAt: Date | null) => {
      const [a, b] = pair();
      return fakeClient([a!, { ...b!, guestAgentTokens: [{ revokedAt: null, expiresAt }] }]);
    };
    const live = await mergeGuestPhones(withToken(null).client, { apply: true });
    expect(live.review).toMatchObject([{ reasons: ["agent_token"] }]);
    const past = new Date("2020-01-01T00:00:00Z");
    const expired = await mergeGuestPhones(withToken(past).client, { apply: true });
    expect(expired).toMatchObject({ review: [], merged: [{ survivorId: "a" }] });
  });

  it("copies the newest win-back claim onto the kept profile's own row", async () => {
    const claimedAt = new Date("2026-05-01T00:00:00Z");
    const { tx, client } = fakeClient(pair(), undefined, [
      { id: "wb-b", guestId: "b", claimedAt, sentAt: claimedAt },
      { id: "wb-a", guestId: "a", claimedAt: null, sentAt: null },
    ]);
    await mergeGuestPhones(client, { apply: true });
    expect(tx.guestWinBack.update).toHaveBeenCalledWith({
      where: { id: "wb-a" },
      data: { claimedAt, sentAt: claimedAt },
    });
  });

  it("adds spend up in exact cents", async () => {
    const [a, b] = pair();
    const { tx, client } = fakeClient([
      { ...a!, lifetimeSpend: new Prisma.Decimal("0.10") },
      { ...b!, lifetimeSpend: new Prisma.Decimal("0.20") },
    ]);
    await mergeGuestPhones(client, { apply: true });
    const [[{ data }]] = tx.guest.update.mock.calls as unknown as [
      [{ data: { lifetimeSpend: Prisma.Decimal } }],
    ];
    expect(data.lifetimeSpend.toFixed(2)).toBe("0.30");
  });
});
