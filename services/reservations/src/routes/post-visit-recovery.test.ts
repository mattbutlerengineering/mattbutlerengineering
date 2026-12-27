/**
 * Completed visit to recovery case (#14093): the venue turns the email on, staff
 * complete the visit, the scheduled job sends the email, and the guest follows
 * the link in it. The routes, services, job handler, notifier and email adapter
 * are real; Postgres and Resend are in-memory stand-ins.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from "vitest";
import type { FastifyInstance } from "fastify";

type Row = Record<string, unknown> & { id: string };

const db = vi.hoisted(() => {
  const rows: Record<string, Row[]> = {};

  const matches = (row: Row, where: Record<string, unknown>) =>
    Object.entries(where).every(([key, value]) => row[key] === value);

  function model(name: string, unique?: string) {
    const find = async ({
      where,
      include,
      select,
    }: {
      where: Record<string, unknown>;
      include?: Record<string, unknown>;
      select?: Record<string, unknown>;
    }) => {
      const row = rows[name]?.find((r) => matches(r, where));
      if (!row) return null;
      // Only the venue relation is joined, and only when the query asks for it.
      if (!(include?.venue ?? select?.venue)) return { ...row };
      return { ...row, venue: rows.venue?.find((v) => v.id === row.venueId) ?? null };
    };
    const write = (id: string, data: Record<string, unknown>) => {
      rows[name] = rows[name]!.map((r) => (r.id === id ? { ...r, ...data } : r));
      return rows[name]!.find((r) => r.id === id)!;
    };
    return {
      findUnique: find,
      findFirst: find,
      findMany: async () => [],
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const existing = rows[name] ?? [];
        // Stands in for the schema's unique index (P2002 is Prisma's violation code).
        if (unique && existing.some((r) => r[unique] === data[unique])) {
          throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
        }
        const row = { id: `${name}-${existing.length + 1}`, submittedAt: new Date(), ...data };
        rows[name] = [...existing, row];
        return row;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) =>
        write(where.id, data),
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) => {
        const hits = (rows[name] ?? []).filter((r) => matches(r, where));
        hits.forEach((r) => write(r.id, data));
        return { count: hits.length };
      },
    };
  }

  const prisma = {
    venue: model("venue"),
    guest: model("guest"),
    reservation: model("reservation"),
    reservationEvent: model("reservationEvent"),
    tableEvent: model("tableEvent"),
    waitlistEntry: model("waitlistEntry"),
    guestFeedback: model("guestFeedback", "reservationId"),
    recoveryCase: model("recoveryCase"),
    reservationTimeUpgradeAuthorization: model("reservationTimeUpgradeAuthorization"),
    $queryRaw: async () => [],
    $executeRaw: async () => 0,
    $executeRawUnsafe: async () => 0,
    $transaction: async (work: (tx: unknown) => unknown) => work(prisma),
  };

  return { rows, prisma };
});

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({ prisma: db.prisma });
});

// `app_resolve_venue_id` is a Postgres function, so it is answered from the rows.
vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn(async (kind: string, key: string) => {
    if (kind === "venue") return key;
    return (db.rows[kind]?.find((r) => r.id === key)?.venueId as string | undefined) ?? null;
  }),
}));

vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));

import { jwtVerify } from "jose";
import { buildApp } from "../app.js";
import { createHostBrandResolver } from "../config/host-brand.js";
import { dispatchJob } from "../jobs/dispatch-job.js";
import { JOB_TYPES } from "../jobs/job-types.js";
import { NotificationDispatcher } from "../notifications/index.js";
import { ResendNotificationAdapter } from "../notifications/resend-adapter.js";
import { createReservationJobHandlers } from "../services/job-worker.js";
import { createDefaultPostVisitNotifier } from "../services/post-visit-notifier.js";
import { createMockJWTPayload } from "../test/mocks.js";
import type { JobsPort } from "../transitions/ports.js";

const API_V1 = "/api/v1";
const PUBLIC_FEEDBACK = "/public/v1/feedback";
const VENUE_ID = "venue-1";
const RESERVATION_ID = "clx0000000000000000000001";
const GUEST_EMAIL = "jane@example.com";
const DAY_MS = 24 * 60 * 60 * 1000;
const WEB_BASE_URL = "https://mattbutlerengineering.com";
const FEEDBACK_LINK = new RegExp(`href="${WEB_BASE_URL}/hospitality/feedback/([^"]+)"`);

function seed(): void {
  const createdAt = new Date("2026-06-01T00:00:00.000Z");
  Object.keys(db.rows).forEach((key) => delete db.rows[key]);
  db.rows.venue = [
    {
      id: VENUE_ID,
      venueGroupId: null,
      name: "The Oak Table",
      slug: "the-oak",
      ianaTimezone: "UTC",
      currencyCode: "USD",
      operatingHours: null,
      settings: {},
      createdAt,
      updatedAt: createdAt,
    },
  ];
  db.rows.guest = [
    {
      id: "guest-1",
      venueId: VENUE_ID,
      name: "Jane Doe",
      email: GUEST_EMAIL,
      unsubscribed: false,
      communicationPreference: null,
      visitCount: 0,
      createdAt,
      updatedAt: createdAt,
    },
  ];
  db.rows.reservation = [
    {
      id: RESERVATION_ID,
      venueId: VENUE_ID,
      guestId: "guest-1",
      guestName: "Jane Doe",
      guestEmail: GUEST_EMAIL,
      guestPhone: null,
      status: "CONFIRMED",
      tableId: null,
      userId: null,
      notes: null,
      cancellationReason: null,
      cancellationNote: null,
      occasion: null,
      seatingPreference: null,
      originHost: null,
      source: null,
      partySize: 2,
      date: new Date("2026-06-15T00:00:00.000Z"),
      startTime: new Date("2026-06-15T19:00:00.000Z"),
      endTime: new Date("2026-06-15T21:00:00.000Z"),
      overrideLimits: [],
      createdAt,
      updatedAt: createdAt,
    },
  ];
}

describe("completed visit to recovery case", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;
  const sendEmail = vi.fn();
  const schedule = vi.fn<JobsPort["schedule"]>();
  const notificationPort = new NotificationDispatcher({
    emailAdapter: new ResendNotificationAdapter({
      resend: { emails: { send: sendEmail } } as never,
      fromAddress: "bookings@mbe.dev",
      manageBaseUrl: WEB_BASE_URL,
      publicApiBaseUrl: "https://api.mbe.dev",
      brandFor: createHostBrandResolver({}),
    }),
    smsAdapter: null,
    smsManageBaseUrl: WEB_BASE_URL,
  });

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
      AUTH_BYPASS_IN_TESTS: "true",
    };
    app = await buildApp({
      logger: false,
      notificationPort,
      jobs: { schedule, cancel: async () => true },
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  beforeEach(() => {
    seed();
    sendEmail.mockReset().mockResolvedValue({ data: { id: "email_1" }, error: null });
    schedule.mockReset().mockResolvedValue("job-1");
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: createMockJWTPayload({ permissions: ["admin"] }),
      protectedHeader: { alg: "RS256" },
    } as never);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function staffPatch(url: string, payload: Record<string, unknown>) {
    const res = await app.inject({
      method: "PATCH",
      url,
      headers: { authorization: "Bearer staff-token" },
      payload,
    });
    expect(res.statusCode, res.body).toBe(200);
  }

  /** Runs the whole visit and returns the feedback token from the sent email. */
  async function emailedToken(): Promise<string> {
    await staffPatch(`${API_V1}/venues/${VENUE_ID}`, {
      settingsPatch: { postVisitEmailEnabled: true },
    });
    await staffPatch(`${API_V1}/reservations/${RESERVATION_ID}`, { status: "COMPLETED" });

    await vi.waitFor(() => expect(schedule).toHaveBeenCalled());
    const [jobType, payload] = schedule.mock.calls[0]!;
    expect(jobType).toBe(JOB_TYPES.POST_VISIT_FEEDBACK);

    // app.ts starts its worker only outside NODE_ENV=test, so run the job here.
    const handlers = createReservationJobHandlers({
      getReservation: (id: string) => app.services.reservationService.getById(id),
      getVenue: (id: string) => app.services.venueService.getById(id),
      postVisitNotifier: createDefaultPostVisitNotifier(notificationPort),
      logger: app.log,
    } as never);
    await dispatchJob(handlers, { name: jobType, data: payload });

    expect(sendEmail).toHaveBeenCalledTimes(1);
    const { html } = sendEmail.mock.calls[0]![0] as { html: string };
    const token = FEEDBACK_LINK.exec(html)?.[1];
    expect(token, html).toBeTruthy();
    return token!;
  }

  const openLink = (token: string) =>
    app.inject({ method: "GET", url: `${PUBLIC_FEEDBACK}/${token}` });

  const submit = (token: string, rating: number) =>
    app.inject({ method: "POST", url: `${PUBLIC_FEEDBACK}/${token}`, payload: { rating } });

  const recoveryCases = () => db.rows.recoveryCase ?? [];

  it("opens one recovery case for the venue from a low rating on the emailed link", async () => {
    const token = await emailedToken();

    const opened = await openLink(token);
    expect(opened.json()).toMatchObject({
      data: { venueName: "The Oak Table", visitDate: "2026-06-15", submitted: false },
    });
    expect((await submit(token, 2)).statusCode).toBe(201);

    expect(recoveryCases()).toEqual([
      expect.objectContaining({
        venueId: VENUE_ID,
        reservationId: RESERVATION_ID,
        feedbackId: db.rows.guestFeedback![0]!.id,
        source: "FEEDBACK",
        status: "OPEN",
      }),
    ]);
  });

  it("refuses a second submission on the same link and keeps one case", async () => {
    const token = await emailedToken();
    expect((await submit(token, 1)).statusCode).toBe(201);

    const second = await submit(token, 1);

    expect(second.statusCode).toBe(409);
    expect(second.json()).toMatchObject({ title: "Already Submitted" });
    expect(recoveryCases()).toHaveLength(1);
  });

  it("opens no case for a high rating", async () => {
    const token = await emailedToken();

    expect((await submit(token, 5)).statusCode).toBe(201);

    expect(db.rows.guestFeedback).toHaveLength(1);
    expect(recoveryCases()).toEqual([]);
  });

  it("rejects the emailed link once it has expired", async () => {
    const token = await emailedToken();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 31 * DAY_MS });

    const opened = await openLink(token);
    const submitted = await submit(token, 1);

    expect(opened.statusCode).toBe(401);
    expect(submitted.statusCode).toBe(401);
    expect(submitted.json()).toMatchObject({ title: "Link Expired" });
    expect(db.rows.guestFeedback).toBeUndefined();
    expect(recoveryCases()).toEqual([]);
  });
});
