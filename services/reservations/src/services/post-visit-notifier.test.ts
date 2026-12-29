import { describe, it, expect, vi, beforeEach } from "vitest";

import {
  createPostVisitNotifier,
  formatVisitDateInTimezone,
  generateUnsubscribeToken,
  resolvePostVisitDelayMs,
  verifyUnsubscribeToken,
} from "./post-visit-notifier.js";
import type { PostVisitNotifierDeps } from "./post-visit-notifier.js";

// ─── Mocks ───────────────────────────────────────────────────────────────────

const mockSendEmail = vi.fn().mockResolvedValue(undefined);
const mockUpdateReservationEmailStatus = vi.fn().mockResolvedValue(undefined);
const mockUpdateGuestUnsubscribed = vi.fn().mockResolvedValue(undefined);

function makeDeps(overrides: Partial<PostVisitNotifierDeps> = {}): PostVisitNotifierDeps {
  return {
    sendThankYouEmail: mockSendEmail,
    updateReservationEmailStatus: mockUpdateReservationEmailStatus,
    updateGuestUnsubscribed: mockUpdateGuestUnsubscribed,
    findGuestEmail: vi.fn().mockResolvedValue("jane@example.com"),
    ...overrides,
  };
}

function makeInput(overrides: Record<string, unknown> = {}) {
  return {
    reservationId: "res-1",
    guestId: "guest-1",
    guestEmail: "jane@example.com",
    guestFirstName: "Jane",
    unsubscribed: false,
    venueName: "The Oak Table",
    venuePostVisitEmailEnabled: true,
    visitDate: "2026-06-15",
    feedbackUrl: null,
    ...overrides,
  };
}

// ─── Tests: sendPostVisitEmail ────────────────────────────────────────────────

describe("createPostVisitNotifier.sendPostVisitEmail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("passes the language the guest booked in on to the email (#14763)", async () => {
    await createPostVisitNotifier(makeDeps()).sendPostVisitEmail(makeInput({ locale: "fr-CA" }));
    expect(mockSendEmail).toHaveBeenCalledWith(expect.objectContaining({ locale: "fr-CA" }));
  });

  it("sends email and sets emailStatus to SENT when all conditions pass", async () => {
    const notifier = createPostVisitNotifier(makeDeps());
    await notifier.sendPostVisitEmail(makeInput());

    expect(mockSendEmail).toHaveBeenCalledOnce();
    expect(mockUpdateReservationEmailStatus).toHaveBeenCalledWith("res-1", "SENT");
  });

  it("skips email when venuePostVisitEmailEnabled is false", async () => {
    const notifier = createPostVisitNotifier(makeDeps());
    await notifier.sendPostVisitEmail(makeInput({ venuePostVisitEmailEnabled: false }));

    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(mockUpdateReservationEmailStatus).not.toHaveBeenCalled();
  });

  it("skips email when guestEmail is null", async () => {
    const notifier = createPostVisitNotifier(makeDeps());
    await notifier.sendPostVisitEmail(makeInput({ guestEmail: null }));

    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(mockUpdateReservationEmailStatus).not.toHaveBeenCalled();
  });

  it("skips email when guest is unsubscribed", async () => {
    const notifier = createPostVisitNotifier(makeDeps());
    await notifier.sendPostVisitEmail(makeInput({ unsubscribed: true }));

    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(mockUpdateReservationEmailStatus).not.toHaveBeenCalled();
  });

  it("skips email when guest communicationPreference is transactional_only", async () => {
    const notifier = createPostVisitNotifier(makeDeps());
    await notifier.sendPostVisitEmail(makeInput({ communicationPreference: "transactional_only" }));

    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(mockUpdateReservationEmailStatus).not.toHaveBeenCalled();
  });

  it("sets emailStatus to FAILED when sendThankYouEmail throws", async () => {
    const failingDeps = makeDeps({
      sendThankYouEmail: vi.fn().mockRejectedValue(new Error("Resend error")),
    });
    const notifier = createPostVisitNotifier(failingDeps);
    await notifier.sendPostVisitEmail(makeInput());

    expect(mockUpdateReservationEmailStatus).toHaveBeenCalledWith("res-1", "FAILED");
  });

  it("does not mark emailStatus as FAILED when sendThankYouEmail succeeds but recording SENT fails", async () => {
    const updateStatus = vi
      .fn()
      .mockRejectedValueOnce(new Error("db hiccup"))
      .mockResolvedValue(undefined);
    const notifier = createPostVisitNotifier(
      makeDeps({ updateReservationEmailStatus: updateStatus })
    );

    await expect(notifier.sendPostVisitEmail(makeInput())).rejects.toThrow("db hiccup");
    expect(updateStatus).toHaveBeenCalledTimes(1);
    expect(updateStatus).toHaveBeenCalledWith("res-1", "SENT");
  });

  it("passes guest first name, venue name, and visit date to email sender", async () => {
    const notifier = createPostVisitNotifier(makeDeps());
    await notifier.sendPostVisitEmail(makeInput({ feedbackUrl: "https://feedback.example.com" }));

    expect(mockSendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        guestEmail: "jane@example.com",
        guestFirstName: "Jane",
        venueName: "The Oak Table",
        visitDate: "2026-06-15",
        feedbackUrl: "https://feedback.example.com",
        unsubscribeToken: expect.any(String),
      })
    );
  });

  const sentToken = () => mockSendEmail.mock.calls[0]![0].unsubscribeToken;

  it("issues the unsubscribe token for the profile's own email, whatever the case", async () => {
    const findGuestEmail = vi.fn().mockResolvedValue("Jane@Example.com");
    await createPostVisitNotifier(makeDeps({ findGuestEmail })).sendPostVisitEmail(makeInput());

    expect(findGuestEmail).toHaveBeenCalledWith("guest-1");
    expect(verifyUnsubscribeToken(sentToken()).guestId).toBe("guest-1");
  });

  it.each([
    ["another email", "other@example.com"],
    ["no email", null],
  ])("sends nothing when the profile has %s", async (_label, profileEmail) => {
    const findGuestEmail = vi.fn().mockResolvedValue(profileEmail);
    await createPostVisitNotifier(makeDeps({ findGuestEmail })).sendPostVisitEmail(makeInput());

    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(mockUpdateReservationEmailStatus).not.toHaveBeenCalled();
  });

  it("sends nothing for a visit with no profile: its opt-out link could not work (#14436)", async () => {
    await createPostVisitNotifier(makeDeps()).sendPostVisitEmail(makeInput({ guestId: null }));

    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(mockUpdateReservationEmailStatus).not.toHaveBeenCalled();
  });

  it("threads venueSlug and originHost so the thank-you email includes a one-tap Book again link", async () => {
    const notifier = createPostVisitNotifier(makeDeps());
    await notifier.sendPostVisitEmail(
      makeInput({ venueSlug: "the-oak-table", originHost: "eat-sheet.com" })
    );

    expect(mockSendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        venueSlug: "the-oak-table",
        originHost: "eat-sheet.com",
      })
    );
  });
});

// ─── Tests: HMAC token ───────────────────────────────────────────────────────

describe("generateUnsubscribeToken / verifyUnsubscribeToken", () => {
  it("generates a token that verifies successfully", () => {
    const token = generateUnsubscribeToken("guest-abc");
    const result = verifyUnsubscribeToken(token);

    expect(result.valid).toBe(true);
    expect(result.guestId).toBe("guest-abc");
  });

  it("returns invalid for a tampered token", () => {
    const token = generateUnsubscribeToken("guest-abc");
    const tampered = token.slice(0, -4) + "xxxx";
    const result = verifyUnsubscribeToken(tampered);

    expect(result.valid).toBe(false);
  });

  it("returns invalid for a random string", () => {
    const result = verifyUnsubscribeToken("not-a-real-token");
    expect(result.valid).toBe(false);
  });

  it("returns invalid for empty string", () => {
    const result = verifyUnsubscribeToken("");
    expect(result.valid).toBe(false);
  });

  it("returns invalid when non-hex trailing garbage is appended to a valid signature", () => {
    const token = generateUnsubscribeToken("guest-abc");
    const decoded = Buffer.from(token, "base64url").toString("utf8");
    const tampered = Buffer.from(`${decoded}xyz`).toString("base64url");
    expect(verifyUnsubscribeToken(tampered)).toEqual({ valid: false });
  });
});

// ─── Tests: delay & timezone helpers (#13682) ────────────────────────────────

describe("resolvePostVisitDelayMs", () => {
  const HOUR = 60 * 60 * 1000;

  it("defaults to 3 hours when settings or postVisitDelayHours is missing or invalid", () => {
    expect(resolvePostVisitDelayMs(null)).toBe(3 * HOUR);
    expect(resolvePostVisitDelayMs(undefined)).toBe(3 * HOUR);
    expect(resolvePostVisitDelayMs({})).toBe(3 * HOUR);
    expect(resolvePostVisitDelayMs({ postVisitDelayHours: "6" })).toBe(3 * HOUR);
    expect(resolvePostVisitDelayMs({ postVisitDelayHours: Number.NaN })).toBe(3 * HOUR);
    expect(resolvePostVisitDelayMs({ postVisitDelayHours: Number.POSITIVE_INFINITY })).toBe(
      3 * HOUR
    );
  });

  it("honors explicit hours and clamps finite values to 1..48", () => {
    expect(resolvePostVisitDelayMs({ postVisitDelayHours: 6 })).toBe(6 * HOUR);
    expect(resolvePostVisitDelayMs({ postVisitDelayHours: 0 })).toBe(1 * HOUR);
    expect(resolvePostVisitDelayMs({ postVisitDelayHours: -5 })).toBe(1 * HOUR);
    expect(resolvePostVisitDelayMs({ postVisitDelayHours: 72 })).toBe(48 * HOUR);
    expect(resolvePostVisitDelayMs({ postVisitDelayHours: 4.6 })).toBe(5 * HOUR);
  });
});

describe("formatVisitDateInTimezone", () => {
  it("formats a late-night booking in a negative-offset timezone to the previous local day", () => {
    // 2026-12-25 03:30 UTC is 2026-12-24 19:30 PST (America/Los_Angeles).
    expect(
      formatVisitDateInTimezone("2026-12-25T03:30:00.000Z", "America/Los_Angeles", "2026-12-25")
    ).toBe("2026-12-24");
  });

  it("formats a late-night booking in a positive-offset timezone to the next local day", () => {
    // 2026-12-24 16:30 UTC is 2026-12-25 01:30 JST (Asia/Tokyo).
    expect(formatVisitDateInTimezone("2026-12-24T16:30:00.000Z", "Asia/Tokyo", "2026-12-24")).toBe(
      "2026-12-25"
    );
  });

  it("falls back to the stored reservation date when the timezone or timestamp is invalid", () => {
    expect(
      formatVisitDateInTimezone("2026-12-25T03:30:00.000Z", "Invalid/Timezone", "2026-12-24")
    ).toBe("2026-12-24");
    expect(formatVisitDateInTimezone("not-a-date", "America/New_York", "2026-12-24")).toBe(
      "2026-12-24"
    );
  });
});
