import { beforeEach, describe, expect, it, vi } from "vitest";
import { UnrecoverableError } from "bullmq";

const tx = vi.hoisted(() => ({
  eventProposal: { findFirst: vi.fn() },
  eventRequest: { findFirst: vi.fn() },
  reservation: { findFirst: vi.fn() },
  venue: { findFirst: vi.fn() },
}));

vi.mock("./database.js", () => ({ prisma: {} }));
vi.mock("./in-venue-transaction.js", () => ({
  inVenueTransaction: (_c: unknown, _v: unknown, work: (t: unknown) => unknown) => work(tx),
}));

import { createBigTableEmailJobs } from "./big-table-email-job.js";
import { getCurrentVenueId } from "./venue-context-store.js";
import { InvalidRecipientError } from "../notifications/provider-rejected-error.js";

const venue = {
  name: "Demo <Bistro>",
  ianaTimezone: "America/New_York",
  currencyCode: "USD",
  settings: { ownerNotificationEmail: "owner@example.com" } as Record<string, unknown>,
};
const request = {
  id: "evr-1",
  status: "ACCEPTED",
  guestName: "Ada",
  guestEmail: "ada@example.com",
  partySize: 24,
  requestedDate: new Date("2027-03-14T00:00:00Z"),
};
const proposal = {
  id: "evp-1",
  status: "ACCEPTED",
  depositCents: 50_000,
  declineNote: null as string | null,
  eventId: "evt_1",
  request,
};

const send = vi.fn();
const mailer = { emailEnabled: true, sendClosureEmail: send };
const jobs = createBigTableEmailJobs(mailer);
const run = (emailKind: "confirmation" | "accepted" | "declined" | "request-declined") =>
  jobs.handle({
    emailKind,
    venueId: "v1",
    id: emailKind === "request-declined" ? "evr-1" : "evp-1",
  });

beforeEach(() => {
  vi.clearAllMocks();
  mailer.emailEnabled = true;
  tx.venue.findFirst.mockResolvedValue(venue);
  tx.eventProposal.findFirst.mockResolvedValue(proposal);
  tx.eventRequest.findFirst.mockResolvedValue({ ...request, status: "DECLINED" });
  tx.reservation.findFirst.mockResolvedValue({
    id: "r1",
    eventId: "evt_1",
    startTime: new Date("2027-03-14T22:00:00Z"),
  });
});

describe("Big Table email job", () => {
  it("sends inside the venue's context, where the demo send guard reads it", async () => {
    let sentFor: string | null = null;
    send.mockImplementationOnce(async () => {
      sentFor = getCurrentVenueId();
    });

    await run("confirmation");

    expect(sentFor).toBe("v1");
  });

  it("confirms to the guest, with a stable provider key and the venue-local time", async () => {
    await run("confirmation");

    expect(send).toHaveBeenCalledOnce();
    const mail = send.mock.calls[0]![0];
    expect(mail).toMatchObject({
      to: "ada@example.com",
      subject: "Your event at Demo <Bistro> is confirmed",
      idempotencyKey: "big-table_confirmation_evp-1",
    });
    expect(mail.html).toContain("Demo &lt;Bistro&gt;");
    expect(mail.html).toContain("Sunday, March 14, 2027");
    expect(mail.html).toContain("6:00 PM");
    expect(mail.html).toContain("24");
    expect(mail.html).toContain("$500.00");
  });

  it.each([
    {
      locale: "es-MX",
      subject: "Tu evento en Demo <Bistro> está confirmado",
      parts: ["Hola, Ada:", "24 personas", "14 de marzo de 2027", "6:00 pm", "500.00"],
    },
    {
      locale: "fr-CA",
      subject: "Votre événement chez Demo <Bistro> est confirmé",
      parts: ["Bonjour Ada,", "24 personnes", "14 mars 2027", "18 h", "500,00"],
    },
  ])("confirms in the guest's language ($locale, #14896)", async ({ locale, subject, parts }) => {
    tx.eventProposal.findFirst.mockResolvedValue({ ...proposal, request: { ...request, locale } });
    await run("confirmation");
    const mail = send.mock.calls[0]![0];
    expect(mail.subject).toBe(subject);
    for (const part of parts) expect(mail.html).toContain(part);
  });

  it("answers a declined request in the guest's language", async () => {
    tx.eventRequest.findFirst.mockResolvedValue({
      ...request,
      status: "DECLINED",
      locale: "es-MX",
    });
    await run("request-declined");
    expect(send.mock.calls[0]![0].subject).toBe("Tu solicitud de evento en Demo <Bistro>");
  });

  it("keeps the venue's own notices in English", async () => {
    tx.eventProposal.findFirst.mockResolvedValue({
      ...proposal,
      request: { ...request, locale: "es-MX" },
    });
    await run("accepted");
    expect(send.mock.calls[0]![0].subject).toBe("Ada accepted the event proposal");
  });

  it("states a deposit in a currency without minor units at its full value", async () => {
    tx.venue.findFirst.mockResolvedValue({ ...venue, currencyCode: "JPY" });
    await run("confirmation");
    expect(send.mock.calls[0]![0].html).toContain("¥50,000");
  });

  it("confirms the date the table is booked for after a move", async () => {
    tx.reservation.findFirst.mockResolvedValue({ startTime: new Date("2027-03-21T22:00:00Z") });
    await run("confirmation");
    expect(send.mock.calls[0]![0].html).toContain("Sunday, March 21, 2027");
  });

  it("tells the venue about an accept", async () => {
    await run("accepted");
    expect(send.mock.calls[0]![0]).toMatchObject({
      to: "owner@example.com",
      subject: "Ada accepted the event proposal",
      idempotencyKey: "big-table_accepted_evp-1",
    });
  });

  it("tells the venue about a decline, with the guest's note escaped", async () => {
    tx.eventProposal.findFirst.mockResolvedValue({
      ...proposal,
      status: "DECLINED",
      declineNote: "<b>7pm?</b>",
    });
    await run("declined");
    const mail = send.mock.calls[0]![0];
    expect(mail.to).toBe("owner@example.com");
    expect(mail.html).toContain("&lt;b&gt;7pm?");
  });

  it("tells the venue what the guest wants changed, once per round (#14545)", async () => {
    tx.eventProposal.findFirst.mockResolvedValue({
      ...proposal,
      status: "CHANGES_REQUESTED",
      declineNote: "7pm?",
    });
    const payload = { emailKind: "changes-requested", venueId: "v1", id: "evp-1" } as const;
    await jobs.handle({ ...payload, round: "aaa" });
    await jobs.handle({ ...payload, round: "bbb" });

    expect(send.mock.calls[0]![0]).toMatchObject({
      to: "owner@example.com",
      subject: "Ada asked for changes to the event proposal",
      html: expect.stringContaining("7pm?"),
    });
    const [first, second] = send.mock.calls.map(([mail]) => mail.idempotencyKey);
    expect(first).not.toBe(second);
  });

  it("tells the guest about a staff decline", async () => {
    await run("request-declined");
    expect(send.mock.calls[0]![0]).toMatchObject({
      to: "ada@example.com",
      subject: "Your event request at Demo <Bistro>",
    });
  });

  it.each(["accepted", "declined"] as const)(
    "emails no one about an answer (%s) when the venue has no address",
    async (kind) => {
      tx.venue.findFirst.mockResolvedValue({ ...venue, settings: {} });
      tx.eventProposal.findFirst.mockResolvedValue({
        ...proposal,
        status: kind === "accepted" ? "ACCEPTED" : "DECLINED",
      });
      await run(kind);
      expect(send).not.toHaveBeenCalled();
    }
  );

  it("sends nothing for a proposal that is not in the state the email describes", async () => {
    tx.eventProposal.findFirst.mockResolvedValue({ ...proposal, status: "SENT" });
    await run("confirmation");
    await run("declined");
    expect(send).not.toHaveBeenCalled();
  });

  it("sends nothing when email is not configured", async () => {
    mailer.emailEnabled = false;
    await run("confirmation");
    expect(send).not.toHaveBeenCalled();
  });

  it("does not retry a refused address", async () => {
    send.mockRejectedValueOnce(new InvalidRecipientError("bad to"));
    await expect(run("confirmation")).rejects.toSatisfy(
      (e) => e instanceof UnrecoverableError && e.cause instanceof InvalidRecipientError
    );
  });

  it("lets any other failure retry", async () => {
    send.mockRejectedValueOnce(new Error("503"));
    await expect(run("confirmation")).rejects.toThrow("503");
  });
});

describe("Big Table event reminder", () => {
  const reservation = {
    id: "r1",
    venueId: "v1",
    guestEmail: "ada@example.com",
    startTime: "2027-03-14T22:00:00.000Z",
  };

  const remind = (
    over: Partial<typeof reservation> = {},
    kind: "booking-reminder" | "day-of-reminder" = "booking-reminder",
    settings: { reminderEmailEnabled?: boolean } | null = null
  ) => jobs.sendEventReminder({ ...reservation, ...over }, { settings }, kind);

  it("the confirmation and the reminder give the venue's saved address (#14718)", async () => {
    const address = {
      line1: "1 Oak & 5th",
      city: "Portland",
      region: "OR",
      postalCode: "97201",
      country: "US",
    };
    tx.venue.findFirst.mockResolvedValue({ ...venue, settings: { profile: { address } } });
    await run("confirmation");
    await remind();
    expect(send).toHaveBeenCalledTimes(2);
    for (const [mail] of send.mock.calls) {
      expect(mail.html).toContain("<p>1 Oak &amp; 5th, Portland, OR 97201, US</p>");
    }
  });

  it("names the whole party", async () => {
    expect(await remind()).toBe(true);
    const mail = send.mock.calls[0]![0];
    expect(mail.to).toBe("ada@example.com");
    expect(mail.html).toContain("party of 24");
  });

  it("states the reservation's venue-local date, not the date first asked for", async () => {
    // 02:00 UTC on the 21st is still the evening of the 20th in New York.
    await remind({ startTime: "2027-03-21T02:00:00.000Z" });
    const { html } = send.mock.calls[0]![0];
    expect(html).toContain("Saturday, March 20, 2027");
    expect(html).not.toContain("March 14");
  });

  it("keys the provider send on the reservation, its start and the reminder kind", async () => {
    await remind();
    await remind({}, "day-of-reminder");
    expect(send.mock.calls.map((c) => c[0].idempotencyKey)).toEqual([
      "big-table_reminder_booking-reminder_r1_2027-03-14T22:00:00.000Z",
      "big-table_reminder_day-of-reminder_r1_2027-03-14T22:00:00.000Z",
    ]);
  });

  it("sends once per event: only the lowest-id live table speaks for it", async () => {
    expect(await remind({ id: "r2" })).toBe(true);
    expect(send).not.toHaveBeenCalled();
    expect(tx.reservation.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: { in: ["PENDING", "CONFIRMED"] } }),
        orderBy: { id: "asc" },
      })
    );
  });

  it("is still sent after the first table is cancelled", async () => {
    tx.reservation.findFirst.mockResolvedValue({ id: "r2", eventId: "evt_1" });
    await remind({ id: "r2" });
    expect(send).toHaveBeenCalledOnce();
  });

  it("leaves an ordinary reservation to the ordinary reminder", async () => {
    tx.reservation.findFirst.mockResolvedValue(null);
    expect(await remind()).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it("honors the venue's reminder switch", async () => {
    expect(await remind({}, "booking-reminder", { reminderEmailEnabled: false })).toBe(true);
    expect(send).not.toHaveBeenCalled();
  });
});
