import { beforeEach, describe, expect, it, vi } from "vitest";

interface Row {
  id: string;
  guestEmail: string | null;
  guestPhone: string | null;
  status: string;
}
interface ContactWhere {
  status?: string;
  holdId?: string;
  id?: { not: string };
  guestPhone?: { not: null };
  OR?: { id?: { in: string[] }; guestEmail?: { equals: string }; guestPhone?: string }[];
}

const state = vi.hoisted(() => ({ rows: [] as unknown[], country: "US" }));
const rows = () => state.rows as Row[];

/** The parts of the store's filters these tests use, read the way Postgres would. */
function matching(where: ContactWhere): Row[] {
  return rows().filter(
    (row) =>
      (where.status === undefined || row.status === where.status) &&
      row.id !== where.id?.not &&
      (where.guestPhone === undefined || row.guestPhone !== null) &&
      (where.OR === undefined ||
        where.OR.some(
          (either) =>
            either.id?.in.includes(row.id) ||
            (either.guestPhone !== undefined && either.guestPhone === row.guestPhone) ||
            (either.guestEmail !== undefined && either.guestEmail.equals === row.guestEmail)
        ))
  );
}

vi.mock("./database.js", () => ({
  prisma: {
    venue: {
      findUnique: () =>
        Promise.resolve({
          settings: {
            profile: {
              address: {
                line1: "1 Main St",
                city: "Oakland",
                region: "CA",
                postalCode: "94607",
                country: state.country,
              },
            },
          },
        }),
    },
    slotAlert: {
      findFirst: ({ where }: { where: ContactWhere }) =>
        Promise.resolve(matching(where)[0] ?? null),
      findMany: ({ where }: { where: ContactWhere }) => Promise.resolve(matching(where)),
      updateMany: ({ where, data }: { where: ContactWhere; data: { status: string } }) => {
        const found = matching(where);
        for (const row of found) row.status = data.status;
        return Promise.resolve({ count: found.length });
      },
    },
  },
}));

const { createPrismaSlotAlertStore } = await import("./slot-alert-backfill.js");

const store = createPrismaSlotAlertStore();
const alert = (id: string, guestPhone: string | null, status = "WAITING"): Row => ({
  id,
  guestEmail: null,
  guestPhone,
  status,
});
const statusOf = (id: string) => rows().find((row) => row.id === id)?.status;

describe("one guest whose phone is typed with and without the country code (#14931)", () => {
  beforeEach(() => {
    state.rows = [];
  });

  it.each([
    ["4155550123", "+14155550123"],
    ["+14155550123", "4155550123"],
    ["4155550123", "4155550123"],
  ])("finds the alert saved as %s for a sign-up with %s", async (saved, typed) => {
    state.rows = [alert("other", "+14155559999"), alert("mine", saved)];

    const found = await store.findDuplicateWaiting("v1", {
      venueId: "v1",
      date: "2026-07-18",
      guestName: "Jane Doe",
      windowStartMin: 1080,
      windowEndMin: 1200,
      partySize: 2,
      guestEmail: null,
      guestPhone: typed,
    });

    expect(found?.id).toBe("mine");
  });

  it("cancels the guest's other alerts once they claim a table", async () => {
    state.rows = [
      alert("claimed", "+14155550123", "NOTIFIED"),
      alert("same-guest", "4155550123"),
      alert("other", "4155559999"),
    ];

    await store.markClaimedByHoldId("v1", "h1");

    expect(statusOf("claimed")).toBe("CLAIMED");
    expect(statusOf("same-guest")).toBe("CANCELLED");
    expect(statusOf("other")).toBe("WAITING");
  });

  it("cancels the guest's other alerts once their request is met", async () => {
    state.rows = [alert("met", "4155550123", "CLAIMED"), alert("same-guest", "+14155550123")];

    const cancelled = await store.suppressWaitingForGuest!("v1", "2026-07-18", {
      excludeAlertId: "met",
      guestEmail: null,
      guestPhone: "4155550123",
    });

    expect(cancelled).toBe(1);
    expect(statusOf("same-guest")).toBe("CANCELLED");
  });
});
