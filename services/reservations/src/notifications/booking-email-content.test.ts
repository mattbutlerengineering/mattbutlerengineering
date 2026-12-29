import { describe, it, expect } from "vitest";
import { buildBookingEmailContent } from "./booking-email-content.js";
import type { BookingNotificationInput } from "./port.js";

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

const manageBaseUrl = "https://app.mbe.dev";

describe("buildBookingEmailContent", () => {
  describe("confirmation", () => {
    it("returns correct subject", () => {
      const result = buildBookingEmailContent(defaultInput, "confirmation", manageBaseUrl);
      expect(result.subject).toBe("Reservation Confirmed — The Oak Table");
    });

    it("HTML contains venue name and booking details", () => {
      const result = buildBookingEmailContent(defaultInput, "confirmation", manageBaseUrl);
      expect(result.html).toContain("The Oak Table");
      expect(result.html).toContain("Monday, June 15, 2026");
      expect(result.html).toContain("7:00 PM");
      expect(result.html).toContain("4");
    });

    it("HTML contains manage link with token", () => {
      const result = buildBookingEmailContent(defaultInput, "confirmation", manageBaseUrl);
      expect(result.html).toContain(
        `${manageBaseUrl}/hospitality/reservations/manage?token=tok_abc123`
      );
    });

    it("includes iCal with METHOD REQUEST", () => {
      const result = buildBookingEmailContent(defaultInput, "confirmation", manageBaseUrl);
      expect(result.ical).toBeDefined();
      expect(result.ical).toContain("BEGIN:VCALENDAR");
      expect(result.ical).toContain("METHOD:REQUEST");
      expect(result.ical).toContain("123 Main St\\, Portland OR");
      expect(result.icalMethod).toBe("REQUEST");
    });

    it("HTML includes venue address when present", () => {
      const result = buildBookingEmailContent(defaultInput, "confirmation", manageBaseUrl);
      expect(result.html).toContain("123 Main St, Portland OR");
    });

    it("HTML omits venue address when null", () => {
      const input = { ...defaultInput, venueAddress: null };
      const result = buildBookingEmailContent(input, "confirmation", manageBaseUrl);
      expect(result.html).not.toContain("null");
    });
  });

  describe("reminder", () => {
    it("returns correct subject", () => {
      const result = buildBookingEmailContent(defaultInput, "reminder", manageBaseUrl);
      expect(result.subject).toBe("Reminder: Reservation at The Oak Table");
    });

    it("HTML contains booking details", () => {
      const result = buildBookingEmailContent(defaultInput, "reminder", manageBaseUrl);
      expect(result.html).toContain("The Oak Table");
      expect(result.html).toContain("Monday, June 15, 2026");
      expect(result.html).toContain("7:00 PM");
    });

    it("HTML contains manage link", () => {
      const result = buildBookingEmailContent(defaultInput, "reminder", manageBaseUrl);
      expect(result.html).toContain(
        `${manageBaseUrl}/hospitality/reservations/manage?token=tok_abc123`
      );
    });

    it("iCal is absent (no ical attachment for reminders)", () => {
      const result = buildBookingEmailContent(defaultInput, "reminder", manageBaseUrl);
      expect(result.ical).toBeUndefined();
      expect(result.icalMethod).toBeUndefined();
    });

    it("escapes HTML special characters in venueName", () => {
      const input = { ...defaultInput, venueName: `<b>Evil</b>` };
      const result = buildBookingEmailContent(input, "reminder", manageBaseUrl);
      expect(result.html).not.toContain("<b>Evil</b>");
      expect(result.html).toContain("&lt;b&gt;Evil&lt;/b&gt;");
    });
  });

  describe("modified", () => {
    it("returns correct subject", () => {
      const result = buildBookingEmailContent(defaultInput, "modified", manageBaseUrl);
      expect(result.subject).toBe("Updated: Reservation at The Oak Table");
    });

    it("HTML contains booking details", () => {
      const result = buildBookingEmailContent(defaultInput, "modified", manageBaseUrl);
      expect(result.html).toContain("The Oak Table");
      expect(result.html).toContain("Monday, June 15, 2026");
    });

    it("HTML contains manage link", () => {
      const result = buildBookingEmailContent(defaultInput, "modified", manageBaseUrl);
      expect(result.html).toContain(
        `${manageBaseUrl}/hospitality/reservations/manage?token=tok_abc123`
      );
    });

    it("includes iCal with METHOD REQUEST", () => {
      const result = buildBookingEmailContent(defaultInput, "modified", manageBaseUrl);
      expect(result.ical).toBeDefined();
      expect(result.ical).toContain("METHOD:REQUEST");
      expect(result.icalMethod).toBe("REQUEST");
    });

    it("iCal uses provided sequence number", () => {
      const input = { ...defaultInput, sequence: 3 };
      const result = buildBookingEmailContent(input, "modified", manageBaseUrl);
      expect(result.ical).toContain("SEQUENCE:3");
    });

    it("iCal sequence is 0 when neither sequence nor updatedAt is provided", () => {
      const { sequence: _, ...inputWithoutSeq } = defaultInput;
      const result = buildBookingEmailContent(
        inputWithoutSeq as BookingNotificationInput,
        "modified",
        manageBaseUrl
      );
      expect(result.ical).toContain("SEQUENCE:0");
    });

    it("escapes HTML special characters in venueName", () => {
      const input = { ...defaultInput, venueName: `<b>Evil</b>` };
      const result = buildBookingEmailContent(input, "modified", manageBaseUrl);
      expect(result.html).not.toContain("<b>Evil</b>");
      expect(result.html).toContain("&lt;b&gt;Evil&lt;/b&gt;");
    });
  });

  describe("HTML escaping and URL encoding", () => {
    it("escapes HTML special characters in venueName", () => {
      const input = { ...defaultInput, venueName: `<script>alert("xss")</script>` };
      const result = buildBookingEmailContent(input, "confirmation", manageBaseUrl);
      expect(result.html).not.toContain("<script>");
      expect(result.html).toContain("&lt;script&gt;");
    });

    it("escapes HTML special characters in venueAddress", () => {
      const input = { ...defaultInput, venueAddress: `123 Main St <img onerror="x">` };
      const result = buildBookingEmailContent(input, "confirmation", manageBaseUrl);
      expect(result.html).not.toContain("<img");
      expect(result.html).toContain("&lt;img");
    });

    it("URL-encodes the manage token in the manage link", () => {
      const input = { ...defaultInput, manageToken: `tok&"><script>x</script>` };
      const result = buildBookingEmailContent(input, "confirmation", manageBaseUrl);
      expect(result.html).not.toContain("<script>x</script>");
      expect(result.html).toContain(encodeURIComponent(input.manageToken));
    });
  });

  describe("cancelled", () => {
    it("returns correct subject", () => {
      const result = buildBookingEmailContent(defaultInput, "cancelled", manageBaseUrl);
      expect(result.subject).toBe("Cancelled: Reservation at The Oak Table");
    });

    it("HTML contains booking details", () => {
      const result = buildBookingEmailContent(defaultInput, "cancelled", manageBaseUrl);
      expect(result.html).toContain("The Oak Table");
      expect(result.html).toContain("Monday, June 15, 2026");
    });

    it("includes iCal with METHOD CANCEL", () => {
      const result = buildBookingEmailContent(defaultInput, "cancelled", manageBaseUrl);
      expect(result.ical).toBeDefined();
      expect(result.ical).toContain("METHOD:CANCEL");
      expect(result.icalMethod).toBe("CANCEL");
    });

    it("HTML does NOT contain manage link (cancelled bookings)", () => {
      const result = buildBookingEmailContent(defaultInput, "cancelled", manageBaseUrl);
      // Cancelled HTML doesn't include manage link per original implementation
      expect(result.html).not.toContain("Modify or Cancel");
    });

    it("escapes HTML special characters in venueName", () => {
      const input = { ...defaultInput, venueName: `<b>Evil</b>` };
      const result = buildBookingEmailContent(input, "cancelled", manageBaseUrl);
      expect(result.html).not.toContain("<b>Evil</b>");
      expect(result.html).toContain("&lt;b&gt;Evil&lt;/b&gt;");
    });
  });
});
