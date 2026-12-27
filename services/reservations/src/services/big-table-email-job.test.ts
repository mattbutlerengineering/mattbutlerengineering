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
    eventId: "evt_1",
    startTime: new Date("2027-03-14T22:00:00Z"),
  });
});

describe("Big Table email job", () => {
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
    await expect(run("confirmation")).rejects.toBeInstanceOf(UnrecoverableError);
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

  it("names the whole party", async () => {
    expect(await jobs.sendEventReminder(reservation, { settings: null })).toBe(true);
    const mail = send.mock.calls[0]![0];
    expect(mail.to).toBe("ada@example.com");
    expect(mail.html).toContain("party of 24");
  });

  it("leaves an ordinary reservation to the ordinary reminder", async () => {
    tx.reservation.findFirst.mockResolvedValue(null);
    expect(await jobs.sendEventReminder(reservation, { settings: null })).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it("honors the venue's reminder switch", async () => {
    expect(
      await jobs.sendEventReminder(reservation, { settings: { reminderEmailEnabled: false } })
    ).toBe(true);
    expect(send).not.toHaveBeenCalled();
  });
});
