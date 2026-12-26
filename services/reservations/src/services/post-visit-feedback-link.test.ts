/**
 * The private feedback link in the post-visit email (#14091): both send paths,
 * run through the real notifier and the real email adapter.
 */
import { describe, it, expect, vi } from "vitest";
import type { Reservation, Venue } from "@mbe/types";
import { createHostBrandResolver } from "../config/host-brand.js";
import { ResendNotificationAdapter } from "../notifications/resend-adapter.js";
import { createDispatcherMessaging } from "../transitions/adapters/dispatcher-messaging.js";
import type { NotificationDispatcher } from "../notifications/index.js";
import { dispatchJob } from "../jobs/dispatch-job.js";
import { JOB_TYPES } from "../jobs/job-types.js";
import { verifyFeedbackToken } from "./guest-feedback.js";
import { createReservationJobHandlers } from "./job-worker.js";
import { createPostVisitNotifier } from "./post-visit-notifier.js";

const RESERVATION_ID = "clx0000000000000000000001";
const PUBLIC_REVIEW_URL = "https://reviews.example.com/oak";

type Path = "job worker" | "dispatcher messaging";
const PATHS: Path[] = ["job worker", "dispatcher messaging"];

interface Scenario {
  reservation?: Record<string, unknown>;
  settings?: Record<string, unknown>;
}

async function sendVia(path: Path, scenario: Scenario = {}) {
  const send = vi.fn().mockResolvedValue({ data: { id: "email_1" }, error: null });
  const adapter = new ResendNotificationAdapter({
    resend: { emails: { send } } as never,
    fromAddress: "bookings@mbe.dev",
    manageBaseUrl: "https://mattbutlerengineering.com",
    publicApiBaseUrl: "https://api.mbe.dev",
    brandFor: createHostBrandResolver({}),
  });
  const postVisitNotifier = createPostVisitNotifier({
    sendThankYouEmail: (input) => adapter.sendThankYouEmail(input),
    updateReservationEmailStatus: vi.fn().mockResolvedValue(undefined),
    updateGuestUnsubscribed: vi.fn().mockResolvedValue(undefined),
    findGuestEmail: vi.fn().mockResolvedValue("jane@example.com"),
  });
  const reservation = {
    id: RESERVATION_ID,
    venueId: "venue-1",
    status: "COMPLETED",
    date: "2026-06-15",
    startTime: "2026-06-15T19:00:00.000Z",
    guestId: "guest-1",
    guestName: "Jane Doe",
    guestEmail: "jane@example.com",
    originHost: null,
    guest: { unsubscribed: false, communicationPreference: null },
    ...scenario.reservation,
  } as unknown as Reservation;
  const venue = {
    id: "venue-1",
    name: "The Oak Table",
    slug: "the-oak",
    ianaTimezone: "UTC",
    settings: { postVisitEmailEnabled: true, ...scenario.settings },
  } as unknown as Venue;
  const getVenue = vi.fn().mockResolvedValue(venue);

  if (path === "job worker") {
    const handlers = createReservationJobHandlers({
      getReservation: vi.fn().mockResolvedValue(reservation),
      getVenue,
      postVisitNotifier,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    } as never);
    await dispatchJob(handlers, {
      name: JOB_TYPES.POST_VISIT_FEEDBACK,
      data: { reservationId: RESERVATION_ID, venueId: "venue-1" },
    });
  } else {
    const messaging = createDispatcherMessaging({
      dispatcher: {} as NotificationDispatcher,
      postVisitNotifier,
      getVenue,
    });
    await messaging.send({ kind: "post-visit-thank-you", reservation });
  }

  return { send, html: (send.mock.calls[0]?.[0] as { html: string } | undefined)?.html ?? "" };
}

function feedbackTokenIn(html: string, linkPrefix: string): string {
  const start = html.indexOf(`href="${linkPrefix}`);
  expect(start).toBeGreaterThan(-1);
  const from = start + `href="${linkPrefix}`.length;
  return html.slice(from, html.indexOf('"', from));
}

describe.each(PATHS)("post-visit private feedback link via %s", (path) => {
  it("emails a link whose token verifies for this reservation", async () => {
    const { html } = await sendVia(path);

    const token = feedbackTokenIn(html, "https://mattbutlerengineering.com/hospitality/feedback/");

    expect(verifyFeedbackToken(token)).toEqual({ valid: true, reservationId: RESERVATION_ID });
    expect(html).not.toContain(PUBLIC_REVIEW_URL);
  });

  it("uses the brand base URL of the booking's origin host", async () => {
    const { html } = await sendVia(path, { reservation: { originHost: "eat-sheet.com" } });

    const token = feedbackTokenIn(html, "https://eat-sheet.com/feedback/");

    expect(verifyFeedbackToken(token)).toEqual({ valid: true, reservationId: RESERVATION_ID });
  });

  it("keeps the public review link beside the private one", async () => {
    const { html } = await sendVia(path, { settings: { feedbackUrl: PUBLIC_REVIEW_URL } });

    expect(html).toContain(`href="${PUBLIC_REVIEW_URL}"`);
    expect(html).toContain("/hospitality/feedback/");
  });

  it.each([
    ["the venue turned post-visit email off", { settings: { postVisitEmailEnabled: false } }],
    ["the guest unsubscribed", { reservation: { guest: { unsubscribed: true } } }],
    [
      "the guest opted out of marketing",
      { reservation: { guest: { communicationPreference: "transactional_only" } } },
    ],
    ["the guest has no email", { reservation: { guestEmail: null } }],
  ])("sends nothing when %s", async (_label, scenario) => {
    const { send } = await sendVia(path, scenario);

    expect(send).not.toHaveBeenCalled();
  });
});
