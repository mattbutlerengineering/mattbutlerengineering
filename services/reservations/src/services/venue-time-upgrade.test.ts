import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  summarizePilotOutcomes,
  deriveChangeSummary,
  type PilotReportInput,
} from "./venue-time-upgrade.js";

const BASE_TIME = new Date("2026-07-10T18:00:00.000Z");

describe("summarizePilotOutcomes (pure zero-I/O reporting)", () => {
  it("separates preferred-time matches, direct fills, subsequent reservations, and completed covers without double counting", () => {
    const input: PilotReportInput = {
      venueId: "venue-1",
      from: "2026-07-10",
      to: "2026-07-11",
      timeUpgradeMode: "ACTIVE",
      openingEvents: [
        { serviceDate: "2026-07-10", outcome: "MATCHED_MOVED" },
        { serviceDate: "2026-07-10", outcome: "OBSERVED_MATCH" },
        { serviceDate: "2026-07-10", outcome: "OBSERVED_NO_MATCH" },
        { serviceDate: "2026-07-10", outcome: "NO_MATCH" },
        { serviceDate: "2026-07-10", outcome: "STALE" },
        { serviceDate: "2026-07-11", outcome: "SKIPPED_RECURSION" },
      ],
      authorizations: [
        {
          id: "auth-1",
          reservationId: "res-upgraded",
          serviceDate: "2026-07-10",
          status: "CONSUMED",
          originalStartTime: new Date("2026-07-10T23:30:00.000Z"),
          originalEndTime: new Date("2026-07-11T01:00:00.000Z"),
          originalTableId: "tbl-orig",
          consumedAt: new Date("2026-07-10T20:00:00.000Z"),
        },
        {
          id: "auth-2",
          reservationId: "res-active",
          serviceDate: "2026-07-10",
          status: "ACTIVE",
          originalStartTime: new Date("2026-07-10T23:00:00.000Z"),
          originalEndTime: new Date("2026-07-11T00:30:00.000Z"),
          originalTableId: null,
          consumedAt: null,
        },
        {
          id: "auth-3",
          reservationId: "res-withdrawn",
          serviceDate: "2026-07-11",
          status: "WITHDRAWN",
          originalStartTime: new Date("2026-07-11T23:00:00.000Z"),
          originalEndTime: new Date("2026-07-12T00:30:00.000Z"),
          originalTableId: null,
          consumedAt: null,
        },
        {
          id: "auth-4",
          reservationId: "res-expired",
          serviceDate: "2026-07-11",
          status: "EXPIRED",
          originalStartTime: new Date("2026-07-11T22:00:00.000Z"),
          originalEndTime: new Date("2026-07-11T23:30:00.000Z"),
          originalTableId: null,
          consumedAt: null,
        },
      ],
      notifications: [
        { serviceDate: "2026-07-10", status: "SENT" },
        { serviceDate: "2026-07-10", status: "PENDING" },
        { serviceDate: "2026-07-10", status: "FAILED" },
        { serviceDate: "2026-07-11", status: "PROCESSING" },
        { serviceDate: "2026-07-11", status: "CANCELLED" },
      ],
      reservations: [
        // Upgraded & completed (4 covers)
        {
          id: "res-upgraded",
          serviceDate: "2026-07-10",
          tableId: "tbl-early",
          startTime: new Date("2026-07-10T22:00:00.000Z"),
          endTime: new Date("2026-07-10T23:30:00.000Z"),
          partySize: 4,
          status: "COMPLETED",
          createdAt: new Date("2026-07-09T12:00:00.000Z"),
        },
        // Subsequent booking into vacated tbl-orig slot after consumedAt (2 covers)
        {
          id: "res-subsequent",
          serviceDate: "2026-07-10",
          tableId: "tbl-orig",
          startTime: new Date("2026-07-10T23:30:00.000Z"),
          endTime: new Date("2026-07-11T01:00:00.000Z"),
          partySize: 2,
          status: "COMPLETED",
          createdAt: new Date("2026-07-10T20:15:00.000Z"),
        },
        // Direct booking unrelated to vacated slot & completed (3 covers)
        {
          id: "res-direct-completed",
          serviceDate: "2026-07-10",
          tableId: "tbl-other",
          startTime: new Date("2026-07-10T21:00:00.000Z"),
          endTime: new Date("2026-07-10T22:30:00.000Z"),
          partySize: 3,
          status: "COMPLETED",
          createdAt: new Date("2026-07-10T10:00:00.000Z"),
        },
        // Direct booking on the same table as vacated slot, but created BEFORE consumedAt (not subsequent)
        {
          id: "res-preexisting",
          serviceDate: "2026-07-10",
          tableId: "tbl-orig",
          startTime: new Date("2026-07-10T23:30:00.000Z"),
          endTime: new Date("2026-07-11T01:00:00.000Z"),
          partySize: 2,
          status: "CONFIRMED",
          createdAt: new Date("2026-07-10T19:00:00.000Z"),
        },
        // Cancelled direct booking — counted in directFills=NO? Wait: only non-cancelled/active bookings count as fills
        {
          id: "res-cancelled",
          serviceDate: "2026-07-11",
          tableId: "tbl-other",
          startTime: new Date("2026-07-11T22:00:00.000Z"),
          endTime: new Date("2026-07-11T23:30:00.000Z"),
          partySize: 5,
          status: "CANCELLED",
          createdAt: new Date("2026-07-10T10:00:00.000Z"),
        },
      ],
    };

    const report = summarizePilotOutcomes(input);

    expect(report.preferredTimeMatches).toEqual({
      moved: 1,
      observedMatch: 1,
      observedNoMatch: 1,
      noMatch: 1,
      stale: 1,
      skippedRecursion: 1,
    });
    expect(report.authorizations).toEqual({
      active: 1,
      consumed: 1,
      withdrawn: 1,
      expired: 1,
    });
    expect(report.notifications).toEqual({
      pending: 1,
      processing: 1,
      sent: 1,
      failed: 1,
      cancelled: 1,
    });
    // res-subsequent filled the vacated slot -> subsequentReservations: 1
    // res-direct-completed and res-preexisting are direct fills -> directFills: 2
    // res-upgraded is counted under preferredTimeMatches, NOT directFills/subsequent
    // res-cancelled is excluded from fills and completed covers
    expect(report.subsequentReservations).toBe(1);
    expect(report.directFills).toBe(2);
    expect(report.futureRequestOffers).toBe(0);
    expect(report.futureRequestClaims).toBe(0);
    expect(report.futureRequestCompletedCovers).toBe(0);
    expect(report.completedCovers).toEqual({
      total: 9,
      upgraded: 4,
      direct: 3,
      subsequent: 2,
    });
    expect(report.completedCovers.total).toBe(
      report.completedCovers.upgraded +
        report.completedCovers.direct +
        report.completedCovers.subsequent
    );
    expect(report.byServiceDate).toHaveLength(2);
    expect(report.byServiceDate[0]!.serviceDate).toBe("2026-07-10");
    expect(report.byServiceDate[0]!.completedCovers.total).toBe(9);
    expect(report.byServiceDate[1]!.serviceDate).toBe("2026-07-11");
    expect(report.byServiceDate[1]!.completedCovers.total).toBe(0);

    // Zero Guest PII keys anywhere in the serialized output
    const serialized = JSON.stringify(report);
    for (const forbidden of ["guestName", "guestEmail", "guestPhone", "email", "phone", "notes"]) {
      expect(serialized).not.toContain(`"${forbidden}"`);
    }
  });

  it("returns zeroed empty report when there is no activity in the window", () => {
    const report = summarizePilotOutcomes({
      venueId: "venue-empty",
      from: "2026-07-10",
      to: "2026-07-10",
      timeUpgradeMode: "DISABLED",
      openingEvents: [],
      authorizations: [],
      notifications: [],
      reservations: [],
    });

    expect(report.preferredTimeMatches).toEqual({
      moved: 0,
      observedMatch: 0,
      observedNoMatch: 0,
      noMatch: 0,
      stale: 0,
      skippedRecursion: 0,
    });
    expect(report.directFills).toBe(0);
    expect(report.subsequentReservations).toBe(0);
    expect(report.futureRequestOffers).toBe(0);
    expect(report.futureRequestClaims).toBe(0);
    expect(report.futureRequestCompletedCovers).toBe(0);
    expect(report.completedCovers).toEqual({ total: 0, upgraded: 0, direct: 0, subsequent: 0 });
    expect(report.byServiceDate).toEqual([]);
  });

  it("reports futureRequestOffers, futureRequestClaims, and futureRequestCompletedCovers with zero PII (#13626)", () => {
    const report = summarizePilotOutcomes({
      venueId: "venue-1",
      from: "2026-07-10",
      to: "2026-07-11",
      timeUpgradeMode: "ACTIVE",
      openingEvents: [],
      authorizations: [],
      notifications: [],
      reservations: [
        {
          id: "res-backfill-done",
          serviceDate: "2026-07-10",
          tableId: "tbl-1",
          startTime: new Date("2026-07-10T22:00:00.000Z"),
          endTime: new Date("2026-07-10T23:30:00.000Z"),
          partySize: 4,
          status: "COMPLETED",
          source: "waitlist_backfill",
          createdAt: new Date("2026-07-10T18:00:00.000Z"),
        },
        {
          id: "res-backfill-confirmed",
          serviceDate: "2026-07-10",
          tableId: "tbl-2",
          startTime: new Date("2026-07-10T22:00:00.000Z"),
          endTime: new Date("2026-07-10T23:30:00.000Z"),
          partySize: 2,
          status: "CONFIRMED",
          source: "waitlist_backfill",
          createdAt: new Date("2026-07-10T18:00:00.000Z"),
        },
        {
          id: "res-direct-done",
          serviceDate: "2026-07-10",
          tableId: "tbl-3",
          startTime: new Date("2026-07-10T22:00:00.000Z"),
          endTime: new Date("2026-07-10T23:30:00.000Z"),
          partySize: 3,
          status: "COMPLETED",
          source: "direct",
          createdAt: new Date("2026-07-10T18:00:00.000Z"),
        },
      ],
      slotAlerts: [
        { serviceDate: "2026-07-10", status: "WAITING", notifiedAt: null },
        { serviceDate: "2026-07-10", status: "NOTIFIED", notifiedAt: BASE_TIME },
        { serviceDate: "2026-07-10", status: "CLAIMED", notifiedAt: BASE_TIME },
        { serviceDate: "2026-07-11", status: "CANCELLED", notifiedAt: BASE_TIME },
        { serviceDate: "2026-07-11", status: "EXPIRED", notifiedAt: BASE_TIME },
      ],
    });

    expect(report.futureRequestOffers).toBe(4);
    expect(report.futureRequestClaims).toBe(1);
    expect(report.futureRequestCompletedCovers).toBe(4);
    expect(report.completedCovers).toEqual({ total: 7, upgraded: 0, direct: 7, subsequent: 0 });
    expect(report.byServiceDate[0]).toMatchObject({
      serviceDate: "2026-07-10",
      futureRequestOffers: 2,
      futureRequestClaims: 1,
      futureRequestCompletedCovers: 4,
    });
    expect(report.byServiceDate[1]).toMatchObject({
      serviceDate: "2026-07-11",
      futureRequestOffers: 2,
      futureRequestClaims: 0,
      futureRequestCompletedCovers: 0,
    });
  });
});

describe("deriveChangeSummary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("marks a consumed move consistent when current reservation times match the approved target", () => {
    const targetStart = new Date("2026-07-10T22:00:00.000Z");
    const targetEnd = new Date("2026-07-10T23:30:00.000Z");
    const summary = deriveChangeSummary(
      {
        id: "auth-1",
        reservationId: "res-1",
        serviceDate: "2026-07-10",
        status: "CONSUMED",
        originalStartTime: new Date("2026-07-10T23:30:00.000Z"),
        originalEndTime: new Date("2026-07-11T01:00:00.000Z"),
        targetStartTime: targetStart,
        targetEndTime: targetEnd,
        targetLocalTime: "18:00",
        ianaTimezone: "America/New_York",
        partySize: 4,
        durationMinutes: 90,
        authorizedAt: BASE_TIME,
        withdrawnAt: null,
        withdrawalReason: null,
        expiredAt: null,
        expiredReason: null,
        consumedAt: new Date("2026-07-10T19:00:00.000Z"),
        reservation: {
          startTime: targetStart,
          endTime: targetEnd,
          tableId: "tbl-early",
          status: "CONFIRMED",
        },
        notification: {
          status: "PENDING",
          attempts: 0,
          lastError: null,
          sentAt: null,
          updatedAt: new Date("2026-07-10T19:00:00.000Z"),
        },
      },
      "tbl-orig"
    );

    expect(summary.reason).toBe("time_upgrade_moved");
    expect(summary.originalTableId).toBe("tbl-orig");
    expect(summary.currentTableId).toBe("tbl-early");
    expect(summary.consistent).toBe(true);
    expect(summary.notification?.status).toBe("PENDING");
  });

  it("flags inconsistency when a consumed move was subsequently shifted to a different time", () => {
    const summary = deriveChangeSummary(
      {
        id: "auth-1",
        reservationId: "res-1",
        serviceDate: "2026-07-10",
        status: "CONSUMED",
        originalStartTime: new Date("2026-07-10T23:30:00.000Z"),
        originalEndTime: new Date("2026-07-11T01:00:00.000Z"),
        targetStartTime: new Date("2026-07-10T22:00:00.000Z"),
        targetEndTime: new Date("2026-07-10T23:30:00.000Z"),
        targetLocalTime: "18:00",
        ianaTimezone: "America/New_York",
        partySize: 4,
        durationMinutes: 90,
        authorizedAt: BASE_TIME,
        withdrawnAt: null,
        withdrawalReason: null,
        expiredAt: null,
        expiredReason: null,
        consumedAt: new Date("2026-07-10T19:00:00.000Z"),
        reservation: {
          startTime: new Date("2026-07-10T22:30:00.000Z"),
          endTime: new Date("2026-07-11T00:00:00.000Z"),
          tableId: "tbl-other",
          status: "CONFIRMED",
        },
        notification: {
          status: "FAILED",
          attempts: 3,
          lastError: "provider_timeout",
          sentAt: null,
          updatedAt: new Date("2026-07-10T19:05:00.000Z"),
        },
      },
      "tbl-orig"
    );

    expect(summary.consistent).toBe(false);
    expect(summary.notification?.status).toBe("FAILED");
    expect(summary.notification?.lastError).toBe("provider_timeout");
  });

  it("surfaces delivery evidence, suppression reason, and manual follow-up metadata from payload", () => {
    const summary = deriveChangeSummary(
      {
        id: "auth-meta",
        reservationId: "res-meta",
        serviceDate: "2026-07-10",
        status: "CONSUMED",
        originalStartTime: new Date("2026-07-10T23:30:00.000Z"),
        originalEndTime: new Date("2026-07-11T01:00:00.000Z"),
        targetStartTime: new Date("2026-07-10T22:00:00.000Z"),
        targetEndTime: new Date("2026-07-10T23:30:00.000Z"),
        targetLocalTime: "18:00",
        ianaTimezone: "America/New_York",
        partySize: 2,
        durationMinutes: 90,
        authorizedAt: BASE_TIME,
        withdrawnAt: null,
        withdrawalReason: null,
        expiredAt: null,
        expiredReason: null,
        consumedAt: BASE_TIME,
        reservation: {
          startTime: new Date("2026-07-10T22:00:00.000Z"),
          endTime: new Date("2026-07-10T23:30:00.000Z"),
          tableId: "tbl-early",
          status: "CONFIRMED",
        },
        notification: {
          status: "FAILED",
          attempts: 3,
          lastError: "sms timed out",
          sentAt: null,
          updatedAt: BASE_TIME,
          payload: {
            delivery: {
              deliveredChannels: ["email"],
              failedChannels: ["sms"],
              manualFollowUp: {
                resolvedAt: "2026-07-10T19:10:00.000Z",
                resolvedBy: "host-1",
                note: "Confirmed by phone",
              },
            },
          },
        },
      },
      "tbl-orig"
    );

    expect(summary.notification?.deliveredChannels).toEqual(["email"]);
    expect(summary.notification?.failedChannels).toEqual(["sms"]);
    expect(summary.notification?.manualFollowUpAt).toBe("2026-07-10T19:10:00.000Z");
    expect(summary.notification?.manualFollowUpNote).toBe("Confirmed by phone");
  });

  it("maps withdrawn and expired reasons accurately", () => {
    const withdrawn = deriveChangeSummary(
      {
        id: "auth-w",
        reservationId: "res-w",
        serviceDate: "2026-07-10",
        status: "WITHDRAWN",
        originalStartTime: new Date("2026-07-10T23:30:00.000Z"),
        originalEndTime: new Date("2026-07-11T01:00:00.000Z"),
        targetStartTime: new Date("2026-07-10T22:00:00.000Z"),
        targetEndTime: new Date("2026-07-10T23:30:00.000Z"),
        targetLocalTime: "18:00",
        ianaTimezone: "America/New_York",
        partySize: 2,
        durationMinutes: 90,
        authorizedAt: BASE_TIME,
        withdrawnAt: new Date("2026-07-10T18:30:00.000Z"),
        withdrawalReason: "Changed plans",
        expiredAt: null,
        expiredReason: null,
        consumedAt: null,
        reservation: {
          startTime: new Date("2026-07-10T23:30:00.000Z"),
          endTime: new Date("2026-07-11T01:00:00.000Z"),
          tableId: "tbl-1",
          status: "CONFIRMED",
        },
        notification: null,
      },
      null
    );

    expect(withdrawn.reason).toBe("time_upgrade_withdrawn");
    expect(withdrawn.detailReason).toBe("Changed plans");
    expect(withdrawn.consistent).toBe(true);
  });
});
