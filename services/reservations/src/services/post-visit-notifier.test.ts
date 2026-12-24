import { describe, it, expect, vi, beforeEach } from "vitest";

import {
  createPostVisitNotifier,
  generateUnsubscribeToken,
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
