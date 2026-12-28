import { describe, it, expect } from "vitest";
import { buildBookingEmailContent } from "./booking-email-content.js";
import { calendarSequence, longDate, toVenueLocalTime } from "./venue-time.js";
import type { BookingNotificationInput } from "./port.js";

// 2026-05-10T23:00Z is 7:00 PM in New York (EDT, UTC-4).
const input: BookingNotificationInput = {
  reservationId: "res_1",
  date: "2026-05-10",
  startTime: "2026-05-10T23:00:00.000Z",
  endTime: "2026-05-11T01:00:00.000Z",
  partySize: 2,
  guestName: "Jane",
  guestEmail: "jane@example.com",
  guestPhone: null,
  specialRequests: null,
  venueName: "The Oak Table",
  venueTimezone: "America/New_York",
  venueAddress: null,
  manageToken: "tok",
  updatedAt: "2026-05-01T10:00:00.000Z",
};
const base = "https://m.example.com/manage";

function parseIcsUtcToInstant(ical: string, field: "DTSTART" | "DTEND"): Date {
  const pattern =
    field === "DTSTART"
      ? /^DTSTART:(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/m
      : /^DTEND:(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/m;
  const match = pattern.exec(ical);
  if (!match) throw new Error(`Missing UTC ${field} in iCal:\n${ical}`);
  const [, y, mo, d, h, mi, s] = match;
  return new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}.000Z`);
}

function formatInstantInZone(
  instant: Date,
  timeZone: string
): { date: string; timeWithZone: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  }).formatToParts(instant);
  const part = (type: string): string => parts.find((p) => p.type === type)?.value ?? "";
  const hour = Number(part("hour"));
  const suffix = hour >= 12 ? "PM" : "AM";
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return {
    date: `${part("year")}-${part("month")}-${part("day")}`,
    timeWithZone: `${hour12}:${part("minute")} ${suffix} ${part("timeZoneName")}`,
  };
}

describe("venue-local booking time", () => {
  it("converts a UTC instant to venue-local values", () => {
    const t = toVenueLocalTime(input.startTime, "America/New_York", input.date);
    expect(t).toMatchObject({ date: "2026-05-10", time: "19:00", display: "7:00 PM" });
    expect(t.icalUtc).toBe("20260510T230000Z");
  });

  it("uses the venue-local date when UTC has already rolled over", () => {
    const t = toVenueLocalTime("2026-05-11T03:30:00.000Z", "America/Los_Angeles", "2026-05-11");
    expect(t.date).toBe("2026-05-10");
    expect(t.display).toBe("8:30 PM");
  });

  it("email shows the venue-local time with timezone label, not the ISO instant", () => {
    const { html } = buildBookingEmailContent(input, "confirmation", base);
    expect(html).toContain("Sunday, May 10, 2026 at 7:00 PM EDT");
    expect(html).not.toContain("T23:00");
  });

  it("labels the venue timezone so guests can reconcile the email with their calendar", () => {
    const pacificInput: BookingNotificationInput = {
      ...input,
      date: "2026-12-27",
      startTime: "2026-12-27T17:30:00.000Z",
      endTime: "2026-12-27T19:15:00.000Z",
      venueTimezone: "America/Los_Angeles",
    };

    const { html, ical } = buildBookingEmailContent(pacificInput, "confirmation", base);
    expect(html).toContain("Sunday, December 27, 2026 at 9:30 AM PST");
    expect(ical).toMatch(/^DTSTART:20261227T173000Z$/m);
    expect(ical).not.toContain("noreply@mbe.dev");
    expect(ical).not.toContain("ORGANIZER");
  });

  it.each([
    {
      label: "Pacific winter (PST)",
      venueTimezone: "America/Los_Angeles",
      date: "2026-12-27",
      startTime: "2026-12-27T17:30:00.000Z",
      endTime: "2026-12-27T19:15:00.000Z",
      expected: "Sunday, December 27, 2026 at 9:30 AM PST",
      expectedTz: "PST",
    },
    {
      label: "Pacific summer with UTC date rollover (PDT)",
      venueTimezone: "America/Los_Angeles",
      date: "2026-07-14",
      startTime: "2026-07-15T02:30:00.000Z",
      endTime: "2026-07-15T04:15:00.000Z",
      expected: "Tuesday, July 14, 2026 at 7:30 PM PDT",
      expectedTz: "PDT",
    },
    {
      label: "Eastern summer (EDT)",
      venueTimezone: "America/New_York",
      date: "2026-05-10",
      startTime: "2026-05-10T23:00:00.000Z",
      endTime: "2026-05-11T01:00:00.000Z",
      expected: "Sunday, May 10, 2026 at 7:00 PM EDT",
      expectedTz: "EDT",
    },
    {
      label: "Eastern winter (EST)",
      venueTimezone: "America/New_York",
      date: "2026-12-27",
      startTime: "2026-12-27T17:30:00.000Z",
      endTime: "2026-12-27T19:15:00.000Z",
      expected: "Sunday, December 27, 2026 at 12:30 PM EST",
      expectedTz: "EST",
    },
  ])(
    "matches email body time and TZ label to ICS DTSTART for $label across all booking events",
    ({ venueTimezone, date, startTime, endTime, expected, expectedTz }) => {
      const bookingInput: BookingNotificationInput = {
        ...input,
        date,
        startTime,
        endTime,
        venueTimezone,
      };

      for (const event of ["confirmation", "modified", "reminder", "cancelled"] as const) {
        const { html, ical } = buildBookingEmailContent(bookingInput, event, base);
        expect(html).toContain(expected);
        expect(html).toContain(expectedTz);

        if (event !== "reminder") {
          expect(ical).toBeDefined();
          const dtstart = parseIcsUtcToInstant(ical!, "DTSTART");
          const converted = formatInstantInZone(dtstart, venueTimezone);
          expect(html).toContain(`${longDate(converted.date)} at ${converted.timeWithZone}`);
          expect(ical).not.toContain("noreply@mbe.dev");
          expect(ical).not.toContain("ORGANIZER");
        }
      }
    }
  );

  it("ics emits valid DTSTART/DTEND", () => {
    const { ical } = buildBookingEmailContent(input, "confirmation", base);
    expect(ical).toMatch(/^DTSTART:20260510T230000Z$/m);
    expect(ical).toMatch(/^DTEND:20260511T010000Z$/m);
  });
});

describe("iCal SEQUENCE", () => {
  const seq = (event: "confirmation" | "modified" | "cancelled", updatedAt: string): number => {
    const { ical } = buildBookingEmailContent({ ...input, updatedAt }, event, base);
    return Number(/^SEQUENCE:(\d+)$/m.exec(ical ?? "")?.[1]);
  };

  it("strictly increases across confirm, modify, modify, cancel", () => {
    const values = [
      seq("confirmation", "2026-05-01T10:00:00.000Z"),
      seq("modified", "2026-05-01T10:05:00.000Z"),
      seq("modified", "2026-05-01T10:09:00.000Z"),
      seq("cancelled", "2026-05-01T11:00:00.000Z"),
    ];
    expect(values).toEqual([...values].sort((a, b) => a - b));
    expect(new Set(values).size).toBe(4);
    expect(values[0]).toBe(calendarSequence("2026-05-01T10:00:00.000Z"));
  });
});
