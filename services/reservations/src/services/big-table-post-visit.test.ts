import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = {
  id: string;
  venueId: string;
  eventId: string | null;
  source: string;
  status: string;
};

type Job = { jobKey: string; status: string; payload: unknown };

const db = vi.hoisted(() => ({ rows: [] as unknown[], jobs: [] as unknown[] }));

/** `scheduled_jobs` with its unique `jobKey`, plus the one reservation read. */
const tx = vi.hoisted(() => ({
  reservation: {
    findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
      const row = (db.rows as Row[]).find(
        (r) =>
          r.id === where.id && r.venueId === where.venueId && r.source === where.source && r.eventId
      );
      return row ?? null;
    }),
  },
  scheduledJob: {
    createMany: vi.fn(async ({ data }: { data: Job[] }) => {
      const added = data.filter(
        (job) => !(db.jobs as Job[]).some((existing) => existing.jobKey === job.jobKey)
      );
      db.jobs = [...(db.jobs as Job[]), ...added];
      return { count: added.length };
    }),
    updateMany: vi.fn(
      async ({ where }: { where: { jobKey: string; status: { in: string[] } } }) => ({
        count: (db.jobs as Job[]).filter(
          (job) => job.jobKey === where.jobKey && where.status.in.includes(job.status)
        ).length,
      })
    ),
  },
}));

vi.mock("./database.js", () => ({ prisma: {} }));
vi.mock("./in-venue-transaction.js", () => ({
  inVenueTransaction: (_c: unknown, _v: unknown, work: (t: unknown) => unknown) => work(tx),
}));

import { JOB_TYPES, type PostVisitFeedbackPayload } from "../jobs/job-types.js";
import { createBigTableEmailJobs } from "./big-table-email-job.js";
import { setBigTableJobs } from "./big-table-jobs.js";
import { createReservationJobHandlers, type ReservationJobHandlerDeps } from "./job-worker.js";
import { PostgresJobScheduler } from "./postgres-job-scheduler.js";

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
  deferEventThankYou: bigTableEmails.deferEventThankYou,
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

const runJob = (payload: PostVisitFeedbackPayload) =>
  handlers[JOB_TYPES.POST_VISIT_FEEDBACK]!(payload, {
    isFinalAttempt: false,
    updateData: vi.fn(),
  });

/** Runs every queued job once; its row stays as COMPLETED, as the Postgres worker leaves it. */
async function drain() {
  for (const job of db.jobs as Job[]) {
    if (job.status !== "PENDING") continue;
    job.status = "COMPLETED";
    await runJob(job.payload as PostVisitFeedbackPayload);
  }
}

/** A table's own post-visit job comes due, then the queue drains. */
async function runPostVisit(reservationId: string, venueId = "v1") {
  await runJob({ reservationId, venueId });
  await drain();
}

const emailed = () => sendPostVisitEmail.mock.calls.map(([input]) => input.reservationId);

describe("Big Table post-visit email (#14214)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.jobs = [];
    setBigTableJobs(new PostgresJobScheduler({ prisma: {} as never }), { error: vi.fn() });
  });

  it("emails the guest once when every table of the event is completed", async () => {
    db.rows = [table("r1"), table("r2"), table("r3")];

    for (const id of ["r3", "r1", "r2"]) await runPostVisit(id);

    expect(emailed()).toEqual(["r3"]);
  });

  it("emails once when two table jobs run before the event send does", async () => {
    db.rows = [table("r1"), table("r2")];

    await runJob({ reservationId: "r1", venueId: "v1" });
    await runJob({ reservationId: "r2", venueId: "v1" });
    await drain();

    expect(emailed()).toEqual(["r1"]);
  });

  it.each(["CONFIRMED", "CANCELLED", "NO_SHOW"])(
    "emails once when the first table stays %s",
    async (status) => {
      db.rows = [table("r1", status), table("r2"), table("r3")];

      for (const id of ["r2", "r3"]) await runPostVisit(id);

      expect(emailed()).toEqual(["r2"]);
    }
  );

  it.each(["NO_SHOW", "CANCELLED", "COMPLETED"])(
    "still emails exactly once when the first table turns %s after the others ran",
    async (status) => {
      db.rows = [table("r1", "CONFIRMED"), table("r2")];
      await runPostVisit("r2");

      db.rows = [table("r1", status), table("r2")];
      await runPostVisit("r1");

      expect(emailed()).toEqual(["r2"]);
    }
  );

  it("sends one email for each event", async () => {
    db.rows = [table("r1"), table("r2", "COMPLETED", { eventId: "evt_2" })];

    for (const id of ["r1", "r2"]) await runPostVisit(id);

    expect(emailed()).toEqual(["r1", "r2"]);
  });

  it("emails each ticketed event booking, which has its own guest", async () => {
    db.rows = [
      table("r1", "COMPLETED", { source: "widget" }),
      table("r2", "COMPLETED", { source: "widget" }),
    ];

    for (const id of ["r1", "r2"]) await runPostVisit(id);

    expect(emailed()).toEqual(["r1", "r2"]);
  });

  it("fails the table job, for a retry, when the event send cannot be queued", async () => {
    db.rows = [table("r1")];
    tx.scheduledJob.createMany.mockRejectedValueOnce(new Error("database down"));

    await expect(runPostVisit("r1")).rejects.toThrow("database down");
    expect(emailed()).toEqual([]);
  });
});
