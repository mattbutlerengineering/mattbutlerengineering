import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  buildTimeUpgradeNoticeContent,
  deliverTimeUpgradeNotice,
  mergeNotificationDeliveryMeta,
  parseNotificationDeliveryMeta,
  reconcileTimeUpgradeReminders,
  timeUpgradeNoticeJobId,
  type TimeUpgradeNoticeDeps,
  type TimeUpgradeNoticeRecord,
} from "./time-upgrade-notifications.js";
import { JOB_TYPES } from "../jobs/job-types.js";

const VENUE_ID = "venue-1";
const RES_ID = "res-1";
const AUTH_ID = "auth-1";
const NOTIF_ID = "notif-1";
const NOW = new Date("2026-07-10T16:00:00.000Z");

const ORIG_START = new Date("2026-07-10T23:00:00.000Z"); // 7:00 PM EDT
const NEW_START = new Date("2026-07-10T22:00:00.000Z"); // 6:00 PM EDT
const NEW_END = new Date("2026-07-10T23:30:00.000Z"); // 7:30 PM EDT
const UPDATED_AT = new Date("2026-07-10T16:00:00.000Z");

function makeRecord(
  overrides: Partial<TimeUpgradeNoticeRecord> = {},
  payloadOverrides: Record<string, unknown> = {}
): TimeUpgradeNoticeRecord {
  const basePayload = {
    previousStartTime: ORIG_START.toISOString(),
    previousEndTime: new Date("2026-07-11T00:30:00.000Z").toISOString(),
    previousTableId: "table-orig",
    newStartTime: NEW_START.toISOString(),
    newEndTime: NEW_END.toISOString(),
    newTableId: "table-target",
    serviceDate: "2026-07-10",
    targetLocalTime: "18:00",
    ianaTimezone: "America/New_York",
    partySize: 4,
    durationMinutes: 90,
    ...payloadOverrides,
  };
  return {
    id: NOTIF_ID,
    venueId: VENUE_ID,
    reservationId: RES_ID,
    authorizationId: AUTH_ID,
    status: "PENDING",
    idempotencyKey: `time-upgrade-moved:${AUTH_ID}`,
    attempts: 0,
    lastError: null,
    sentAt: null,
    payload: basePayload,
    reservation: {
      id: RES_ID,
      venueId: VENUE_ID,
      status: "CONFIRMED",
      date: new Date("2026-07-10T00:00:00.000Z"),
      startTime: NEW_START,
      endTime: NEW_END,
      tableId: "table-target",
      partySize: 4,
      guestName: "Ada Lovelace",
      guestEmail: "ada@example.com",
      guestPhone: "+15551234567",
      communicationPreference: "email_only",
      originHost: null,
      locale: "fr-CA",
      updatedAt: UPDATED_AT,
    },
    venue: {
      id: VENUE_ID,
      name: "Bistro Noir",
      ianaTimezone: "America/New_York",
    },
    ...overrides,
  };
}

function makeDeps(
  record: TimeUpgradeNoticeRecord | null,
  overrides: Partial<TimeUpgradeNoticeDeps> = {}
) {
  let stored = record;
  const sendEmail = vi.fn().mockResolvedValue({ providerMessageId: "re_msg_1" });
  const sendSms = vi.fn().mockResolvedValue({ providerMessageId: "SM_msg_1" });
  const jobs = {
    schedule: vi.fn().mockResolvedValue("job-1"),
    cancel: vi.fn().mockResolvedValue(true),
  };
  const save = vi.fn(async (_id, _venueId, data) => {
    if (stored) {
      stored = {
        ...stored,
        status: data.status,
        attempts: data.attempts ?? stored.attempts,
        lastError: data.lastError,
        sentAt: data.sentAt !== undefined ? data.sentAt : stored.sentAt,
        payload: data.payload,
      };
    }
  });
  const claim = vi.fn(async () => {
    if (!stored || stored.status === "SENT" || stored.status === "CANCELLED") return false;
    stored = { ...stored, status: "PROCESSING" };
    return true;
  });

  const deps: TimeUpgradeNoticeDeps = {
    load: vi.fn(async () => stored),
    claim,
    save,
    sendEmail,
    sendSms,
    emailEnabled: true,
    smsEnabled: true,
    generateManageToken: () => "tok-123",
    manageBaseUrl: () => "https://example.com",
    jobs,
    now: () => NOW,
    logger: { warn: vi.fn() },
    ...overrides,
  };

  return {
    deps,
    sendEmail,
    sendSms,
    jobs,
    save,
    claim,
    getStored: () => stored,
  };
}

describe("timeUpgradeNoticeJobId", () => {
  it("builds a BullMQ-safe id without colons", () => {
    const id = timeUpgradeNoticeJobId("notif_abc");
    expect(id).toBe("time-upgrade-notice_notif_abc");
    expect(id).not.toContain(":");
  });
});

describe("buildTimeUpgradeNoticeContent (DST-safe formatting)", () => {
  it("keeps the calendar entry in the language the guest booked in (#14727)", () => {
    const content = buildTimeUpgradeNoticeContent({
      reservationId: "res-1",
      venueName: "The Oak Table",
      venueTimezone: "America/New_York",
      serviceDate: "2026-06-15",
      previousStartTime: "2026-06-15T22:00:00.000Z",
      newStartTime: "2026-06-15T23:00:00.000Z",
      newEndTime: "2026-06-16T01:00:00.000Z",
      partySize: 2,
      guestName: "Ana",
      guestEmail: "ana@example.com",
      updatedAt: "2026-06-01T00:00:00.000Z",
      manageUrl: "https://example.com/manage",
      locale: "es-MX",
    });
    expect(content.ical).toContain("SUMMARY:Reservación en The Oak Table");
  });

  const localized = (locale: string, guestName: string | null = "Ana") =>
    buildTimeUpgradeNoticeContent({
      reservationId: "res-1",
      venueName: "Tom & Ana",
      venueTimezone: "America/New_York",
      serviceDate: "2026-05-31",
      previousStartTime: "2026-06-01T03:30:00.000Z",
      newStartTime: "2026-06-01T04:30:00.000Z",
      newEndTime: "2026-06-01T06:00:00.000Z",
      partySize: 2,
      guestName,
      guestEmail: "ana@example.com",
      updatedAt: "2026-05-20T00:00:00.000Z",
      manageUrl: "https://example.com/m?token=t",
      locale,
    });

  it("writes the Spanish notice (#14739)", () => {
    const content = localized("es-MX");
    expect(content.subject).toBe("Nuevo horario: Tom & Ana, 1 de junio de 2026");
    expect(content.html).toContain("<h1>El horario de tu reservación cambió</h1>");
    expect(content.html).toContain("<p>Hola, Ana:</p>");
    expect(content.html).toContain("<strong>Tom &amp; Ana</strong> para 2 personas");
    expect(content.html).toContain("11:30 pm GMT-4 (31 de mayo de 2026)");
    expect(content.smsBody).toBe(
      "Tom & Ana: tu reservacion del 1 de junio de 2026 (2 personas) cambio de 11:30 pm GMT-4 (31 de mayo de 2026) a 12:30 am GMT-4. Administra: https://example.com/m?token=t"
    );
  });

  it("writes the French notice, naming no one when the booking has no name (#14739)", () => {
    const content = localized("fr-CA", null);
    expect(content.subject).toBe("Nouvelle heure : Tom & Ana, 1er juin 2026");
    expect(content.html).toContain("<h1>L'heure de votre réservation a changé</h1>");
    expect(content.html).toContain("<p>Bonjour,</p>");
    expect(content.html).toContain("0 h 30 HAE");
    expect(content.html).not.toMatch(/reservation at|party|previous|calendar|view/i);
    expect(content.smsBody).toContain("https://example.com/m?token=t");
    expect(content.smsBody).not.toMatch(/moved|party|Manage/);
  });

  it("formats old and new venue-local times unambiguously across the fall-back DST boundary", () => {
    // 2026-11-01 in America/New_York falls back at 2:00 AM EDT -> 1:00 AM EST.
    // Both instants display 1:30 AM locally; zone abbr disambiguates EDT vs EST.
    const content = buildTimeUpgradeNoticeContent({
      reservationId: RES_ID,
      venueName: "Bistro Noir",
      venueTimezone: "America/New_York",
      serviceDate: "2026-11-01",
      previousStartTime: "2026-11-01T06:30:00.000Z", // 1:30 AM EST
      newStartTime: "2026-11-01T05:30:00.000Z", // 1:30 AM EDT
      newEndTime: "2026-11-01T07:00:00.000Z",
      partySize: 2,
      guestName: "Grace",
      guestEmail: "grace@example.com",
      updatedAt: "2026-11-01T03:00:00.000Z",
      manageUrl: "https://example.com/hospitality/reservations/manage?token=tok-123",
    });

    expect(content.previousDisplay).toBe("1:30 AM EST");
    expect(content.newDisplay).toBe("1:30 AM EDT");
    expect(content.serviceDateDisplay).toBe("November 1, 2026");
    expect(content.html).toContain("1:30 AM EST");
    expect(content.html).toContain("1:30 AM EDT");
    expect(content.html).toContain("November 1, 2026");
    expect(content.html).toContain("token=tok-123");
    expect(content.smsBody).toContain("1:30 AM EST");
    expect(content.smsBody).toContain("1:30 AM EDT");
    expect(content.smsBody).toContain("November 1, 2026");
    expect(content.smsBody).toContain(
      "https://example.com/hospitality/reservations/manage?token=tok-123"
    );
    expect(content.ical).toContain("METHOD:REQUEST");
    expect(content.ical).toContain("UID:res-1@mbe");
    expect(content.ical).toContain("DTSTART:20261101T053000Z");
    expect(content.ical).toContain(
      `SEQUENCE:${Math.floor(Date.parse("2026-11-01T03:00:00.000Z") / 1000)}`
    );
  });

  it("names the day the guest arrives for a time after midnight (#14456)", () => {
    const move = (previousStartTime: string, newStartTime: string) =>
      buildTimeUpgradeNoticeContent({
        reservationId: RES_ID,
        venueName: "Bistro Noir",
        venueTimezone: "America/New_York",
        serviceDate: "2026-06-05",
        previousStartTime,
        newStartTime,
        newEndTime: "2026-06-06T06:30:00.000Z",
        partySize: 2,
        guestName: "Grace",
        guestEmail: "grace@example.com",
        updatedAt: UPDATED_AT.toISOString(),
        manageUrl: "https://example.com/hospitality/reservations/manage?token=tok-1",
      });
    // 1:00 AM to 12:30 AM, both on Saturday.
    const late = move("2026-06-06T05:00:00.000Z", "2026-06-06T04:30:00.000Z");
    for (const text of [late.subject, late.html, late.smsBody]) {
      expect(text).toContain("June 6, 2026");
      expect(text).not.toContain("June 5, 2026");
    }
    // 12:30 AM on Saturday to 11:30 PM on Friday: each time carries its own day.
    const earlier = move("2026-06-06T04:30:00.000Z", "2026-06-06T03:30:00.000Z");
    expect(earlier.subject).toContain("June 5, 2026");
    for (const text of [earlier.html, earlier.smsBody]) {
      expect(text).toContain("12:30 AM EDT (June 6, 2026)");
    }
  });

  it("formats EDT times correctly during summer service and escapes HTML", () => {
    const content = buildTimeUpgradeNoticeContent({
      reservationId: RES_ID,
      venueName: "Cafe <Blue>",
      venueTimezone: "America/New_York",
      serviceDate: "2026-07-10",
      previousStartTime: ORIG_START.toISOString(),
      newStartTime: NEW_START.toISOString(),
      newEndTime: NEW_END.toISOString(),
      partySize: 4,
      guestName: "<script>alert(1)</script>",
      guestEmail: "ada@example.com",
      updatedAt: UPDATED_AT.toISOString(),
      manageUrl: "https://example.com/hospitality/reservations/manage?token=tok-1",
    });

    expect(content.previousDisplay).toBe("7:00 PM EDT");
    expect(content.newDisplay).toBe("6:00 PM EDT");
    expect(content.html).toContain("Cafe &lt;Blue&gt;");
    expect(content.html).not.toContain("<script>");
  });
});

describe("reconcileTimeUpgradeReminders", () => {
  it("replaces future reminders and move-cancels ones whose new fire time has passed", async () => {
    const jobs = {
      cancel: vi.fn().mockResolvedValue(true),
      schedule: vi.fn().mockResolvedValue("job-id"),
      replaceIfPresent: vi.fn().mockResolvedValue(true),
    };
    // 6 hours before start: 24h reminder is in the past (move-cancel), 2h reminder is in 4h (replace).
    const now = new Date("2026-07-10T16:00:00.000Z");
    await reconcileTimeUpgradeReminders(
      jobs,
      { id: RES_ID, venueId: VENUE_ID, startTime: NEW_START.toISOString() },
      now
    );

    expect(jobs.cancel).toHaveBeenCalledWith(`${JOB_TYPES.BOOKING_REMINDER}_${RES_ID}`, {
      forMove: true,
      venueId: VENUE_ID,
    });
    expect(jobs.replaceIfPresent).toHaveBeenCalledTimes(1);
    expect(jobs.replaceIfPresent).toHaveBeenCalledWith(
      JOB_TYPES.DAY_OF_REMINDER,
      { reservationId: RES_ID, venueId: VENUE_ID },
      4 * 60 * 60 * 1000,
      `${JOB_TYPES.DAY_OF_REMINDER}_${RES_ID}`
    );
  });
});

describe("deliverTimeUpgradeNotice", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps the venue's saved address in the updated calendar entry (#14718)", async () => {
    const address = {
      line1: "1 Oak St",
      city: "Portland",
      region: "OR",
      postalCode: "97201",
      country: "US",
    };
    const venue = {
      id: VENUE_ID,
      name: "Bistro Noir",
      ianaTimezone: "America/New_York",
      settings: { profile: { address } },
    };
    const harness = makeDeps(makeRecord({ venue }));

    await deliverTimeUpgradeNotice({ notificationId: NOTIF_ID, venueId: VENUE_ID }, harness.deps, {
      isFinalAttempt: true,
    });

    expect(harness.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        ical: expect.stringContaining("LOCATION:Bistro Noir\\, 1 Oak St\\, Portland"),
      })
    );
  });

  it("delivers via email with provider evidence and idempotency key, then suppresses duplicate retries", async () => {
    const harness = makeDeps(makeRecord());

    const first = await deliverTimeUpgradeNotice(
      { notificationId: NOTIF_ID, venueId: VENUE_ID },
      harness.deps,
      { isFinalAttempt: true }
    );
    expect(first).toEqual({ outcome: "sent", deliveredChannels: ["email"] });
    expect(harness.sendEmail).toHaveBeenCalledTimes(1);
    expect(harness.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "ada@example.com",
        idempotencyKey: `time-upgrade-moved:${AUTH_ID}:email`,
        icalMethod: "REQUEST",
        ical: expect.stringContaining("SUMMARY:Réservation chez Bistro Noir"),
      })
    );
    expect(harness.sendSms).not.toHaveBeenCalled();

    const stored = harness.getStored()!;
    expect(stored.status).toBe("SENT");
    expect(stored.attempts).toBe(1);
    expect(stored.lastError).toBeNull();
    const meta = parseNotificationDeliveryMeta(stored.payload);
    expect(meta.channels?.email).toEqual({
      status: "sent",
      providerMessageId: "re_msg_1",
      attemptedAt: NOW.toISOString(),
    });
    expect(meta.calendarUpdated).toBe(true);
    expect(meta.remindersReconciled).toBe(true);

    // Duplicate event / retry job -> single logical notice (no second send).
    const second = await deliverTimeUpgradeNotice(
      { notificationId: NOTIF_ID, venueId: VENUE_ID },
      harness.deps,
      { isFinalAttempt: true }
    );
    expect(second).toEqual({ outcome: "already_final" });
    expect(harness.sendEmail).toHaveBeenCalledTimes(1);
  });

  it("honors sms_only preference and falls back to email when SMS is disabled", async () => {
    const smsHarness = makeDeps(
      makeRecord({
        reservation: {
          ...makeRecord().reservation!,
          communicationPreference: "sms_only",
        },
      })
    );
    const smsRes = await deliverTimeUpgradeNotice(
      { notificationId: NOTIF_ID, venueId: VENUE_ID },
      smsHarness.deps,
      { isFinalAttempt: true }
    );
    expect(smsRes).toEqual({ outcome: "sent", deliveredChannels: ["sms"] });
    expect(smsHarness.sendSms).toHaveBeenCalledTimes(1);
    expect(smsHarness.sendEmail).not.toHaveBeenCalled();

    const fallbackHarness = makeDeps(
      makeRecord({
        reservation: {
          ...makeRecord().reservation!,
          communicationPreference: "sms_only",
        },
      }),
      { smsEnabled: false }
    );
    const fallbackRes = await deliverTimeUpgradeNotice(
      { notificationId: NOTIF_ID, venueId: VENUE_ID },
      fallbackHarness.deps,
      { isFinalAttempt: true }
    );
    expect(fallbackRes).toEqual({ outcome: "sent", deliveredChannels: ["email"] });
    expect(fallbackHarness.sendEmail).toHaveBeenCalledTimes(1);
    expect(fallbackHarness.sendSms).not.toHaveBeenCalled();
  });

  it("handles partial delivery on retry without re-sending already delivered channel", async () => {
    const record = makeRecord({
      reservation: {
        ...makeRecord().reservation!,
        communicationPreference: "both",
      },
    });
    const harness = makeDeps(record);
    harness.sendSms.mockRejectedValueOnce(new Error("Twilio 503 temporary outage"));

    await expect(
      deliverTimeUpgradeNotice({ notificationId: NOTIF_ID, venueId: VENUE_ID }, harness.deps, {
        isFinalAttempt: false,
      })
    ).rejects.toThrow("Twilio 503");

    expect(harness.sendEmail).toHaveBeenCalledTimes(1);
    expect(harness.sendSms).toHaveBeenCalledTimes(1);
    expect(harness.getStored()?.status).toBe("PENDING");
    expect(parseNotificationDeliveryMeta(harness.getStored()?.payload).deliveredChannels).toEqual([
      "email",
    ]);

    // Retry succeeds on SMS without re-sending email.
    const retry = await deliverTimeUpgradeNotice(
      { notificationId: NOTIF_ID, venueId: VENUE_ID },
      harness.deps,
      { isFinalAttempt: true }
    );
    expect(retry).toEqual({ outcome: "sent", deliveredChannels: ["email", "sms"] });
    expect(harness.sendEmail).toHaveBeenCalledTimes(1);
    expect(harness.sendSms).toHaveBeenCalledTimes(2);
    expect(harness.getStored()?.status).toBe("SENT");
  });

  it("records FAILED on provider timeout and never reverses the committed reservation", async () => {
    vi.useFakeTimers();
    const record = makeRecord();
    const harness = makeDeps(record, { providerTimeoutMs: 50 });
    harness.sendEmail.mockImplementation(
      () => new Promise(() => undefined) // hangs forever
    );

    const promise = deliverTimeUpgradeNotice(
      { notificationId: NOTIF_ID, venueId: VENUE_ID },
      harness.deps,
      { isFinalAttempt: true }
    );
    await vi.advanceTimersByTimeAsync(60);
    const result = await promise;

    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") {
      expect(result.reason).toContain("timed out");
      expect(result.failedChannels).toEqual(["email"]);
    }
    const stored = harness.getStored()!;
    expect(stored.status).toBe("FAILED");
    expect(stored.lastError).toContain("timed out");
    // Reservation snapshot remains at the committed upgraded time.
    expect(stored.reservation?.startTime).toEqual(NEW_START);
  });

  it("suppresses delayed stale notice when reservation was cancelled before send", async () => {
    const record = makeRecord({
      reservation: {
        ...makeRecord().reservation!,
        status: "CANCELLED",
      },
    });
    const harness = makeDeps(record);

    const result = await deliverTimeUpgradeNotice(
      { notificationId: NOTIF_ID, venueId: VENUE_ID },
      harness.deps,
      { isFinalAttempt: true }
    );
    expect(result).toEqual({ outcome: "suppressed", reason: "reservation_cancelled" });
    expect(harness.sendEmail).not.toHaveBeenCalled();
    expect(harness.sendSms).not.toHaveBeenCalled();
    expect(harness.getStored()?.status).toBe("CANCELLED");
    expect(parseNotificationDeliveryMeta(harness.getStored()?.payload).suppressedReason).toBe(
      "reservation_cancelled"
    );
  });

  it("suppresses delayed stale notice when reservation was later edited to a different time", async () => {
    const record = makeRecord({
      reservation: {
        ...makeRecord().reservation!,
        startTime: new Date("2026-07-10T21:00:00.000Z"),
      },
    });
    const harness = makeDeps(record);

    const result = await deliverTimeUpgradeNotice(
      { notificationId: NOTIF_ID, venueId: VENUE_ID },
      harness.deps,
      { isFinalAttempt: true }
    );
    expect(result).toEqual({ outcome: "suppressed", reason: "reservation_modified" });
    expect(harness.sendEmail).not.toHaveBeenCalled();
    expect(harness.sendSms).not.toHaveBeenCalled();
    expect(harness.getStored()?.status).toBe("CANCELLED");
  });

  it.each([
    ["table", { tableId: "table-other" }],
    ["end time", { endTime: new Date(NEW_END.getTime() + 30 * 60_000) }],
  ])("still tells the guest when only the %s changed since (#14609)", async (_what, edit) => {
    const harness = makeDeps(
      makeRecord({ reservation: { ...makeRecord().reservation!, ...edit } })
    );

    const result = await deliverTimeUpgradeNotice(
      { notificationId: NOTIF_ID, venueId: VENUE_ID },
      harness.deps,
      { isFinalAttempt: true }
    );

    expect(result).toEqual({ outcome: "sent", deliveredChannels: ["email"] });
  });

  it("fails cleanly without sending when no usable channel remains at send time", async () => {
    const record = makeRecord({
      reservation: {
        ...makeRecord().reservation!,
        guestEmail: null,
        guestPhone: null,
      },
    });
    const harness = makeDeps(record);

    const result = await deliverTimeUpgradeNotice(
      { notificationId: NOTIF_ID, venueId: VENUE_ID },
      harness.deps,
      { isFinalAttempt: true }
    );
    expect(result).toEqual({
      outcome: "failed",
      reason: "no_supported_channel",
      deliveredChannels: [],
      failedChannels: [],
    });
    expect(harness.getStored()?.status).toBe("FAILED");
    expect(harness.sendEmail).not.toHaveBeenCalled();
    expect(harness.sendSms).not.toHaveBeenCalled();
  });

  it("round-trips manualFollowUp metadata without dropping delivery evidence", () => {
    const merged = mergeNotificationDeliveryMeta(
      { serviceDate: "2026-07-10" },
      {
        deliveredChannels: ["email"],
        manualFollowUp: {
          resolvedAt: "2026-07-10T17:00:00.000Z",
          resolvedBy: "staff-1",
          note: "Called guest directly",
        },
      }
    );
    expect(parseNotificationDeliveryMeta(merged)).toEqual({
      deliveredChannels: ["email"],
      manualFollowUp: {
        resolvedAt: "2026-07-10T17:00:00.000Z",
        resolvedBy: "staff-1",
        note: "Called guest directly",
      },
    });
  });
});
