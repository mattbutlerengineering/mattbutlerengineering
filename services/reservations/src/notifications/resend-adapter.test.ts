import { describe, it, expect, vi, beforeEach } from "vitest";
import { ResendNotificationAdapter } from "./resend-adapter.js";
import type { BookingNotificationInput, ThankYouEmailInput } from "./port.js";
import { EmailNotConfiguredError } from "./provider-rejected-error.js";

const mockSend = vi.fn().mockResolvedValue({ id: "email_123" });
const mockResend = { emails: { send: mockSend } };

const defaultInput: BookingNotificationInput = {
  reservationId: "res_abc123",
  date: "2026-06-15",
  startTime: "19:00",
  endTime: "21:00",
  partySize: 4,
  guestName: "Jane Doe",
  guestEmail: "jane@example.com",
  guestPhone: "+1555123456",
  specialRequests: "Window seat please",
  venueName: "The Oak Table",
  venueTimezone: "America/Los_Angeles",
  venueAddress: "123 Main St, Portland OR",
  manageToken: "tok_abc123",
};

describe("ResendNotificationAdapter", () => {
  beforeEach(() => {
    mockSend.mockClear();
  });

  it("sendBookingConfirmation sends email to guest with iCal attachment", async () => {
    const adapter = new ResendNotificationAdapter({
      resend: mockResend as never,
      fromAddress: "bookings@mbe.dev",
      manageBaseUrl: "https://app.mbe.dev",
      publicApiBaseUrl: "https://api.mbe.dev",
    });

    await adapter.sendBookingConfirmation(defaultInput);

    expect(mockSend).toHaveBeenCalledOnce();
    const call = mockSend.mock.calls[0]![0];
    expect(call.from).toBe("bookings@mbe.dev");
    expect(call.to).toBe("jane@example.com");
    expect(call.subject).toContain("The Oak Table");
    expect(call.attachments).toHaveLength(1);
    expect(call.attachments[0].contentType).toBe("text/calendar; method=REQUEST");
    expect(call.attachments[0].content).toContain("BEGIN:VCALENDAR");
    expect(call.attachments[0].content).toContain("METHOD:REQUEST");
  });

  it("sendBookingCancelled sends email with METHOD:CANCEL iCal", async () => {
    const adapter = new ResendNotificationAdapter({
      resend: mockResend as never,
      fromAddress: "bookings@mbe.dev",
      manageBaseUrl: "https://app.mbe.dev",
      publicApiBaseUrl: "https://api.mbe.dev",
    });

    await adapter.sendBookingCancelled(defaultInput);

    expect(mockSend).toHaveBeenCalledOnce();
    const call = mockSend.mock.calls[0]![0];
    expect(call.to).toBe("jane@example.com");
    expect(call.subject).toContain("Cancelled");
    expect(call.attachments[0].content).toContain("METHOD:CANCEL");
  });

  it("no-ops gracefully when resend is null (missing API key)", async () => {
    const adapter = new ResendNotificationAdapter({
      resend: null,
      fromAddress: "bookings@mbe.dev",
      manageBaseUrl: "https://app.mbe.dev",
      publicApiBaseUrl: "https://api.mbe.dev",
    });

    await expect(adapter.sendBookingConfirmation(defaultInput)).resolves.toBeUndefined();

    expect(mockSend).not.toHaveBeenCalled();
  });

  it("sendBookingModified increments sequence in iCal", async () => {
    const adapter = new ResendNotificationAdapter({
      resend: mockResend as never,
      fromAddress: "bookings@mbe.dev",
      manageBaseUrl: "https://app.mbe.dev",
      publicApiBaseUrl: "https://api.mbe.dev",
    });

    await adapter.sendBookingModified({ ...defaultInput, sequence: 2 });

    const call = mockSend.mock.calls[0]![0];
    expect(call.attachments[0].content).toContain("SEQUENCE:2");
    expect(call.subject).toContain("Updated");
  });

  it("sendBookingReminder sends reminder email without iCal attachment", async () => {
    const adapter = new ResendNotificationAdapter({
      resend: mockResend as never,
      fromAddress: "bookings@mbe.dev",
      manageBaseUrl: "https://app.mbe.dev",
      publicApiBaseUrl: "https://api.mbe.dev",
    });

    await adapter.sendBookingReminder(defaultInput);

    const call = mockSend.mock.calls[0]![0];
    expect(call.to).toBe("jane@example.com");
    expect(call.subject).toContain("Reminder");
    expect(call.attachments).toBeUndefined();
  });

  it("sendWinBack emails the guest with a win-back message", async () => {
    const adapter = new ResendNotificationAdapter({
      resend: mockResend as never,
      fromAddress: "bookings@mbe.dev",
      manageBaseUrl: "https://app.mbe.dev",
      publicApiBaseUrl: "https://api.mbe.dev",
    });

    await adapter.sendWinBack({
      guestName: "Jane Doe",
      guestEmail: "jane@example.com",
      venueName: "The Oak Table",
    });

    expect(mockSend).toHaveBeenCalledOnce();
    const call = mockSend.mock.calls[0]![0];
    expect(call.from).toBe("bookings@mbe.dev");
    expect(call.to).toBe("jane@example.com");
    expect(call.subject).toContain("Jane Doe");
    expect(call.html).toContain("The Oak Table");
  });

  it("sendWinBack includes one-tap Book again link with ?src=win_back when venueSlug is provided", async () => {
    const adapter = new ResendNotificationAdapter({
      resend: mockResend as never,
      fromAddress: "bookings@mbe.dev",
      manageBaseUrl: "https://app.mbe.dev",
      publicApiBaseUrl: "https://api.mbe.dev",
    });

    await adapter.sendWinBack({
      guestName: "Jane Doe",
      guestEmail: "jane@example.com",
      venueName: "The Oak Table",
      venueSlug: "the-oak-table",
    });

    const call = mockSend.mock.calls[0]![0];
    expect(call.html).toContain("https://app.mbe.dev/hospitality/v/the-oak-table?src=win_back");
    expect(call.html).toContain("Book again at The Oak Table");
  });

  it("sendWinBack hands the provider the idempotency key, and none when it has none", async () => {
    const adapter = new ResendNotificationAdapter({
      resend: mockResend as never,
      fromAddress: "bookings@mbe.dev",
      manageBaseUrl: "https://app.mbe.dev",
      publicApiBaseUrl: "https://api.mbe.dev",
    });
    const input = { guestName: "Jane", guestEmail: "jane@example.com", venueName: "Oak" };

    await adapter.sendWinBack({ ...input, idempotencyKey: "win-back/g1/t" });
    await adapter.sendWinBack(input);

    expect(mockSend.mock.calls[0]![1]).toMatchObject({ idempotencyKey: "win-back/g1/t" });
    expect(mockSend.mock.calls[1]![1]).not.toHaveProperty("idempotencyKey");
  });

  it("sendWinBack escapes HTML special characters in guest name and venue name", async () => {
    const adapter = new ResendNotificationAdapter({
      resend: mockResend as never,
      fromAddress: "bookings@mbe.dev",
      manageBaseUrl: "https://app.mbe.dev",
      publicApiBaseUrl: "https://api.mbe.dev",
    });

    await adapter.sendWinBack({
      guestName: `<script>alert('xss')</script>`,
      guestEmail: "jane@example.com",
      venueName: `O'Brien's & Co <Bistro>`,
    });

    const call = mockSend.mock.calls[0]![0];
    expect(call.html).not.toContain("<script>");
    expect(call.html).toContain("&lt;script&gt;");
    expect(call.html).toContain("O&#39;Brien&#39;s &amp; Co &lt;Bistro&gt;");
  });

  it("sendWinBack refuses when resend is null (missing API key): 'not configured' is not 'sent' (#8041)", async () => {
    const adapter = new ResendNotificationAdapter({
      resend: null,
      fromAddress: "bookings@mbe.dev",
      manageBaseUrl: "https://app.mbe.dev",
      publicApiBaseUrl: "https://api.mbe.dev",
    });

    await expect(
      adapter.sendWinBack({
        guestName: "Jane Doe",
        guestEmail: "jane@example.com",
        venueName: "The Oak Table",
      })
    ).rejects.toBeInstanceOf(EmailNotConfiguredError);

    expect(mockSend).not.toHaveBeenCalled();
  });

  it("the other senders still no-op when resend is null", async () => {
    const adapter = new ResendNotificationAdapter({
      resend: null,
      fromAddress: "bookings@mbe.dev",
      manageBaseUrl: "https://app.mbe.dev",
      publicApiBaseUrl: "https://api.mbe.dev",
    });

    await expect(
      adapter.sendClosureNotice({ to: "j@example.com", subject: "s", html: "<p>h</p>" })
    ).resolves.toBeUndefined();
    await expect(
      adapter.sendThankYouEmail({
        guestEmail: "j@example.com",
        guestFirstName: "J",
        venueName: "Oak",
        visitDate: "2026-06-15",
        feedbackUrl: null,
        feedbackToken: "res_1.exp.sig",
        unsubscribeToken: "t",
      })
    ).resolves.toBeUndefined();
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("keeps the manage link on manageBaseUrl when the two bases differ", async () => {
    const adapter = new ResendNotificationAdapter({
      resend: mockResend as never,
      fromAddress: "bookings@mbe.dev",
      manageBaseUrl: "https://web.mbe.dev",
      publicApiBaseUrl: "https://api.mbe.dev",
    });

    await adapter.sendBookingConfirmation(defaultInput);

    const call = mockSend.mock.calls[0]![0];
    expect(call.html).toContain(
      "https://web.mbe.dev/hospitality/reservations/manage?token=tok_abc123"
    );
    expect(call.html).not.toContain("https://api.mbe.dev");
  });

  // #7892: guest emails brand by the host the booking came from.
  describe("brand by origin host", () => {
    const brandFor = (originHost: string | null) =>
      originHost === "eat-sheet.com"
        ? { fromAddress: "eat-sheet <bookings@mbe.dev>", manageBaseUrl: "https://eat-sheet.com" }
        : { fromAddress: "bookings@mbe.dev", manageBaseUrl: "https://app.mbe.dev" };

    function makeBrandedAdapter() {
      return new ResendNotificationAdapter({
        resend: mockResend as never,
        fromAddress: "bookings@mbe.dev",
        manageBaseUrl: "https://app.mbe.dev",
        publicApiBaseUrl: "https://api.mbe.dev",
        brandFor,
      });
    }

    it("sendBookingConfirmation uses the eat-sheet brand and manage link for an eat-sheet.com booking", async () => {
      const adapter = makeBrandedAdapter();

      await adapter.sendBookingConfirmation({ ...defaultInput, originHost: "eat-sheet.com" });

      const call = mockSend.mock.calls[0]![0];
      expect(call.from).toBe("eat-sheet <bookings@mbe.dev>");
      expect(call.html).toContain("https://eat-sheet.com/reservations/manage?token=tok_abc123");
    });

    it("sendBookingReminder uses the eat-sheet brand for an eat-sheet.com booking", async () => {
      const adapter = makeBrandedAdapter();

      await adapter.sendBookingReminder({ ...defaultInput, originHost: "eat-sheet.com" });

      const call = mockSend.mock.calls[0]![0];
      expect(call.from).toBe("eat-sheet <bookings@mbe.dev>");
    });

    it("sendBookingModified uses the eat-sheet brand for an eat-sheet.com booking", async () => {
      const adapter = makeBrandedAdapter();

      await adapter.sendBookingModified({ ...defaultInput, originHost: "eat-sheet.com" });

      const call = mockSend.mock.calls[0]![0];
      expect(call.from).toBe("eat-sheet <bookings@mbe.dev>");
    });

    it("sendBookingCancelled uses the eat-sheet brand for an eat-sheet.com booking", async () => {
      const adapter = makeBrandedAdapter();

      await adapter.sendBookingCancelled({ ...defaultInput, originHost: "eat-sheet.com" });

      const call = mockSend.mock.calls[0]![0];
      expect(call.from).toBe("eat-sheet <bookings@mbe.dev>");
    });

    it("sendClosureNotice attaches the calendar file it is given (#14724)", async () => {
      const adapter = makeBrandedAdapter();
      const notice = { to: "jane@example.com", subject: "Closed", html: "<p>closed</p>" };

      await adapter.sendClosureNotice(notice);
      await adapter.sendClosureNotice({
        ...notice,
        calendar: { content: "BEGIN:VCALENDAR", method: "CANCEL" },
      });

      expect(mockSend.mock.calls[0]![0]).not.toHaveProperty("attachments");
      expect(mockSend.mock.calls[1]![0].attachments).toEqual([
        {
          filename: "reservation.ics",
          content: "BEGIN:VCALENDAR",
          contentType: "text/calendar; method=CANCEL",
        },
      ]);
    });

    it("sendClosureNotice uses the eat-sheet brand for an eat-sheet.com booking", async () => {
      const adapter = makeBrandedAdapter();

      await adapter.sendClosureNotice({
        to: "jane@example.com",
        subject: "Closed",
        html: "<p>closed</p>",
        originHost: "eat-sheet.com",
      });

      const call = mockSend.mock.calls[0]![0];
      expect(call.from).toBe("eat-sheet <bookings@mbe.dev>");
    });

    it("keeps the mattbutlerengineering.com brand when originHost is null", async () => {
      const adapter = makeBrandedAdapter();

      await adapter.sendBookingConfirmation({ ...defaultInput, originHost: null });

      const call = mockSend.mock.calls[0]![0];
      expect(call.from).toBe("bookings@mbe.dev");
      expect(call.html).toContain("https://app.mbe.dev/hospitality/reservations/manage");
    });

    it("keeps the mattbutlerengineering.com brand when brandFor is not configured", async () => {
      const adapter = new ResendNotificationAdapter({
        resend: mockResend as never,
        fromAddress: "bookings@mbe.dev",
        manageBaseUrl: "https://app.mbe.dev",
        publicApiBaseUrl: "https://api.mbe.dev",
      });

      await adapter.sendBookingConfirmation({ ...defaultInput, originHost: "eat-sheet.com" });

      const call = mockSend.mock.calls[0]![0];
      expect(call.from).toBe("bookings@mbe.dev");
    });
  });

  describe("sendThankYouEmail", () => {
    const thankYouInput: ThankYouEmailInput = {
      guestEmail: "jane@example.com",
      guestFirstName: "Jane",
      venueName: "The Oak Table",
      visitDate: "2026-06-15",
      feedbackUrl: "https://feedback.example.com",
      feedbackToken: "res_1.exp.sig",
      unsubscribeToken: "tok_unsub123",
    };

    it.each([
      [
        "es-MX",
        "Jane",
        "¡Gracias por visitar The Oak Table!",
        ["<h2>¡Gracias, Jane!</h2>", "el lunes, 15 de junio de 2026", "Volver a reservar en"],
      ],
      [
        "fr-CA",
        null,
        "Merci de votre visite chez The Oak Table!",
        ["<h2>Merci!</h2>", "le lundi 15 juin 2026", "Réserver à nouveau chez"],
      ],
    ])(
      "writes the feedback email in %s (#14763)",
      async (locale, guestFirstName, subject, texts) => {
        const adapter = new ResendNotificationAdapter({
          resend: mockResend as never,
          fromAddress: "bookings@mbe.dev",
          manageBaseUrl: "https://app.mbe.dev",
          publicApiBaseUrl: "https://api.mbe.dev",
        });

        await adapter.sendThankYouEmail({
          ...thankYouInput,
          guestFirstName,
          venueSlug: "oak",
          visitDate: "2026-06-15",
          feedbackUrl: "https://example.com/fb",
          locale,
        });

        const call = mockSend.mock.calls[0]![0];
        expect(call.subject).toBe(subject);
        expect(call.html).toContain(`<html lang="${locale.slice(0, 2)}">`);
        for (const text of texts) expect(call.html).toContain(text);
        expect(call.html).not.toMatch(
          /thank you|we (loved|hope)|book again|share your|tell the|unsubscribe</i
        );
        expect(call.html).toContain("https://api.mbe.dev/public/v1/guests/unsubscribe?token=");
      }
    );

    it.each([
      ["es-MX", "¡Te extrañamos, Ana <3!", "<p>Hola, Ana &lt;3:</p>"],
      ["fr-CA", "Vous nous manquez, Ana <3!", "<p>Bonjour Ana &lt;3,</p>"],
    ])("writes the win-back email in %s (#14763)", async (locale, subject, hello) => {
      const adapter = new ResendNotificationAdapter({
        resend: mockResend as never,
        fromAddress: "bookings@mbe.dev",
        manageBaseUrl: "https://app.mbe.dev",
        publicApiBaseUrl: "https://api.mbe.dev",
      });

      await adapter.sendWinBack({
        guestName: "Ana <3",
        guestEmail: "ana@example.com",
        venueName: "Tom & Ana",
        venueSlug: "tom-ana",
        locale,
      });

      const call = mockSend.mock.calls[0]![0];
      expect(call.subject).toBe(subject);
      expect(call.html).toContain(hello);
      expect(call.html).toContain("Tom &amp; Ana");
      expect(call.html).not.toMatch(/hi |been a while|book again/i);
    });

    it("sends a thank-you email to the guest", async () => {
      const adapter = new ResendNotificationAdapter({
        resend: mockResend as never,
        fromAddress: "bookings@mbe.dev",
        manageBaseUrl: "https://app.mbe.dev",
        publicApiBaseUrl: "https://api.mbe.dev",
      });

      await adapter.sendThankYouEmail(thankYouInput);

      expect(mockSend).toHaveBeenCalledOnce();
      const call = mockSend.mock.calls[0]![0];
      expect(call.from).toBe("bookings@mbe.dev");
      expect(call.to).toBe("jane@example.com");
      expect(call.subject).toContain("The Oak Table");
      expect(call.html).toContain("Jane");
      expect(call.html).toContain("The Oak Table");
    });

    it("writes the visit date in words, not as a machine date", async () => {
      const adapter = new ResendNotificationAdapter({
        resend: mockResend as never,
        fromAddress: "bookings@mbe.dev",
        manageBaseUrl: "https://app.mbe.dev",
        publicApiBaseUrl: "https://api.mbe.dev",
      });

      await adapter.sendThankYouEmail(thankYouInput);

      const call = mockSend.mock.calls[0]![0];
      expect(call.html).toContain("on Monday, June 15, 2026.");
      expect(call.html).not.toContain("2026-06-15");
    });

    it("includes feedback link in html when feedbackUrl is provided", async () => {
      const adapter = new ResendNotificationAdapter({
        resend: mockResend as never,
        fromAddress: "bookings@mbe.dev",
        manageBaseUrl: "https://app.mbe.dev",
        publicApiBaseUrl: "https://api.mbe.dev",
      });

      await adapter.sendThankYouEmail(thankYouInput);

      const call = mockSend.mock.calls[0]![0];
      expect(call.html).toContain("https://feedback.example.com");
    });

    it("keeps only the private link when feedbackUrl is null", async () => {
      const adapter = new ResendNotificationAdapter({
        resend: mockResend as never,
        fromAddress: "bookings@mbe.dev",
        manageBaseUrl: "https://app.mbe.dev",
        publicApiBaseUrl: "https://api.mbe.dev",
      });

      await adapter.sendThankYouEmail({ ...thankYouInput, feedbackUrl: null });

      const call = mockSend.mock.calls[0]![0];
      expect(call.html).not.toContain("Share your feedback");
      expect(call.html).toContain('href="https://app.mbe.dev/hospitality/feedback/res_1.exp.sig"');
    });

    it("escapes HTML in guest name and venue name", async () => {
      const adapter = new ResendNotificationAdapter({
        resend: mockResend as never,
        fromAddress: "bookings@mbe.dev",
        manageBaseUrl: "https://app.mbe.dev",
        publicApiBaseUrl: "https://api.mbe.dev",
      });

      await adapter.sendThankYouEmail({
        ...thankYouInput,
        guestFirstName: "<script>alert('xss')</script>",
        venueName: "O'Brien's & Co <Bistro>",
      });

      const call = mockSend.mock.calls[0]![0];
      expect(call.html).not.toContain("<script>");
      expect(call.html).toContain("&lt;script&gt;");
      expect(call.html).toContain("O&#39;Brien&#39;s &amp; Co &lt;Bistro&gt;");
    });

    it("sanitizes dangerous feedbackUrl schemes (javascript:)", async () => {
      const adapter = new ResendNotificationAdapter({
        resend: mockResend as never,
        fromAddress: "bookings@mbe.dev",
        manageBaseUrl: "https://app.mbe.dev",
        publicApiBaseUrl: "https://api.mbe.dev",
      });

      await adapter.sendThankYouEmail({
        ...thankYouInput,
        feedbackUrl: "javascript:alert('xss')",
      });

      const call = mockSend.mock.calls[0]![0];
      expect(call.html).not.toContain("javascript:");
    });

    it("includes unsubscribe link built from manageBaseUrl + unsubscribeToken", async () => {
      const adapter = new ResendNotificationAdapter({
        resend: mockResend as never,
        fromAddress: "bookings@mbe.dev",
        manageBaseUrl: "https://app.mbe.dev",
        publicApiBaseUrl: "https://api.mbe.dev",
      });

      await adapter.sendThankYouEmail(thankYouInput);

      const call = mockSend.mock.calls[0]![0];
      expect(call.html).toContain("tok_unsub123");
      expect(call.html).toContain("unsubscribe");
    });

    // ── #4517: two bases, two destinations ──────────────────────────────
    // The unsubscribe link is an API endpoint; the manage link is a web page.
    // Both were built from `manageBaseUrl`, so setting it correctly for one
    // destination necessarily pointed the other at the wrong host.
    it("builds the unsubscribe link from publicApiBaseUrl, not manageBaseUrl", async () => {
      const adapter = new ResendNotificationAdapter({
        resend: mockResend as never,
        fromAddress: "bookings@mbe.dev",
        manageBaseUrl: "https://web.mbe.dev",
        publicApiBaseUrl: "https://api.mbe.dev",
      });

      await adapter.sendThankYouEmail(thankYouInput);

      const call = mockSend.mock.calls[0]![0];
      expect(call.html).toContain(
        "https://api.mbe.dev/public/v1/guests/unsubscribe?token=tok_unsub123"
      );
      expect(call.html).not.toContain("https://web.mbe.dev/public/v1/guests/unsubscribe");
    });

    it("refuses to send rather than emit an unsubscribe link when publicApiBaseUrl is absent", async () => {
      const adapter = new ResendNotificationAdapter({
        resend: mockResend as never,
        fromAddress: "bookings@mbe.dev",
        manageBaseUrl: "https://web.mbe.dev",
        publicApiBaseUrl: null,
      });

      // Loud, not silent: the thrown error is what the post-visit notifier
      // records as emailStatus=FAILED. Falling back to manageBaseUrl would put
      // a link to the wrong host in a guest's inbox and still report success.
      await expect(adapter.sendThankYouEmail(thankYouInput)).rejects.toThrow(/PUBLIC_API_BASE_URL/);
      expect(mockSend).not.toHaveBeenCalled();
    });

    it("uses 'Guest' as fallback when guestFirstName is null", async () => {
      const adapter = new ResendNotificationAdapter({
        resend: mockResend as never,
        fromAddress: "bookings@mbe.dev",
        manageBaseUrl: "https://app.mbe.dev",
        publicApiBaseUrl: "https://api.mbe.dev",
      });

      await adapter.sendThankYouEmail({ ...thankYouInput, guestFirstName: null });

      const call = mockSend.mock.calls[0]![0];
      expect(call.html).toContain("Guest");
    });

    it("no-ops gracefully when resend is null (missing API key)", async () => {
      const adapter = new ResendNotificationAdapter({
        resend: null,
        fromAddress: "bookings@mbe.dev",
        manageBaseUrl: "https://app.mbe.dev",
        publicApiBaseUrl: "https://api.mbe.dev",
      });

      await expect(adapter.sendThankYouEmail(thankYouInput)).resolves.toBeUndefined();
      expect(mockSend).not.toHaveBeenCalled();
    });

    it("includes one-tap Book again link with ?src=direct when venueSlug is provided", async () => {
      const adapter = new ResendNotificationAdapter({
        resend: mockResend as never,
        fromAddress: "bookings@mbe.dev",
        manageBaseUrl: "https://app.mbe.dev",
        publicApiBaseUrl: "https://api.mbe.dev",
        brandFor: (originHost) =>
          originHost === "eat-sheet.com"
            ? {
                fromAddress: "eat-sheet <bookings@mbe.dev>",
                manageBaseUrl: "https://eat-sheet.com",
              }
            : { fromAddress: "bookings@mbe.dev", manageBaseUrl: "https://app.mbe.dev" },
      });

      await adapter.sendThankYouEmail({
        ...thankYouInput,
        venueSlug: "the-oak-table",
        originHost: "eat-sheet.com",
      });

      const call = mockSend.mock.calls[0]![0];
      expect(call.html).toContain("https://eat-sheet.com/v/the-oak-table?src=direct");
      expect(call.html).toContain("Book again at The Oak Table");
    });
  });

  describe("sendWaitlistTableReady", () => {
    it.each([
      [
        "es-MX",
        "Oak & Co",
        "Tu mesa en Oak & Co está lista",
        "Tu mesa en Oak &amp; Co está lista",
        "Hola, Ana:",
      ],
      [
        "es-MX",
        null,
        "Tu mesa en el restaurante está lista",
        "Tu mesa en el restaurante",
        "Hola, Ana:",
      ],
      [
        "fr-CA",
        "Oak & Co",
        "Votre table chez Oak & Co est prête",
        "chez Oak &amp; Co est prête",
        "Bonjour Ana,",
      ],
      [
        "fr-CA",
        null,
        "Votre table au restaurant est prête",
        "au restaurant est prête",
        "Bonjour Ana,",
      ],
      [
        undefined,
        null,
        "Your table at the restaurant is ready",
        "at the restaurant is ready",
        "Hi Ana,",
      ],
    ])("writes to a %s guest of %s", async (locale, venueName, subject, heading, hello) => {
      const adapter = new ResendNotificationAdapter({
        resend: mockResend as never,
        fromAddress: "bookings@mbe.dev",
        manageBaseUrl: "https://app.mbe.dev",
        publicApiBaseUrl: "https://api.mbe.dev",
      });

      await adapter.sendWaitlistTableReady({
        guestEmail: "ana@example.com",
        guestName: "Ana",
        venueName,
        ...(locale ? { locale } : {}),
      });

      const [payload] = mockSend.mock.calls[0]!;
      expect(payload.subject).toBe(subject);
      expect(payload.html).toContain(`<html lang="${locale ?? "en"}">`);
      expect(payload.html).toContain(heading);
      expect(payload.html).toContain(hello);
    });

    it("sends escaped HTML email with plain subject and idempotency key", async () => {
      const adapter = new ResendNotificationAdapter({
        resend: mockResend as never,
        fromAddress: "bookings@mbe.dev",
        manageBaseUrl: "https://app.mbe.dev",
        publicApiBaseUrl: "https://api.mbe.dev",
      });

      await adapter.sendWaitlistTableReady({
        guestEmail: "alice@example.com",
        guestName: "<script>Alice</script>",
        venueName: "O'Brien's & Co",
        waitlistEntryId: "wl-42",
      });

      expect(mockSend).toHaveBeenCalledOnce();
      const [payload, options] = mockSend.mock.calls[0]!;
      expect(payload.from).toBe("bookings@mbe.dev");
      expect(payload.to).toBe("alice@example.com");
      expect(payload.subject).toBe("Your table at O'Brien's & Co is ready");
      expect(payload.html).not.toContain("<script>");
      expect(payload.html).toContain("&lt;script&gt;Alice&lt;/script&gt;");
      expect(payload.html).toContain("O&#39;Brien&#39;s &amp; Co");
      expect(options).toMatchObject({ idempotencyKey: "waitlist-table-ready:wl-42" });
    });

    it("omits idempotency key when waitlistEntryId is absent and handles null guestName", async () => {
      const adapter = new ResendNotificationAdapter({
        resend: mockResend as never,
        fromAddress: "bookings@mbe.dev",
        manageBaseUrl: "https://app.mbe.dev",
        publicApiBaseUrl: "https://api.mbe.dev",
      });

      await adapter.sendWaitlistTableReady({
        guestEmail: "guest@example.com",
        guestName: null,
        venueName: "The Oak Table",
      });

      const [payload, options] = mockSend.mock.calls[0]!;
      expect(payload.subject).toBe("Your table at The Oak Table is ready");
      expect(payload.html).toContain("<p>Hi,</p>");
      expect(options).not.toHaveProperty("idempotencyKey");
    });

    it("throws EmailNotConfiguredError when resend is null", async () => {
      const adapter = new ResendNotificationAdapter({
        resend: null,
        fromAddress: "bookings@mbe.dev",
        manageBaseUrl: "https://app.mbe.dev",
        publicApiBaseUrl: "https://api.mbe.dev",
      });

      await expect(
        adapter.sendWaitlistTableReady({
          guestEmail: "alice@example.com",
          guestName: "Alice",
          venueName: "The Oak Table",
        })
      ).rejects.toBeInstanceOf(EmailNotConfiguredError);
      expect(mockSend).not.toHaveBeenCalled();
    });
  });
});
