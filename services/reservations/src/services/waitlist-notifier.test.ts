import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createWaitlistNotifier,
  SmsDeliveryFailedError,
  SmsNotConfiguredError,
  validatePhone,
} from "./waitlist-notifier.js";
import type { WaitlistNotifierDeps } from "./waitlist-notifier.js";
import { runWithVenueContext } from "./venue-context-store.js";
import { JobQueueUnavailableError } from "./notifier-runtime.js";

// ─── Mocks ──────────────────────────────────────────────────────────────────

const mockSendWaitlistAdded = vi.fn().mockResolvedValue(undefined);
const mockSendWaitlistPositionUpdate = vi.fn().mockResolvedValue(undefined);
const mockSendWaitlistTableReady = vi.fn().mockResolvedValue(undefined);
const mockSchedule = vi.fn().mockResolvedValue("job-123");
const mockExpire = vi.fn().mockResolvedValue(null);
const mockListWaiting = vi.fn().mockResolvedValue([]);
const mockNotifyTableReady = vi.fn().mockResolvedValue(undefined);
const mockMarkNotified = vi.fn().mockResolvedValue({ id: "entry-1", venueId: "venue-1" });
const mockRevertNotified = vi.fn().mockResolvedValue({ id: "entry-1" });

function buildDeps(overrides: Partial<WaitlistNotifierDeps> = {}): WaitlistNotifierDeps {
  return {
    smsAdapter: {
      sendWaitlistAdded: mockSendWaitlistAdded,
      sendWaitlistPositionUpdate: mockSendWaitlistPositionUpdate,
      sendWaitlistTableReady: mockSendWaitlistTableReady,
      sendBookingReminder: vi.fn(),
      sendClosureNotice: vi.fn(),
      sendWaitlistUpdate: vi.fn(),
      sendWinbackMessage: vi.fn(),
    },
    scheduler: {
      schedule: mockSchedule,
    },
    expireEntry: mockExpire,
    listWaiting: mockListWaiting,
    notifyTableReady: mockNotifyTableReady,
    markNotified: mockMarkNotified,
    revertNotified: mockRevertNotified,
    logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

// ─── validatePhone ─────────────────────────────────────────────────────────

describe("validatePhone", () => {
  it("accepts E.164 format", () => {
    expect(validatePhone("+15551234567")).toBe(true);
    expect(validatePhone("+447911123456")).toBe(true);
  });

  it("accepts 10-digit US numbers without country code", () => {
    expect(validatePhone("5551234567")).toBe(true);
    expect(validatePhone("555-123-4567")).toBe(true);
  });

  it("rejects empty string", () => {
    expect(validatePhone("")).toBe(false);
  });

  it("rejects strings with fewer than 7 digits", () => {
    expect(validatePhone("123456")).toBe(false);
  });
});

describe("WaitlistNotifier guest language (#14763)", () => {
  const guest = { id: "entry-1", guestPhone: "+15551234567", guestName: "Ana", locale: "es-MX" };
  const spanish = expect.objectContaining({ locale: "es-MX" });

  it("passes it on in every text", async () => {
    const sendTimeWaitlistOffer = vi.fn().mockResolvedValue(undefined);
    const deps = buildDeps();
    const notifier = createWaitlistNotifier({
      ...deps,
      smsAdapter: { ...deps.smsAdapter!, sendTimeWaitlistOffer },
    });

    await notifier.notifyAdded({ ...guest, position: 2, estimatedWaitMinutes: 10 });
    await notifier.notifyPositionUpdate({
      ...guest,
      previousPosition: 2,
      newPosition: 1,
      estimatedWaitMinutes: 5,
    });
    await notifier.notifyTableReady({ ...guest, venueId: "venue-1" });
    await notifier.notifyTimeWaitlistOffer!({
      ...guest,
      venueId: "venue-1",
      venueName: "Oak",
      venueSlug: "oak",
      serviceDate: "2026-06-15",
      requestedTime: "19:00",
      partySize: 2,
      claimToken: "tok",
    });

    expect(mockSendWaitlistAdded).toHaveBeenCalledWith(spanish);
    expect(mockSendWaitlistPositionUpdate).toHaveBeenCalledWith(spanish);
    expect(mockSendWaitlistTableReady).toHaveBeenCalledWith(spanish);
    expect(sendTimeWaitlistOffer).toHaveBeenCalledWith(spanish);
  });

  it("passes it on in the table-ready email", async () => {
    const sendWaitlistTableReady = vi.fn().mockResolvedValue(undefined);
    const notifier = createWaitlistNotifier(
      buildDeps({ smsAdapter: null, emailAdapter: { emailEnabled: true, sendWaitlistTableReady } })
    );

    await notifier.notifyTableReady({
      ...guest,
      guestEmail: "ana@example.com",
      venueId: "venue-1",
    });

    expect(sendWaitlistTableReady).toHaveBeenCalledWith(spanish);
  });

  it("keeps it when a claim window runs out and the next party is called", async () => {
    mockExpire.mockResolvedValueOnce({ venueId: "venue-1" });
    mockListWaiting.mockResolvedValueOnce([guest]);
    mockNotifyTableReady.mockResolvedValueOnce(true);

    await createWaitlistNotifier(buildDeps()).handleExpiry({ waitlistEntryId: "entry-0" });

    expect(mockNotifyTableReady).toHaveBeenCalledWith(spanish);
  });
});

// ─── notifyAdded ──────────────────────────────────────────────────────────

describe("WaitlistNotifier.notifyAdded", () => {
  it("sends waitlist-added SMS with position and estimated wait", async () => {
    const notifier = createWaitlistNotifier(buildDeps());

    await notifier.notifyAdded({
      id: "entry-1",
      guestPhone: "+15551234567",
      guestName: "Alice",
      position: 3,
      estimatedWaitMinutes: 45,
    });

    expect(mockSendWaitlistAdded).toHaveBeenCalledOnce();
    expect(mockSendWaitlistAdded).toHaveBeenCalledWith({
      guestPhone: "+15551234567",
      guestName: "Alice",
      position: 3,
      estimatedWaitMinutes: 45,
      venueName: null,
    });
  });

  it("logs but does not throw when SMS send fails", async () => {
    const logger = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
    mockSendWaitlistAdded.mockRejectedValueOnce(new Error("Twilio 429"));
    const notifier = createWaitlistNotifier(buildDeps({ logger }));

    await expect(
      notifier.notifyAdded({
        id: "entry-1",
        guestPhone: "+15551234567",
        guestName: "Alice",
        position: 1,
        estimatedWaitMinutes: 30,
      })
    ).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error) }),
      "waitlist SMS failed: added"
    );
  });

  it("no-ops when smsAdapter is null", async () => {
    const notifier = createWaitlistNotifier(buildDeps({ smsAdapter: null }));

    await expect(
      notifier.notifyAdded({
        id: "entry-1",
        guestPhone: "+15551234567",
        guestName: "Alice",
        position: 1,
        estimatedWaitMinutes: 30,
      })
    ).resolves.toBeUndefined();
  });
});

describe("WaitlistNotifier — the venue's name in its texts (#14738)", () => {
  const guest = { id: "entry-1", guestPhone: "+15551234567", guestName: "Alice" };
  const sendAll = async (getVenueName: WaitlistNotifierDeps["getVenueName"]) => {
    const notifier = createWaitlistNotifier(buildDeps({ getVenueName }));
    await runWithVenueContext("venue-1", async () => {
      await notifier.notifyAdded({ ...guest, position: 3, estimatedWaitMinutes: 45 });
      await notifier.notifyPositionUpdate({
        ...guest,
        previousPosition: 3,
        newPosition: 2,
        estimatedWaitMinutes: 30,
      });
    });
    await notifier.notifyTableReady({ ...guest, venueId: "venue-1" });
    return [mockSendWaitlistAdded, mockSendWaitlistPositionUpdate, mockSendWaitlistTableReady];
  };

  it("passes the name to all three", async () => {
    const getVenueName = vi.fn().mockResolvedValue("The Oak Table");
    for (const send of await sendAll(getVenueName)) {
      expect(send).toHaveBeenCalledWith(expect.objectContaining({ venueName: "The Oak Table" }));
    }
    expect(getVenueName.mock.calls).toEqual([["venue-1"], ["venue-1"], ["venue-1"]]);
  });

  it("still texts the guest when the name cannot be read", async () => {
    for (const send of await sendAll(vi.fn().mockRejectedValue(new Error("db down")))) {
      expect(send).toHaveBeenCalledOnce();
    }
  });
});

// ─── notifyPositionUpdate ─────────────────────────────────────────────────

describe("WaitlistNotifier.notifyPositionUpdate", () => {
  it("sends position-update SMS when position improved by several spots", async () => {
    const notifier = createWaitlistNotifier(buildDeps());

    await notifier.notifyPositionUpdate({
      id: "entry-1",
      guestPhone: "+15551234567",
      guestName: "Alice",
      previousPosition: 5,
      newPosition: 3,
      estimatedWaitMinutes: 30,
    });

    expect(mockSendWaitlistPositionUpdate).toHaveBeenCalledOnce();
    expect(mockSendWaitlistPositionUpdate).toHaveBeenCalledWith({
      guestPhone: "+15551234567",
      guestName: "Alice",
      position: 3,
      estimatedWaitMinutes: 30,
      venueName: null,
    });
  });

  it("sends SMS when position improved by a single spot (a real queue move is always 1)", async () => {
    const notifier = createWaitlistNotifier(buildDeps());

    await notifier.notifyPositionUpdate({
      id: "entry-1",
      guestPhone: "+15551234567",
      guestName: "Alice",
      previousPosition: 4,
      newPosition: 3,
      estimatedWaitMinutes: 30,
    });

    expect(mockSendWaitlistPositionUpdate).toHaveBeenCalledOnce();
  });

  it("does NOT send SMS when position did not improve", async () => {
    const notifier = createWaitlistNotifier(buildDeps());

    await notifier.notifyPositionUpdate({
      id: "entry-1",
      guestPhone: "+15551234567",
      guestName: "Alice",
      previousPosition: 3,
      newPosition: 3,
      estimatedWaitMinutes: 30,
    });

    expect(mockSendWaitlistPositionUpdate).not.toHaveBeenCalled();
  });

  it("logs but does not throw when SMS send fails", async () => {
    const logger = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
    mockSendWaitlistPositionUpdate.mockRejectedValueOnce(new Error("Network error"));
    const notifier = createWaitlistNotifier(buildDeps({ logger }));

    await expect(
      notifier.notifyPositionUpdate({
        id: "entry-1",
        guestPhone: "+15551234567",
        guestName: "Alice",
        previousPosition: 5,
        newPosition: 2,
        estimatedWaitMinutes: 20,
      })
    ).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ err: expect.any(Error) }),
      "waitlist SMS failed: position-update"
    );
  });
});

// ─── notifyTableReady ─────────────────────────────────────────────────────

describe("WaitlistNotifier.notifyTableReady", () => {
  const FIVE_MINUTES_MS = 5 * 60 * 1000;

  it("sends table-ready SMS and schedules 5-minute expiry job carrying venueId", async () => {
    const notifier = createWaitlistNotifier(buildDeps());

    await notifier.notifyTableReady({
      id: "entry-1",
      guestPhone: "+15551234567",
      guestName: "Alice",
      venueId: "venue-1",
    });

    expect(mockSendWaitlistTableReady).toHaveBeenCalledOnce();
    expect(mockSendWaitlistTableReady).toHaveBeenCalledWith({
      guestPhone: "+15551234567",
      guestName: "Alice",
      venueName: null,
    });

    // ADR-026 §3.3 item 7: venueId travels with the job payload so the
    // WAITLIST_EXPIRY handler can run inside runWithVenueContext(venueId, …).
    expect(mockSchedule).toHaveBeenCalledOnce();
    expect(mockSchedule).toHaveBeenCalledWith(
      "waitlist-expiry",
      { waitlistEntryId: "entry-1", venueId: "venue-1" },
      FIVE_MINUTES_MS,
      "waitlist-expiry_entry-1"
    );
  });

  it("logs, reverts to waiting, skips expiry/position updates, and throws SmsDeliveryFailedError when SMS send fails (#12989)", async () => {
    const logger = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
    const providerError = new Error("Twilio down");
    mockSendWaitlistTableReady.mockRejectedValueOnce(providerError);
    mockMarkNotified.mockResolvedValueOnce({
      id: "entry-1",
      positionChanges: [
        {
          id: "entry-2",
          guestPhone: "+15550000002",
          guestName: "Bob",
          previousPosition: 2,
          newPosition: 1,
          estimatedWaitMinutes: null,
        },
      ],
    });
    const notifier = createWaitlistNotifier(buildDeps({ logger }));

    await expect(
      notifier.notifyTableReady({
        id: "entry-1",
        guestPhone: "+15551234567",
        guestName: "Alice",
        venueId: "venue-1",
      })
    ).rejects.toMatchObject({
      name: "SmsDeliveryFailedError",
      code: "sms-delivery-failed",
      cause: providerError,
    });
    // Also verify instanceof
    mockSendWaitlistTableReady.mockRejectedValueOnce(providerError);
    await expect(
      notifier.notifyTableReady({
        id: "entry-1",
        guestPhone: "+15551234567",
        guestName: "Alice",
        venueId: "venue-1",
      })
    ).rejects.toBeInstanceOf(SmsDeliveryFailedError);

    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ err: providerError }),
      "waitlist SMS failed: table-ready"
    );
    expect(mockRevertNotified).toHaveBeenCalledWith("entry-1");
    expect(mockSchedule).not.toHaveBeenCalled();
    expect(mockSendWaitlistPositionUpdate).not.toHaveBeenCalled();
  });

  it("throws SmsNotConfiguredError without marking notified or scheduling expiry when smsAdapter is null (#12989)", async () => {
    const notifier = createWaitlistNotifier(buildDeps({ smsAdapter: null }));

    await expect(
      notifier.notifyTableReady({
        id: "entry-1",
        guestPhone: "+15551234567",
        guestName: "Alice",
        venueId: "venue-1",
      })
    ).rejects.toBeInstanceOf(SmsNotConfiguredError);

    expect(mockMarkNotified).not.toHaveBeenCalled();
    expect(mockSendWaitlistTableReady).not.toHaveBeenCalled();
    expect(mockSchedule).not.toHaveBeenCalled();
    expect(mockRevertNotified).not.toHaveBeenCalled();
  });

  it("delivers via email and records channel 'email' when SMS is not configured (#13793)", async () => {
    const sendEmail = vi.fn().mockResolvedValue(undefined);
    const setNotifiedChannel = vi.fn().mockResolvedValue(undefined);
    const notifier = createWaitlistNotifier(
      buildDeps({
        smsAdapter: null,
        emailAdapter: { emailEnabled: true, sendWaitlistTableReady: sendEmail },
        getVenueName: vi.fn().mockResolvedValue("The Oak Table"),
        setNotifiedChannel,
      })
    );

    const ok = await notifier.notifyTableReady({
      id: "entry-1",
      guestPhone: "+15551234567",
      guestName: "Alice",
      guestEmail: "alice@example.com",
      venueId: "venue-1",
    });

    expect(ok).toBe(true);
    expect(sendEmail).toHaveBeenCalledWith({
      guestEmail: "alice@example.com",
      guestName: "Alice",
      venueName: "The Oak Table",
      waitlistEntryId: "entry-1",
    });
    expect(setNotifiedChannel).toHaveBeenCalledWith("entry-1", "email");
    expect(mockSchedule).toHaveBeenCalledOnce();
  });

  it("falls back to email with a warning when SMS throws (#13793)", async () => {
    const sendEmail = vi.fn().mockResolvedValue(undefined);
    const setNotifiedChannel = vi.fn().mockResolvedValue(undefined);
    const logger = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
    mockSendWaitlistTableReady.mockRejectedValueOnce(new Error("twilio 500"));
    const notifier = createWaitlistNotifier(
      buildDeps({
        emailAdapter: { emailEnabled: true, sendWaitlistTableReady: sendEmail },
        getVenueName: vi.fn().mockResolvedValue(null),
        setNotifiedChannel,
        logger,
      })
    );

    const ok = await notifier.notifyTableReady({
      id: "entry-1",
      guestPhone: "+15551234567",
      guestName: "Alice",
      guestEmail: "alice@example.com",
      venueId: "venue-1",
    });

    expect(ok).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ waitlistEntryId: "entry-1", venueId: "venue-1" }),
      expect.stringContaining("falling back to table-ready email")
    );
    expect(sendEmail).toHaveBeenCalledWith({
      guestEmail: "alice@example.com",
      guestName: "Alice",
      venueName: null,
      waitlistEntryId: "entry-1",
    });
    expect(setNotifiedChannel).toHaveBeenCalledWith("entry-1", "email");
  });

  it("reverts and throws SmsDeliveryFailedError when both SMS and email fail (#13793)", async () => {
    const sendEmail = vi.fn().mockRejectedValue(new Error("resend down"));
    const setNotifiedChannel = vi.fn();
    mockSendWaitlistTableReady.mockRejectedValueOnce(new Error("twilio down"));
    const notifier = createWaitlistNotifier(
      buildDeps({
        emailAdapter: { emailEnabled: true, sendWaitlistTableReady: sendEmail },
        getVenueName: vi.fn().mockResolvedValue("The Oak Table"),
        setNotifiedChannel,
      })
    );

    await expect(
      notifier.notifyTableReady({
        id: "entry-1",
        guestPhone: "+15551234567",
        guestName: "Alice",
        guestEmail: "alice@example.com",
        venueId: "venue-1",
      })
    ).rejects.toBeInstanceOf(SmsDeliveryFailedError);

    expect(mockRevertNotified).toHaveBeenCalledWith("entry-1");
    expect(setNotifiedChannel).not.toHaveBeenCalled();
    expect(mockSchedule).not.toHaveBeenCalled();
  });

  it("records channel 'sms' when SMS succeeds (#13793)", async () => {
    const setNotifiedChannel = vi.fn().mockResolvedValue(undefined);
    const sendEmail = vi.fn();
    const notifier = createWaitlistNotifier(
      buildDeps({
        emailAdapter: { emailEnabled: true, sendWaitlistTableReady: sendEmail },
        setNotifiedChannel,
      })
    );

    await notifier.notifyTableReady({
      id: "entry-1",
      guestPhone: "+15551234567",
      guestName: "Alice",
      guestEmail: "alice@example.com",
      venueId: "venue-1",
    });

    expect(setNotifiedChannel).toHaveBeenCalledWith("entry-1", "sms");
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("throws SmsNotConfiguredError when SMS is null and emailAdapter is disabled (#13793)", async () => {
    const sendEmail = vi.fn();
    const notifier = createWaitlistNotifier(
      buildDeps({
        smsAdapter: null,
        emailAdapter: { emailEnabled: false, sendWaitlistTableReady: sendEmail },
      })
    );

    await expect(
      notifier.notifyTableReady({
        id: "entry-1",
        guestPhone: "+15551234567",
        guestName: "Alice",
        guestEmail: "alice@example.com",
        venueId: "venue-1",
      })
    ).rejects.toBeInstanceOf(SmsNotConfiguredError);

    expect(mockMarkNotified).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

// ─── handleExpiry ──────────────────────────────────────────────────────────

describe("WaitlistNotifier.handleExpiry", () => {
  it("expires the entry and notifies next waiting party", async () => {
    mockExpire.mockResolvedValue({
      id: "entry-1",
      venueId: "venue-1",
      status: "expired",
    });
    mockListWaiting.mockResolvedValue([
      {
        id: "entry-2",
        venueId: "venue-1",
        guestPhone: "+15559998888",
        guestName: "Bob",
        guestEmail: "bob@example.com",
        position: 1,
        estimatedWaitMinutes: 0,
        status: "waiting",
      },
    ]);

    const notifier = createWaitlistNotifier(buildDeps());

    await notifier.handleExpiry({ waitlistEntryId: "entry-1" });

    expect(mockExpire).toHaveBeenCalledWith("entry-1");
    // venue for the next-guest lookup is derived from the expired entry
    expect(mockListWaiting).toHaveBeenCalledWith("venue-1");
    // venueId passed to notifyTableReady is the expired entry's venue (not
    // the next entry's — see the doc comment on the call site), which is
    // what ends up on the re-notified guest's own WAITLIST_EXPIRY job.
    expect(mockNotifyTableReady).toHaveBeenCalledWith({
      id: "entry-2",
      guestPhone: "+15559998888",
      guestName: "Bob",
      guestEmail: "bob@example.com",
      venueId: "venue-1",
    });
  });

  describe("when the next party cannot be reached (#14276)", () => {
    const party = (id: string, guestPhone: string) => ({
      id,
      venueId: "venue-1",
      guestPhone,
      guestName: id,
      position: 1,
      estimatedWaitMinutes: 0,
      status: "waiting",
    });

    beforeEach(() => {
      mockExpire.mockResolvedValue({ id: "entry-1", venueId: "venue-1", status: "expired" });
      mockNotifyTableReady.mockResolvedValue(true);
      mockListWaiting.mockResolvedValue([
        party("entry-2", "+15550000002"),
        party("entry-3", "+15550000003"),
      ]);
    });

    it("tells the party behind them", async () => {
      mockNotifyTableReady.mockRejectedValueOnce(new SmsDeliveryFailedError());
      await createWaitlistNotifier(buildDeps()).handleExpiry({ waitlistEntryId: "entry-1" });
      expect(mockNotifyTableReady.mock.calls.map(([call]) => call.id)).toEqual([
        "entry-2",
        "entry-3",
      ]);
    });

    it("passes over a party that left the queue meanwhile", async () => {
      mockNotifyTableReady.mockResolvedValueOnce(false);
      await createWaitlistNotifier(buildDeps()).handleExpiry({ waitlistEntryId: "entry-1" });
      expect(mockNotifyTableReady).toHaveBeenCalledTimes(2);
    });

    it("passes over a party without an email where only email is set up", async () => {
      mockNotifyTableReady.mockRejectedValueOnce(new SmsNotConfiguredError());
      await createWaitlistNotifier(buildDeps()).handleExpiry({ waitlistEntryId: "entry-1" });
      expect(mockNotifyTableReady).toHaveBeenCalledTimes(2);
    });

    it("stops at the first party it reaches", async () => {
      await createWaitlistNotifier(buildDeps()).handleExpiry({ waitlistEntryId: "entry-1" });
      expect(mockNotifyTableReady).toHaveBeenCalledTimes(1);
    });

    it("still fails the job when nobody could be reached", async () => {
      mockNotifyTableReady
        .mockRejectedValueOnce(new SmsDeliveryFailedError())
        .mockRejectedValueOnce(new SmsDeliveryFailedError());
      await expect(
        createWaitlistNotifier(buildDeps()).handleExpiry({ waitlistEntryId: "entry-1" })
      ).rejects.toBeInstanceOf(SmsDeliveryFailedError);
    });
  });

  it("does NOT notify next party if no waiting entries remain", async () => {
    mockExpire.mockResolvedValue({
      id: "entry-1",
      venueId: "venue-1",
      status: "expired",
    });
    mockListWaiting.mockResolvedValue([]);

    const notifier = createWaitlistNotifier(buildDeps());

    await notifier.handleExpiry({ waitlistEntryId: "entry-1" });

    expect(mockExpire).toHaveBeenCalledWith("entry-1");
    expect(mockNotifyTableReady).not.toHaveBeenCalled();
  });

  it("does nothing when entry not found (already expired)", async () => {
    mockExpire.mockResolvedValue(null);

    const notifier = createWaitlistNotifier(buildDeps());

    await notifier.handleExpiry({ waitlistEntryId: "entry-1" });

    expect(mockNotifyTableReady).not.toHaveBeenCalled();
  });
});

// ─── notified-state lifecycle (#6492) ─────────────────────────────────────

describe("WaitlistNotifier.notifyTableReady records notified state", () => {
  const input = { id: "entry-1", guestPhone: "+15551234567", guestName: "Ann", venueId: "venue-1" };

  it("marks the row notified before texting and scheduling expiry", async () => {
    const notifier = createWaitlistNotifier(buildDeps());
    await expect(notifier.notifyTableReady(input)).resolves.toBe(true);
    expect(mockMarkNotified).toHaveBeenCalledWith("entry-1");
    expect(mockSendWaitlistTableReady).toHaveBeenCalledOnce();
    expect(mockSchedule).toHaveBeenCalledOnce();
  });

  it("reports false, sends no SMS and schedules no expiry when the party is no longer waiting (#12443)", async () => {
    mockMarkNotified.mockResolvedValueOnce(null);
    const notifier = createWaitlistNotifier(buildDeps());
    await expect(notifier.notifyTableReady(input)).resolves.toBe(false);
    expect(mockSendWaitlistTableReady).not.toHaveBeenCalled();
    expect(mockSchedule).not.toHaveBeenCalled();
  });

  it("reverts the row to waiting and rethrows when scheduling the expiry fails", async () => {
    mockSchedule.mockRejectedValueOnce(new Error("redis down"));
    const notifier = createWaitlistNotifier(buildDeps());
    await expect(notifier.notifyTableReady(input)).rejects.toThrow("redis down");
    expect(mockRevertNotified).toHaveBeenCalledWith("entry-1");
  });

  // #8257 (Sentry RESERVATIONS-API-G): production has no Redis, so the expiry
  // job cannot be queued. Notifying must still succeed: the row stays notified
  // (its expiresAt is the claim deadline), the guest is texted, the parties
  // behind move up, and only the delayed expiry job is skipped.
  it("keeps the party notified and texts it when the job queue is unavailable (#8257)", async () => {
    mockSchedule.mockRejectedValueOnce(new JobQueueUnavailableError());
    mockMarkNotified.mockResolvedValueOnce({
      id: "entry-1",
      positionChanges: [
        {
          id: "entry-2",
          guestPhone: "+15550000002",
          guestName: "Bob",
          previousPosition: 2,
          newPosition: 1,
          estimatedWaitMinutes: null,
        },
      ],
    });
    const logger = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
    const notifier = createWaitlistNotifier(buildDeps({ logger }));

    await expect(notifier.notifyTableReady(input)).resolves.toBe(true);

    expect(mockRevertNotified).not.toHaveBeenCalled();
    expect(mockSendWaitlistTableReady).toHaveBeenCalledOnce();
    expect(mockSendWaitlistPositionUpdate).toHaveBeenCalledOnce();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ waitlistEntryId: "entry-1" }),
      expect.stringContaining("expiry job not scheduled")
    );
  });

  it("does not revert when scheduling succeeds", async () => {
    const notifier = createWaitlistNotifier(buildDeps());
    await notifier.notifyTableReady(input);
    expect(mockRevertNotified).not.toHaveBeenCalled();
  });

  it("expiry after the party was seated texts nobody (expireEntry no-ops)", async () => {
    mockExpire.mockResolvedValue(null);
    mockListWaiting.mockResolvedValue([
      { id: "entry-2", venueId: "venue-1", guestPhone: "+1555", guestName: "Bob" },
    ]);
    const notifier = createWaitlistNotifier(buildDeps());
    await notifier.handleExpiry({ waitlistEntryId: "entry-1" });
    expect(mockListWaiting).not.toHaveBeenCalled();
    expect(mockNotifyTableReady).not.toHaveBeenCalled();
  });
});

describe("WaitlistNotifier.notifyTimeWaitlistOffer", () => {
  it("reports a text that could not be sent, so the offer can be undone (#14261)", async () => {
    const deps = buildDeps();
    const notifier = createWaitlistNotifier({
      ...deps,
      smsAdapter: {
        ...deps.smsAdapter!,
        sendTimeWaitlistOffer: vi.fn().mockRejectedValue(new Error("undeliverable")),
      },
    });

    await expect(
      notifier.notifyTimeWaitlistOffer!({
        id: "tw-1",
        venueId: "venue-1",
        venueName: "The Oak Table",
        venueSlug: "the-oak-table",
        guestPhone: "+15551234567",
        guestName: "Alice",
        serviceDate: "2026-06-15",
        requestedTime: "19:00",
        partySize: 2,
        claimToken: "tok_abc",
        claimBaseUrl: "https://mattbutlerengineering.com",
      })
    ).rejects.toThrow("undeliverable");
  });

  it("builds a /hospitality/book claim URL for non-eat-sheet origins", async () => {
    const sendTimeWaitlistOffer = vi.fn().mockResolvedValue(undefined);
    const deps = buildDeps();
    const notifier = createWaitlistNotifier({
      ...deps,
      smsAdapter: { ...deps.smsAdapter!, sendTimeWaitlistOffer },
    });

    await notifier.notifyTimeWaitlistOffer!({
      id: "tw-1",
      venueId: "venue-1",
      venueName: "The Oak Table",
      venueSlug: "the-oak-table",
      guestPhone: "+15551234567",
      guestName: "Alice",
      serviceDate: "2026-06-15",
      requestedTime: "19:00",
      partySize: 2,
      claimToken: "tok_abc",
      claimBaseUrl: "https://mattbutlerengineering.com",
    });

    expect(sendTimeWaitlistOffer).toHaveBeenCalledWith(
      expect.objectContaining({
        claimUrl:
          "https://mattbutlerengineering.com/hospitality/book/the-oak-table?waitlistClaim=tok_abc",
      })
    );
  });

  it("drops /hospitality for eat-sheet.com origins", async () => {
    const sendTimeWaitlistOffer = vi.fn().mockResolvedValue(undefined);
    const deps = buildDeps();
    const notifier = createWaitlistNotifier({
      ...deps,
      smsAdapter: { ...deps.smsAdapter!, sendTimeWaitlistOffer },
    });

    await notifier.notifyTimeWaitlistOffer!({
      id: "tw-2",
      venueId: "venue-1",
      venueName: "The Oak Table",
      venueSlug: "the-oak-table",
      guestPhone: "+15551234567",
      guestName: "Alice",
      serviceDate: "2026-06-15",
      requestedTime: "19:00",
      partySize: 2,
      claimToken: "tok_xyz",
      claimBaseUrl: "https://eat-sheet.com",
    });

    expect(sendTimeWaitlistOffer).toHaveBeenCalledWith(
      expect.objectContaining({
        claimUrl: "https://eat-sheet.com/book/the-oak-table?waitlistClaim=tok_xyz",
      })
    );
  });
});
