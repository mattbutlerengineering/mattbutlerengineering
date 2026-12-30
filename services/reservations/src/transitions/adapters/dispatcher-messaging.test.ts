import { buildBookingEmailContent } from "../../notifications/index.js";
import { describe, it, expect, vi } from "vitest";
import type { NotificationDispatcher } from "../../notifications/index.js";
import type { Reservation, Venue } from "@mbe/types";
import { createDispatcherMessaging } from "./dispatcher-messaging.js";

const venue = {
  id: "venue-1",
  name: "The Oak Table",
  ianaTimezone: "America/Los_Angeles",
  settings: { postVisitEmailEnabled: true, feedbackUrl: "https://example.com/fb" },
} as unknown as Venue;

function res(overrides: Partial<Reservation> = {}): Reservation {
  return {
    id: "res-1",
    venueId: "venue-1",
    date: "2030-06-04",
    startTime: "2030-06-04T12:00:00.000Z",
    endTime: "2030-06-04T14:00:00.000Z",
    partySize: 2,
    guestName: "John Doe",
    guestEmail: "john@example.com",
    guestPhone: null,
    guestId: "guest-1",
    notes: "window seat",
    updatedAt: "2030-06-01T10:00:00.000Z",
    locale: "en-US",
    guest: { communicationPreference: "email_only", unsubscribed: false },
    ...overrides,
  } as unknown as Reservation;
}

/** The booking payload every booking-* email carried before the move. */
const bookingPayload = {
  reservationId: "res-1",
  date: "2030-06-04",
  startTime: "2030-06-04T12:00:00.000Z",
  endTime: "2030-06-04T14:00:00.000Z",
  partySize: 2,
  guestName: "John Doe",
  guestEmail: "john@example.com",
  guestPhone: null,
  specialRequests: "window seat",
  venueName: "The Oak Table",
  venueTimezone: "America/Los_Angeles",
  venueAddress: null,
  manageToken: "tok",
  updatedAt: "2030-06-01T10:00:00.000Z",
  originHost: null,
  locale: "en-US",
};

function setup(getVenue = vi.fn().mockResolvedValue(venue)) {
  const dispatcher = {
    sendBookingConfirmation: vi.fn().mockResolvedValue(undefined),
    sendBookingCancelled: vi.fn().mockResolvedValue(undefined),
    sendBookingModified: vi.fn().mockResolvedValue(undefined),
  };
  const postVisitNotifier = { sendPostVisitEmail: vi.fn().mockResolvedValue(undefined) };
  const logger = { error: vi.fn() };
  const messaging = createDispatcherMessaging({
    dispatcher: dispatcher as unknown as NotificationDispatcher,
    postVisitNotifier,
    getVenue,
    logger,
  });
  return { messaging, dispatcher, postVisitNotifier, logger, getVenue };
}

describe("dispatcher messaging adapter (send halves moved verbatim)", () => {
  it.each([
    ["booking-confirmation", "sendBookingConfirmation"],
    ["booking-modified", "sendBookingModified"],
    ["booking-cancelled", "sendBookingCancelled"],
  ] as const)("%s carries the venue's saved address (#14718)", async (kind, method) => {
    const address = {
      line1: "1 Oak St",
      city: "Portland",
      region: "OR",
      postalCode: "97201",
      country: "US",
    };
    const { messaging, dispatcher } = setup(
      vi.fn().mockResolvedValue({ ...venue, settings: { profile: { address } } })
    );
    const message = { reservation: res(), manageToken: "tok" };
    await messaging.send(
      kind === "booking-cancelled" ? { kind, ...message, initiator: "guest" } : { kind, ...message }
    );
    expect(dispatcher[method].mock.calls[0]![0]).toMatchObject({
      venueAddress: "1 Oak St, Portland, OR 97201, US",
    });
  });

  it("booking-confirmation: the confirmation payload, no channel preference", async () => {
    const { messaging, dispatcher } = setup();
    await messaging.send({ kind: "booking-confirmation", reservation: res(), manageToken: "tok" });
    expect(dispatcher.sendBookingConfirmation).toHaveBeenCalledWith(bookingPayload);
  });

  // #7892: the reservation's origin host carries into every booking email so
  // the adapter can brand by it.
  it("booking-confirmation: carries the reservation's originHost", async () => {
    const { messaging, dispatcher } = setup();
    await messaging.send({
      kind: "booking-confirmation",
      reservation: res({ originHost: "eat-sheet.com" }),
      manageToken: "tok",
    });
    expect(dispatcher.sendBookingConfirmation).toHaveBeenCalledWith({
      ...bookingPayload,
      originHost: "eat-sheet.com",
    });
  });

  it.each([
    ["no guest email", { guestEmail: null }],
    ["no venue id", { venueId: null }],
  ])("booking-confirmation: skipped with %s", async (_label, overrides) => {
    const { messaging, dispatcher } = setup();
    await messaging.send({
      kind: "booking-confirmation",
      reservation: res(overrides as Partial<Reservation>),
      manageToken: "tok",
    });
    expect(dispatcher.sendBookingConfirmation).not.toHaveBeenCalled();
  });

  it("booking-confirmation: skipped when the venue is gone; a send failure rejects", async () => {
    const gone = setup(vi.fn().mockResolvedValue(null));
    await gone.messaging.send({
      kind: "booking-confirmation",
      reservation: res(),
      manageToken: "tok",
    });
    expect(gone.dispatcher.sendBookingConfirmation).not.toHaveBeenCalled();

    const failing = setup();
    failing.dispatcher.sendBookingConfirmation.mockRejectedValueOnce(new Error("resend down"));
    await expect(
      failing.messaging.send({
        kind: "booking-confirmation",
        reservation: res(),
        manageToken: "tok",
      })
    ).rejects.toThrow("resend down");
  });

  it("booking-confirmation: skipped when venue.settings.confirmationEmailEnabled is false (#13791)", async () => {
    const disabled = setup(
      vi.fn().mockResolvedValue({
        ...venue,
        settings: { confirmationEmailEnabled: false },
      } as unknown as Venue)
    );
    await disabled.messaging.send({
      kind: "booking-confirmation",
      reservation: res(),
      manageToken: "tok",
    });
    expect(disabled.dispatcher.sendBookingConfirmation).not.toHaveBeenCalled();
  });

  it.each([
    ["true", { confirmationEmailEnabled: true }],
    ["undefined", {}],
    ["null", { confirmationEmailEnabled: null }],
    ["settings is null", null],
  ])(
    "booking-confirmation: sends when confirmationEmailEnabled is %s (#13791)",
    async (_label, settings) => {
      const enabled = setup(
        vi.fn().mockResolvedValue({
          ...venue,
          settings,
        } as unknown as Venue)
      );
      await enabled.messaging.send({
        kind: "booking-confirmation",
        reservation: res(),
        manageToken: "tok",
      });
      expect(enabled.dispatcher.sendBookingConfirmation).toHaveBeenCalledWith(bookingPayload);
    }
  );

  it("booking-cancelled: the booking payload plus the guest's channel preference", async () => {
    const { messaging, dispatcher } = setup(
      vi.fn().mockResolvedValue({ ...venue, slug: "oak-table" })
    );
    await messaging.send({
      kind: "booking-cancelled",
      reservation: res(),
      manageToken: "tok",
      initiator: "staff",
    });
    expect(dispatcher.sendBookingCancelled).toHaveBeenCalledWith(
      { ...bookingPayload, venueSlug: "oak-table" },
      "email_only"
    );
  });

  it("booking-cancelled: a send failure is logged, not rethrown; a venue lookup failure rejects", async () => {
    const { messaging, dispatcher, logger } = setup();
    dispatcher.sendBookingCancelled.mockRejectedValueOnce(new Error("resend down"));
    await messaging.send({
      kind: "booking-cancelled",
      reservation: res(),
      manageToken: "tok",
      initiator: "guest",
    });
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ reservationId: "res-1", initiator: "guest" }),
      "Failed to send booking cancelled notification"
    );

    const broken = setup(vi.fn().mockRejectedValue(new Error("db down")));
    await expect(
      broken.messaging.send({
        kind: "booking-cancelled",
        reservation: res(),
        manageToken: "tok",
        initiator: "guest",
      })
    ).rejects.toThrow("db down");
  });

  it("booking-cancelled: skipped without a guest email", async () => {
    const { messaging, dispatcher } = setup();
    await messaging.send({
      kind: "booking-cancelled",
      reservation: res({ guestEmail: null }),
      manageToken: "tok",
      initiator: "staff",
    });
    expect(dispatcher.sendBookingCancelled).not.toHaveBeenCalled();
  });

  it("booking-modified: the booking payload (SEQUENCE derives from updatedAt) and the channel preference", async () => {
    const { messaging, dispatcher } = setup();
    await messaging.send({ kind: "booking-modified", reservation: res(), manageToken: "tok" });
    expect(dispatcher.sendBookingModified).toHaveBeenCalledWith(bookingPayload, "email_only");
  });

  it("booking-modified: a send failure is logged, not rethrown", async () => {
    const { messaging, dispatcher, logger } = setup();
    const err = new Error("resend down");
    dispatcher.sendBookingModified.mockRejectedValueOnce(err);
    await messaging.send({ kind: "booking-modified", reservation: res(), manageToken: "tok" });
    expect(logger.error).toHaveBeenCalledWith(
      { err, reservationId: "res-1" },
      "Failed to send booking modified notification"
    );
  });

  it("post-visit-thank-you: greets a guest whose name was saved with a space in front (#14476)", async () => {
    const { messaging, postVisitNotifier } = setup();
    await messaging.send({
      kind: "post-visit-thank-you",
      reservation: { ...res(), guestName: " Ada Lovelace" },
    });
    expect(postVisitNotifier.sendPostVisitEmail).toHaveBeenCalledWith(
      expect.objectContaining({ guestFirstName: "Ada" })
    );
  });

  it("post-visit-thank-you: builds the notifier input from the reservation and venue settings", async () => {
    const { messaging, postVisitNotifier } = setup();
    await messaging.send({ kind: "post-visit-thank-you", reservation: res() });
    expect(postVisitNotifier.sendPostVisitEmail).toHaveBeenCalledWith({
      communicationPreference: "email_only",
      reservationId: "res-1",
      guestId: "guest-1",
      guestEmail: "john@example.com",
      guestFirstName: "John",
      unsubscribed: false,
      venueName: "The Oak Table",
      venueSlug: null,
      originHost: null,
      locale: "en-US",
      venuePostVisitEmailEnabled: true,
      visitDate: "2030-06-04",
      feedbackUrl: "https://example.com/fb",
    });
  });

  it("post-visit-thank-you: without a venue the flag reads false (the notifier then skips)", async () => {
    const { messaging, postVisitNotifier } = setup();
    await messaging.send({ kind: "post-visit-thank-you", reservation: res({ venueId: null }) });
    expect(postVisitNotifier.sendPostVisitEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        venueName: "",
        venuePostVisitEmailEnabled: false,
        feedbackUrl: null,
      })
    );
  });
});

describe("dispatcher-messaging -> rendered output seam", () => {
  it("a venue in New York sees 7:00 PM and a valid .ics for a 23:00Z booking", async () => {
    const getVenue = vi.fn().mockResolvedValue({ ...venue, ianaTimezone: "America/New_York" });
    const { messaging, dispatcher } = setup(getVenue);
    await messaging.send({
      kind: "booking-confirmation",
      reservation: res({
        startTime: "2030-06-04T23:00:00.000Z",
        endTime: "2030-06-05T01:00:00.000Z",
      }),
      manageToken: "tok",
    });
    const payload = dispatcher.sendBookingConfirmation.mock.calls[0]![0];
    const content = buildBookingEmailContent(payload, "confirmation", "https://m.example/manage");
    expect(content.html).toContain("Tuesday, June 4, 2030 at 7:00 PM");
    expect(content.ical).toMatch(/^DTSTART:20300604T230000Z$/m);
  });
});
