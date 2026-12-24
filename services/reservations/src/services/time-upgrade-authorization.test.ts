import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockPrisma, state } = vi.hoisted(() => {
  type Row = {
    id: string;
    venueId: string;
    reservationId: string;
    status: "ACTIVE" | "WITHDRAWN" | "EXPIRED" | "CONSUMED";
    explicitOptIn: boolean;
    serviceDate: string;
    originalStartTime: Date;
    originalEndTime: Date;
    targetStartTime: Date;
    targetEndTime: Date;
    targetLocalTime: string;
    ianaTimezone: string;
    partySize: number;
    durationMinutes: number;
    version: number;
    authorizedAt: Date;
    expiresAt: Date;
    withdrawnAt: Date | null;
    withdrawalReason: string | null;
    expiredAt: Date | null;
    expiredReason: string | null;
    consumedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  };

  const state = {
    rows: [] as Row[],
    reservation: null as Record<string, unknown> | null,
    idSeq: 1,
    /** Hook run right before `updateMany` commits to simulate concurrent transitions. */
    beforeUpdateMany: null as null | (() => void),
  };

  const matchRow = (row: Row, where: Record<string, unknown>): boolean => {
    for (const [key, val] of Object.entries(where)) {
      if (val === undefined) continue;
      const actual = row[key as keyof Row];
      if (val && typeof val === "object" && !(val instanceof Date)) {
        const cond = val as { gt?: Date; lte?: Date; in?: string[] };
        if (cond.gt && !(actual instanceof Date && actual.getTime() > cond.gt.getTime())) {
          return false;
        }
        if (cond.lte && !(actual instanceof Date && actual.getTime() <= cond.lte.getTime())) {
          return false;
        }
        if (cond.in && !cond.in.includes(String(actual))) return false;
        continue;
      }
      if (actual !== val) return false;
    }
    return true;
  };

  const applyUpdate = (row: Row, data: Record<string, unknown>) => {
    for (const [key, val] of Object.entries(data)) {
      if (val === undefined) continue;
      if (val && typeof val === "object" && !(val instanceof Date) && "increment" in val) {
        const inc = (val as { increment: number }).increment;
        (row as Record<string, unknown>)[key] = Number(row[key as keyof Row]) + inc;
      } else {
        (row as Record<string, unknown>)[key] = val;
      }
    }
    row.updatedAt = new Date();
  };

  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    $executeRawUnsafe: vi.fn().mockResolvedValue(1),
    reservation: {
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        if (!state.reservation) return null;
        if (where.id && state.reservation.id !== where.id) return null;
        if (where.venueId && state.reservation.venueId !== where.venueId) return null;
        return state.reservation;
      }),
    },
    reservationTimeUpgradeAuthorization: {
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        return state.rows.find((r) => matchRow(r, where)) ?? null;
      }),
      findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        return state.rows
          .filter((r) => matchRow(r, where))
          .sort((a, b) => {
            const diff = b.authorizedAt.getTime() - a.authorizedAt.getTime();
            return diff !== 0 ? diff : b.id.localeCompare(a.id);
          });
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        // Mirror the partial unique index: at most one ACTIVE row per reservation.
        if (
          (data.status ?? "ACTIVE") === "ACTIVE" &&
          state.rows.some((r) => r.reservationId === data.reservationId && r.status === "ACTIVE")
        ) {
          const err = new Error("Unique constraint failed") as Error & { code?: string };
          err.code = "P2002";
          throw err;
        }
        const now = (data.authorizedAt as Date | undefined) ?? new Date("2026-07-01T12:00:00.000Z");
        const row: Row = {
          id: `rtua_${state.idSeq++}`,
          venueId: data.venueId as string,
          reservationId: data.reservationId as string,
          status: (data.status as Row["status"]) ?? "ACTIVE",
          explicitOptIn: data.explicitOptIn as boolean,
          serviceDate: data.serviceDate as string,
          originalStartTime: data.originalStartTime as Date,
          originalEndTime: data.originalEndTime as Date,
          targetStartTime: data.targetStartTime as Date,
          targetEndTime: data.targetEndTime as Date,
          targetLocalTime: data.targetLocalTime as string,
          ianaTimezone: data.ianaTimezone as string,
          partySize: data.partySize as number,
          durationMinutes: data.durationMinutes as number,
          version: 1,
          authorizedAt: now,
          expiresAt: data.expiresAt as Date,
          withdrawnAt: null,
          withdrawalReason: null,
          expiredAt: null,
          expiredReason: null,
          consumedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        state.rows.push(row);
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
          if (state.beforeUpdateMany) {
            const hook = state.beforeUpdateMany;
            state.beforeUpdateMany = null;
            hook();
          }
          let count = 0;
          for (const row of state.rows) {
            if (matchRow(row, where)) {
              applyUpdate(row, data);
              count += 1;
            }
          }
          return { count };
        }
      ),
    },
  };

  const mockPrisma = {
    ...tx,
    $transaction: vi.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)),
  };

  return { mockPrisma, state };
});

vi.mock("./database.js", () => ({
  prisma: mockPrisma,
}));

vi.mock("./assume-app-role.js", () => ({
  assumeAppRole: vi.fn().mockResolvedValue(undefined),
}));

import {
  resolveVenueTargetTime,
  computeTimeUpgradeCutoff,
  computeTimeUpgradeEligibility,
  createTimeUpgradeAuthorization,
  getTimeUpgradeAuthorizations,
  revokeTimeUpgradeAuthorization,
  consumeTimeUpgradeAuthorization,
  expireActiveTimeUpgradeAuthorizations,
} from "./time-upgrade-authorization.js";

const NOW = new Date("2026-07-01T12:00:00.000Z");

function baseReservation(overrides: Record<string, unknown> = {}) {
  return {
    id: "res_1",
    venueId: "venue_1",
    status: "CONFIRMED",
    date: new Date("2026-07-10T00:00:00.000Z"),
    startTime: new Date("2026-07-10T23:00:00.000Z"), // 19:00 EDT in America/New_York
    endTime: new Date("2026-07-11T00:30:00.000Z"), // 90 min
    partySize: 4,
    experience: null,
    combinationId: null,
    eventId: null,
    preferredSectionId: null,
    seatingPreference: null,
    deposit: null,
    table: {
      id: "tbl_1",
      features: [],
      upgradeFeeCents: null,
      minimumSpendCents: null,
    },
    venue: {
      id: "venue_1",
      ianaTimezone: "America/New_York",
      timeUpgradeMode: "ACTIVE",
    },
    ...overrides,
  };
}

function baseCreateInput(overrides: Record<string, unknown> = {}) {
  return {
    venueId: "venue_1",
    reservationId: "res_1",
    explicitOptIn: true as const,
    serviceDate: "2026-07-10",
    originalStartTime: "2026-07-10T23:00:00.000Z",
    targetStartTime: "2026-07-10T22:00:00.000Z", // 18:00 EDT (earlier)
    targetLocalTime: "18:00",
    partySize: 4,
    durationMinutes: 90,
    expiresAt: "2026-07-10T20:00:00.000Z", // strictly before both 22:00Z and 23:00Z
    now: NOW,
    ...overrides,
  };
}

describe("resolveVenueTargetTime (DST handling)", () => {
  it("resolves an ordinary venue-local time to its exact instant", () => {
    const res = resolveVenueTargetTime({
      serviceDate: "2026-07-10",
      targetLocalTime: "18:00",
      targetStartTime: "2026-07-10T22:00:00.000Z",
      ianaTimezone: "America/New_York",
    });
    expect(res).toEqual({
      ok: true,
      targetStartTime: new Date("2026-07-10T22:00:00.000Z"),
      targetLocalTime: "18:00",
    });
  });

  it("rejects a nonexistent spring-forward wall time (2026-03-08 02:30 America/New_York)", () => {
    const res = resolveVenueTargetTime({
      serviceDate: "2026-03-08",
      targetLocalTime: "02:30",
      ianaTimezone: "America/New_York",
    });
    expect(res).toEqual({ ok: false, code: "NONEXISTENT_LOCAL_TIME", detail: expect.any(String) });
  });

  it("rejects an ambiguous fall-back wall time when no exact UTC instant is supplied (2026-11-01 01:30 America/New_York)", () => {
    const res = resolveVenueTargetTime({
      serviceDate: "2026-11-01",
      targetLocalTime: "01:30",
      ianaTimezone: "America/New_York",
    });
    expect(res).toEqual({ ok: false, code: "AMBIGUOUS_LOCAL_TIME", detail: expect.any(String) });
  });

  it("accepts either exact UTC occurrence of a fall-back wall time when disambiguated", () => {
    const first = resolveVenueTargetTime({
      serviceDate: "2026-11-01",
      targetLocalTime: "01:30",
      targetStartTime: "2026-11-01T05:30:00.000Z", // 01:30 EDT
      ianaTimezone: "America/New_York",
    });
    const second = resolveVenueTargetTime({
      serviceDate: "2026-11-01",
      targetLocalTime: "01:30",
      targetStartTime: "2026-11-01T06:30:00.000Z", // 01:30 EST
      ianaTimezone: "America/New_York",
    });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
  });

  it("rejects a targetStartTime that does not match targetLocalTime in venue timezone", () => {
    const res = resolveVenueTargetTime({
      serviceDate: "2026-07-10",
      targetLocalTime: "18:00",
      targetStartTime: "2026-07-10T21:00:00.000Z", // 17:00 EDT, not 18:00
      ianaTimezone: "America/New_York",
    });
    expect(res).toEqual({ ok: false, code: "LOCAL_TIME_MISMATCH", detail: expect.any(String) });
  });

  it("accepts a past-midnight seating on the next civil date for the same serviceDate (ADR-029)", () => {
    const res = resolveVenueTargetTime({
      serviceDate: "2026-07-10",
      targetLocalTime: "00:30",
      targetStartTime: "2026-07-11T04:30:00.000Z", // 00:30 EDT on July 11 (service date July 10)
      ianaTimezone: "America/New_York",
    });
    expect(res).toEqual({
      ok: true,
      targetStartTime: new Date("2026-07-11T04:30:00.000Z"),
      targetLocalTime: "00:30",
    });
  });

  it("rejects a past-midnight spring-forward gap on serviceDate + 1 (ADR-029)", () => {
    const res = resolveVenueTargetTime({
      serviceDate: "2026-03-07",
      targetLocalTime: "02:30",
      targetStartTime: "2026-03-08T07:30:00.000Z",
      ianaTimezone: "America/New_York",
    });
    expect(res).toMatchObject({ ok: false, code: "NONEXISTENT_LOCAL_TIME" });
  });
});

describe("time-upgrade authorization service", () => {
  beforeEach(() => {
    state.rows = [];
    state.idSeq = 1;
    state.beforeUpdateMany = null;
    state.reservation = baseReservation();
    vi.clearAllMocks();
  });

  it("creates an active authorization with exact snapshot fields", async () => {
    const result = await createTimeUpgradeAuthorization(baseCreateInput());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.authorization).toMatchObject({
      venueId: "venue_1",
      reservationId: "res_1",
      status: "ACTIVE",
      explicitOptIn: true,
      serviceDate: "2026-07-10",
      originalStartTime: "2026-07-10T23:00:00.000Z",
      originalEndTime: "2026-07-11T00:30:00.000Z",
      targetStartTime: "2026-07-10T22:00:00.000Z",
      targetEndTime: "2026-07-10T23:30:00.000Z",
      targetLocalTime: "18:00",
      ianaTimezone: "America/New_York",
      partySize: 4,
      durationMinutes: 90,
      version: 1,
      expiresAt: "2026-07-10T20:00:00.000Z",
      withdrawnAt: null,
      consumedAt: null,
      expiredAt: null,
    });
  });

  it("creates an active authorization using stored reservation.date for past-midnight seatings (ADR-029)", async () => {
    state.reservation = baseReservation({
      date: new Date("2026-07-10T00:00:00.000Z"), // Friday service date
      startTime: new Date("2026-07-11T04:30:00.000Z"), // 00:30 EDT Saturday
      endTime: new Date("2026-07-11T06:00:00.000Z"), // 90 min
    });

    const result = await createTimeUpgradeAuthorization(
      baseCreateInput({
        serviceDate: "2026-07-10",
        originalStartTime: "2026-07-11T04:30:00.000Z",
        targetStartTime: "2026-07-11T03:30:00.000Z", // 23:30 EDT Friday
        targetLocalTime: "23:30",
        expiresAt: "2026-07-11T02:00:00.000Z",
      })
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.authorization.serviceDate).toBe("2026-07-10");
    expect(result.authorization.targetStartTime).toBe("2026-07-11T03:30:00.000Z");

    // Passing the civil date (2026-07-11) instead of the stored service date (2026-07-10) fails.
    const wrongServiceDate = await createTimeUpgradeAuthorization(
      baseCreateInput({
        serviceDate: "2026-07-11",
        originalStartTime: "2026-07-11T04:30:00.000Z",
        targetStartTime: "2026-07-11T03:30:00.000Z",
        targetLocalTime: "23:30",
        expiresAt: "2026-07-11T02:00:00.000Z",
      })
    );
    expect(wrongServiceDate).toMatchObject({ ok: false, status: 422, code: "TERM_MISMATCH" });
  });

  it("requires expiresAt strictly before BOTH originalStartTime and targetStartTime", async () => {
    // Between target (22:00Z) and original (23:00Z): violates target
    const r1 = await createTimeUpgradeAuthorization(
      baseCreateInput({ expiresAt: "2026-07-10T22:30:00.000Z" })
    );
    expect(r1).toMatchObject({ ok: false, status: 422, code: "INVALID_EXPIRY" });

    // Equal to target (22:00Z): not strictly before
    const r2 = await createTimeUpgradeAuthorization(
      baseCreateInput({ expiresAt: "2026-07-10T22:00:00.000Z" })
    );
    expect(r2).toMatchObject({ ok: false, status: 422, code: "INVALID_EXPIRY" });

    // In the past relative to now
    const r3 = await createTimeUpgradeAuthorization(
      baseCreateInput({ expiresAt: "2026-06-30T22:00:00.000Z" })
    );
    expect(r3).toMatchObject({ ok: false, status: 422, code: "INVALID_EXPIRY" });
  });

  it("excludes changed terms (party size, duration, service date, originalStartTime, venue)", async () => {
    expect(await createTimeUpgradeAuthorization(baseCreateInput({ partySize: 6 }))).toMatchObject({
      ok: false,
      status: 422,
      code: "TERM_MISMATCH",
    });
    expect(
      await createTimeUpgradeAuthorization(baseCreateInput({ durationMinutes: 120 }))
    ).toMatchObject({ ok: false, status: 422, code: "TERM_MISMATCH" });
    expect(
      await createTimeUpgradeAuthorization(
        baseCreateInput({ targetEndTime: "2026-07-11T00:00:00.000Z" })
      )
    ).toMatchObject({ ok: false, status: 422, code: "TERM_MISMATCH" });
    expect(
      await createTimeUpgradeAuthorization(baseCreateInput({ serviceDate: "2026-07-11" }))
    ).toMatchObject({ ok: false, status: 422, code: "TERM_MISMATCH" });
    expect(
      await createTimeUpgradeAuthorization(
        baseCreateInput({ originalStartTime: "2026-07-10T23:30:00.000Z" })
      )
    ).toMatchObject({ ok: false, status: 409, code: "RESERVATION_CHANGED" });
    expect(
      await createTimeUpgradeAuthorization(baseCreateInput({ requestedVenueId: "venue_2" }))
    ).toMatchObject({ ok: false, status: 403, code: "VENUE_MISMATCH" });
  });

  it("enforces venue timeUpgradeMode gate on createTimeUpgradeAuthorization (#13625)", async () => {
    state.reservation = baseReservation({
      venue: { id: "venue_1", ianaTimezone: "America/New_York", timeUpgradeMode: "DISABLED" },
    });
    expect(await createTimeUpgradeAuthorization(baseCreateInput())).toMatchObject({
      ok: false,
      status: 409,
      code: "TIME_UPGRADES_DISABLED",
    });

    state.reservation = baseReservation({
      venue: { id: "venue_1", ianaTimezone: "America/New_York", timeUpgradeMode: "OBSERVATION" },
    });
    expect(await createTimeUpgradeAuthorization(baseCreateInput())).toMatchObject({
      ok: false,
      status: 409,
      code: "TIME_UPGRADES_DISABLED",
    });
    expect(state.rows).toHaveLength(0);
  });

  it("computes UTC cutoff 2h before startTime across DST boundaries and clamps to targetStartTime (#13625)", () => {
    // Spring-forward: 2026-03-08 03:00 EDT is 07:00Z; 01:00 EST is 06:00Z (wall clock jumps 2h, UTC is 1h).
    // 2h before 2026-03-08T08:00:00.000Z MUST be 2026-03-08T06:00:00.000Z (exact 7,200,000 ms).
    const springStart = "2026-03-08T08:00:00.000Z";
    const springCutoff = computeTimeUpgradeCutoff(springStart);
    expect(springCutoff?.toISOString()).toBe("2026-03-08T06:00:00.000Z");

    // Fall-back: 2026-11-01 01:30 EST is 06:30Z; 2h earlier in UTC is 04:30Z (23:30 EDT prior night).
    const fallStart = "2026-11-01T06:30:00.000Z";
    const fallCutoff = computeTimeUpgradeCutoff(fallStart);
    expect(fallCutoff?.toISOString()).toBe("2026-11-01T04:30:00.000Z");

    // Target slot earlier than startTime - 2h clamps cutoff to targetStartTime.
    const clamped = computeTimeUpgradeCutoff(
      "2026-07-10T23:00:00.000Z",
      "2026-07-10T20:30:00.000Z"
    );
    expect(clamped?.toISOString()).toBe("2026-07-10T20:30:00.000Z");
  });

  it("evaluates eligibility, reasons, cutoffAt, and notificationChannels (#13625)", () => {
    const start = new Date("2026-07-10T23:00:00.000Z");
    const base = {
      status: "CONFIRMED",
      startTime: start,
      guestEmail: "jane@example.com",
      guestPhone: null as string | null,
      eventId: null,
      combinationId: null,
      preferredSectionId: null,
      seatingPreference: null,
      deposit: null,
      experience: null,
      table: { features: [], upgradeFeeCents: null, minimumSpendCents: null },
    };

    // Eligible email-only guest
    expect(
      computeTimeUpgradeEligibility({
        venueTimeUpgradeMode: "ACTIVE",
        reservation: base,
        now: new Date("2026-07-10T20:59:59.000Z"),
      })
    ).toEqual({
      eligible: true,
      cutoffAt: "2026-07-10T21:00:00.000Z",
      notificationChannels: ["email"],
    });

    // Both email and SMS
    expect(
      computeTimeUpgradeEligibility({
        venueTimeUpgradeMode: "ACTIVE",
        reservation: { ...base, guestPhone: "+15550001111" },
        now: new Date("2026-07-10T18:00:00.000Z"),
      }).notificationChannels
    ).toEqual(["email", "sms"]);

    // Inside cutoff window (exact boundary counts as passed)
    expect(
      computeTimeUpgradeEligibility({
        venueTimeUpgradeMode: "ACTIVE",
        reservation: base,
        now: new Date("2026-07-10T21:00:00.000Z"),
      })
    ).toEqual({
      eligible: false,
      reason: "CUTOFF_PASSED",
      cutoffAt: "2026-07-10T21:00:00.000Z",
      notificationChannels: ["email"],
    });

    // Venue DISABLED and OBSERVATION
    for (const mode of ["DISABLED", "OBSERVATION"] as const) {
      expect(
        computeTimeUpgradeEligibility({
          venueTimeUpgradeMode: mode,
          reservation: base,
          now: new Date("2026-07-10T18:00:00.000Z"),
        })
      ).toMatchObject({
        eligible: false,
        reason: "TIME_UPGRADES_DISABLED",
        cutoffAt: "2026-07-10T21:00:00.000Z",
      });
    }

    // Terminal statuses
    expect(
      computeTimeUpgradeEligibility({
        venueTimeUpgradeMode: "ACTIVE",
        reservation: { ...base, status: "CANCELLED" },
        now: new Date("2026-07-10T18:00:00.000Z"),
      })
    ).toMatchObject({ eligible: false, reason: "RESERVATION_CANCELLED" });

    expect(
      computeTimeUpgradeEligibility({
        venueTimeUpgradeMode: "ACTIVE",
        reservation: { ...base, status: "COMPLETED" },
        now: new Date("2026-07-10T18:00:00.000Z"),
      })
    ).toMatchObject({ eligible: false, reason: "RESERVATION_COMPLETED" });

    expect(
      computeTimeUpgradeEligibility({
        venueTimeUpgradeMode: "ACTIVE",
        reservation: { ...base, status: "NO_SHOW" },
        now: new Date("2026-07-10T18:00:00.000Z"),
      })
    ).toMatchObject({ eligible: false, reason: "RESERVATION_NO_SHOW" });
  });

  it("excludes non-confirmed reservations, linked groups, table requirements, deposits, and experiences", async () => {
    state.reservation = baseReservation({ status: "PENDING" });
    expect(await createTimeUpgradeAuthorization(baseCreateInput())).toMatchObject({
      ok: false,
      status: 409,
      code: "RESERVATION_NOT_CONFIRMED",
    });

    state.reservation = baseReservation({ eventId: "evt_1" });
    expect(await createTimeUpgradeAuthorization(baseCreateInput())).toMatchObject({
      ok: false,
      status: 422,
      code: "EXCLUDED_LINKED_GROUP",
    });

    state.reservation = baseReservation({ combinationId: "combo_1" });
    expect(await createTimeUpgradeAuthorization(baseCreateInput())).toMatchObject({
      ok: false,
      status: 422,
      code: "EXCLUDED_LINKED_GROUP",
    });

    state.reservation = baseReservation({ preferredSectionId: "sec_1" });
    expect(await createTimeUpgradeAuthorization(baseCreateInput())).toMatchObject({
      ok: false,
      status: 422,
      code: "EXCLUDED_TABLE_REQUIREMENT",
    });

    state.reservation = baseReservation({ seatingPreference: "booth" });
    expect(await createTimeUpgradeAuthorization(baseCreateInput())).toMatchObject({
      ok: false,
      status: 422,
      code: "EXCLUDED_TABLE_REQUIREMENT",
    });

    state.reservation = baseReservation({
      table: { id: "tbl_1", features: ["window"], upgradeFeeCents: null, minimumSpendCents: null },
    });
    expect(await createTimeUpgradeAuthorization(baseCreateInput())).toMatchObject({
      ok: false,
      status: 422,
      code: "EXCLUDED_TABLE_REQUIREMENT",
    });

    state.reservation = baseReservation({
      table: { id: "tbl_1", features: [], upgradeFeeCents: 2500, minimumSpendCents: null },
    });
    expect(await createTimeUpgradeAuthorization(baseCreateInput())).toMatchObject({
      ok: false,
      status: 422,
      code: "EXCLUDED_TABLE_REQUIREMENT",
    });

    state.reservation = baseReservation({
      deposit: { id: "dep_1", status: "held" },
    });
    expect(await createTimeUpgradeAuthorization(baseCreateInput())).toMatchObject({
      ok: false,
      status: 422,
      code: "EXCLUDED_DEPOSIT",
    });

    state.reservation = baseReservation({
      experience: { id: "exp_1", name: "Golden Hour" },
    });
    expect(await createTimeUpgradeAuthorization(baseCreateInput())).toMatchObject({
      ok: false,
      status: 422,
      code: "EXCLUDED_EXPERIENCE",
    });
  });

  it("refuses a second active authorization while preserving history after withdrawal", async () => {
    const first = await createTimeUpgradeAuthorization(baseCreateInput());
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const dup = await createTimeUpgradeAuthorization(baseCreateInput());
    expect(dup).toMatchObject({ ok: false, status: 409, code: "TIME_UPGRADE_ALREADY_ACTIVE" });

    const revoked = await revokeTimeUpgradeAuthorization({
      venueId: "venue_1",
      reservationId: "res_1",
      authorizationId: first.authorization.id,
      reason: "Changed plans",
      now: new Date("2026-07-02T12:00:00.000Z"),
    });
    expect(revoked.ok).toBe(true);
    if (!revoked.ok) return;
    expect(revoked.authorization.status).toBe("WITHDRAWN");
    expect(revoked.authorization.withdrawalReason).toBe("Changed plans");
    expect(revoked.authorization.withdrawnAt).toBe("2026-07-02T12:00:00.000Z");

    // Re-revoking is idempotent when version is omitted.
    const revokedAgain = await revokeTimeUpgradeAuthorization({
      venueId: "venue_1",
      reservationId: "res_1",
      authorizationId: first.authorization.id,
      now: new Date("2026-07-02T13:00:00.000Z"),
    });
    expect(revokedAgain).toMatchObject({
      ok: true,
      alreadyWithdrawn: true,
      authorization: { id: first.authorization.id, status: "WITHDRAWN" },
    });

    // A new opt-in succeeds after withdrawal and history keeps both rows.
    const second = await createTimeUpgradeAuthorization(
      baseCreateInput({ now: new Date("2026-07-03T12:00:00.000Z") })
    );
    expect(second.ok).toBe(true);
    const view = await getTimeUpgradeAuthorizations({ venueId: "venue_1", reservationId: "res_1" });
    expect(view.active?.id).toBe(second.ok ? second.authorization.id : "");
    expect(view.history).toHaveLength(2);
    expect(view.history.map((h) => h.status)).toEqual(["ACTIVE", "WITHDRAWN"]);
  });

  it("handles revocation-vs-consume race so revocation before commit wins", async () => {
    const created = await createTimeUpgradeAuthorization(baseCreateInput());
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    // Simulate a concurrent revoke landing right before consume's CAS executes.
    state.beforeUpdateMany = () => {
      const row = state.rows.find((r) => r.id === created.authorization.id)!;
      row.status = "WITHDRAWN";
      row.withdrawnAt = new Date("2026-07-05T12:00:00.000Z");
      row.version = 2;
    };

    const consumed = await consumeTimeUpgradeAuthorization({
      venueId: "venue_1",
      reservationId: "res_1",
      authorizationId: created.authorization.id,
      expectedVersion: 1,
      now: new Date("2026-07-05T12:00:01.000Z"),
    });
    expect(consumed).toMatchObject({ ok: false, status: 409, code: "TIME_UPGRADE_WITHDRAWN" });
  });

  it("consumes once and safely replays idempotently on retry", async () => {
    const created = await createTimeUpgradeAuthorization(baseCreateInput());
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const first = await consumeTimeUpgradeAuthorization({
      venueId: "venue_1",
      reservationId: "res_1",
      authorizationId: created.authorization.id,
      now: new Date("2026-07-05T12:00:00.000Z"),
    });
    expect(first).toMatchObject({
      ok: true,
      alreadyConsumed: false,
      authorization: { status: "CONSUMED", version: 2 },
    });

    const replay = await consumeTimeUpgradeAuthorization({
      venueId: "venue_1",
      reservationId: "res_1",
      authorizationId: created.authorization.id,
      now: new Date("2026-07-05T12:00:05.000Z"),
    });
    expect(replay).toMatchObject({
      ok: true,
      alreadyConsumed: true,
      authorization: { status: "CONSUMED", version: 2 },
    });

    // Revoking after consume fails with 409.
    const lateRevoke = await revokeTimeUpgradeAuthorization({
      venueId: "venue_1",
      reservationId: "res_1",
      authorizationId: created.authorization.id,
    });
    expect(lateRevoke).toMatchObject({
      ok: false,
      status: 409,
      code: "TIME_UPGRADE_ALREADY_CONSUMED",
    });
  });

  it("detects expectedVersion conflict on revoke", async () => {
    const created = await createTimeUpgradeAuthorization(baseCreateInput());
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const conflict = await revokeTimeUpgradeAuthorization({
      venueId: "venue_1",
      reservationId: "res_1",
      authorizationId: created.authorization.id,
      expectedVersion: 99,
    });
    expect(conflict).toMatchObject({
      ok: false,
      status: 409,
      code: "TIME_UPGRADE_VERSION_CONFLICT",
    });
  });

  it("expires active authorizations on cutoff, cancellation, manual edit, or seating", async () => {
    const created = await createTimeUpgradeAuthorization(baseCreateInput());
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const pastCutoff = await consumeTimeUpgradeAuthorization({
      venueId: "venue_1",
      reservationId: "res_1",
      authorizationId: created.authorization.id,
      now: new Date("2026-07-10T20:00:00.000Z"), // equal to expiresAt -> expired
    });
    expect(pastCutoff).toMatchObject({ ok: false, status: 409, code: "TIME_UPGRADE_EXPIRED" });
    expect(state.rows[0]?.status).toBe("EXPIRED");
    expect(state.rows[0]?.expiredReason).toBe("cutoff");

    // Create a fresh one and expire via lifecycle helper
    const second = await createTimeUpgradeAuthorization(
      baseCreateInput({ now: new Date("2026-07-02T12:00:00.000Z") })
    );
    expect(second.ok).toBe(true);
    const expiredCount = await expireActiveTimeUpgradeAuthorizations(mockPrisma as never, {
      venueId: "venue_1",
      reservationId: "res_1",
      reason: "manual_edit",
      now: new Date("2026-07-03T12:00:00.000Z"),
    });
    expect(expiredCount).toBe(1);
    expect(state.rows[1]?.status).toBe("EXPIRED");
    expect(state.rows[1]?.expiredReason).toBe("manual_edit");
  });

  it("enforces venue isolation on revoke and consume", async () => {
    const created = await createTimeUpgradeAuthorization(baseCreateInput());
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    expect(
      await revokeTimeUpgradeAuthorization({
        venueId: "venue_other",
        reservationId: "res_1",
        authorizationId: created.authorization.id,
      })
    ).toMatchObject({ ok: false, status: 404, code: "TIME_UPGRADE_NOT_FOUND" });

    expect(
      await consumeTimeUpgradeAuthorization({
        venueId: "venue_other",
        reservationId: "res_1",
        authorizationId: created.authorization.id,
      })
    ).toMatchObject({ ok: false, status: 404, code: "TIME_UPGRADE_NOT_FOUND" });
  });

  it("locks the reservation row FOR SHARE before reading eligibility in createTimeUpgradeAuthorization", async () => {
    const result = await createTimeUpgradeAuthorization(baseCreateInput());
    expect(result.ok).toBe(true);

    const lockCallIndex = mockPrisma.$executeRaw.mock.calls.findIndex((call) => {
      const [strings, ...params] = call as [TemplateStringsArray | string[], ...unknown[]];
      const sql = Array.isArray(strings) ? strings.join("?") : String(strings);
      return (
        sql.includes('FROM "reservations"') &&
        sql.includes("FOR SHARE") &&
        params.includes("res_1") &&
        params.includes("venue_1")
      );
    });
    expect(lockCallIndex).toBeGreaterThanOrEqual(0);

    const lockOrder = mockPrisma.$executeRaw.mock.invocationCallOrder[lockCallIndex]!;
    const readOrder = mockPrisma.reservation.findFirst.mock.invocationCallOrder[0]!;
    expect(lockOrder).toBeLessThan(readOrder);
  });

  it("rejects creation when a concurrent cancellation commits while waiting on the reservation FOR SHARE lock", async () => {
    try {
      mockPrisma.$executeRaw.mockImplementation(async (strings: unknown) => {
        const sql = Array.isArray(strings) ? strings.join("?") : String(strings);
        if (sql.includes('FROM "reservations"') && sql.includes("FOR SHARE")) {
          state.reservation = baseReservation({ status: "CANCELLED" });
        }
        return 1;
      });

      const result = await createTimeUpgradeAuthorization(baseCreateInput());
      expect(result).toMatchObject({
        ok: false,
        status: 409,
        code: "RESERVATION_NOT_CONFIRMED",
      });
      expect(state.rows).toHaveLength(0);
    } finally {
      mockPrisma.$executeRaw.mockReset();
      mockPrisma.$executeRaw.mockResolvedValue(1);
    }
  });
});
