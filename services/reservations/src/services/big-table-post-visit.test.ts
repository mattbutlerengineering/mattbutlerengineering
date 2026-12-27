import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = {
  id: string;
  venueId: string;
  eventId: string | null;
  source: string;
  status: string;
};

const db = vi.hoisted(() => ({ rows: [] as unknown[] }));

/** Answers the two reservation reads from `db.rows`, honouring their `where` filters. */
const tx = vi.hoisted(() => ({
  reservation: {
    findFirst: vi.fn(
      async ({
        where,
      }: {
        where: {
          id?: string;
          venueId: string;
          eventId?: unknown;
          source?: string;
          status?: { in?: string[]; notIn?: string[] };
        };
      }) =>
        (db.rows as Row[])
          .filter(
            (row) =>
              row.venueId === where.venueId &&
              (where.id === undefined || row.id === where.id) &&
              (where.source === undefined || row.source === where.source) &&
              (typeof where.eventId !== "string" || row.eventId === where.eventId) &&
              (typeof where.eventId !== "object" || row.eventId !== null) &&
              (where.status?.in?.includes(row.status) ?? true) &&
              !where.status?.notIn?.includes(row.status)
          )
          .sort((a, b) => a.id.localeCompare(b.id))[0] ?? null
    ),
  },
}));

vi.mock("./database.js", () => ({ prisma: {} }));
vi.mock("./in-venue-transaction.js", () => ({
  inVenueTransaction: (_c: unknown, _v: unknown, work: (t: unknown) => unknown) => work(tx),
}));

import { JOB_TYPES } from "../jobs/job-types.js";
import { createBigTableEmailJobs } from "./big-table-email-job.js";
import { createReservationJobHandlers, type ReservationJobHandlerDeps } from "./job-worker.js";

const sendPostVisitEmail = vi.fn();
const bigTableEmails = createBigTableEmailJobs({
  emailEnabled: true,
  sendClosureEmail: vi.fn(),
});

const table = (id: string, status = "COMPLETED", overrides: Partial<Row> = {}): Row => ({
  id,
  venueId: "v1",
  eventId: "evt_1",
  source: "event_proposal",
  status,
  ...overrides,
});

const handlers = createReservationJobHandlers({
  sharesEventThankYou: bigTableEmails.sharesEventThankYou,
  getReservation: async (id: string) => {
    const row = (db.rows as Row[]).find((r) => r.id === id);
    return row
      ? {
          ...row,
          date: "2027-03-14",
          startTime: "2027-03-14T23:00:00.000Z",
          guestEmail: "ada@example.com",
          guestName: "Ada Lovelace",
        }
      : null;
  },
  getVenue: async () => ({
    name: "Demo Bistro",
    ianaTimezone: "America/New_York",
    settings: { postVisitEmailEnabled: true },
  }),
  postVisitNotifier: { sendPostVisitEmail },
} as unknown as ReservationJobHandlerDeps);

const runPostVisit = (reservationId: string) =>
  handlers[JOB_TYPES.POST_VISIT_FEEDBACK]!(
    { reservationId, venueId: "v1" },
    { isFinalAttempt: false, updateData: vi.fn() }
  );

const emailed = () => sendPostVisitEmail.mock.calls.map(([input]) => input.reservationId);

describe("Big Table post-visit email (#14214)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("emails the guest once when every table of the event is completed", async () => {
    db.rows = [table("r1"), table("r2"), table("r3")];

    for (const id of ["r3", "r1", "r2"]) await runPostVisit(id);

    expect(emailed()).toEqual(["r1"]);
  });

  it.each(["CANCELLED", "NO_SHOW"])(
    "hands the email to the next table when the first is %s",
    async (status) => {
      db.rows = [table("r1", status), table("r2"), table("r3")];

      for (const id of ["r2", "r3"]) await runPostVisit(id);

      expect(emailed()).toEqual(["r2"]);
    }
  );

  it("waits for the first table when a later one completes before it", async () => {
    db.rows = [table("r1", "CONFIRMED"), table("r2")];
    await runPostVisit("r2");
    expect(emailed()).toEqual([]);

    db.rows = [table("r1"), table("r2")];
    await runPostVisit("r1");
    expect(emailed()).toEqual(["r1"]);
  });

  it("does not let another event or venue silence a table", async () => {
    db.rows = [
      table("r0", "COMPLETED", { eventId: "evt_other" }),
      table("r1", "COMPLETED", { venueId: "v2" }),
      table("r2"),
    ];

    await runPostVisit("r2");

    expect(emailed()).toEqual(["r2"]);
  });

  it("emails each ticketed event booking, which has its own guest", async () => {
    db.rows = [
      table("r1", "COMPLETED", { source: "widget" }),
      table("r2", "COMPLETED", { source: "widget" }),
    ];

    for (const id of ["r1", "r2"]) await runPostVisit(id);

    expect(emailed()).toEqual(["r1", "r2"]);
  });
});
