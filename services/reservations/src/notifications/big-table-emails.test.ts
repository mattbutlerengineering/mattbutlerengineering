import { describe, expect, it } from "vitest";
import {
  confirmationEmail,
  eventReminderEmail,
  proposalEmail,
  requestDeclinedEmail,
} from "./big-table-emails.js";

const event = {
  venueName: "Café & Cie",
  guestName: "Ada <b>",
  requestedDate: "2027-03-14",
  partySize: 24,
};
const LINK = "https://example.com/p/tok";

describe("Big Table emails in the guest's language (#14896)", () => {
  it.each([
    ["en-US", "Your event proposal from Café & Cie", "party of 24 on Sunday, March 14, 2027"],
    [
      "es-MX",
      "Tu propuesta de evento de Café & Cie",
      "24 personas el domingo, 14 de marzo de 2027",
    ],
    [
      "fr-CA",
      "Votre proposition d'événement de Café & Cie",
      "24 personnes le dimanche 14 mars 2027",
    ],
  ])("sends the proposal in %s", (locale, subject, text) => {
    const mail = proposalEmail({ ...event, guestEmail: "ada@example.com", locale }, LINK);

    expect(mail).toMatchObject({ to: "ada@example.com", subject });
    expect(mail.html).toContain(text);
    expect(mail.html).toContain(`<a href="${LINK}">`);
    expect(mail.html).toContain("Café &amp; Cie");
    expect(mail.html).toContain("Ada &lt;b&gt;");
  });

  it("reads an unsupported or missing language as English", () => {
    const reminder = { ...event, startTime: "18:00", venueAddress: null };
    for (const locale of ["de-DE", undefined]) {
      const mail = eventReminderEmail("ada@example.com", { ...reminder, locale });
      expect(mail.subject).toBe("Reminder: your event at Café & Cie");
      expect(mail.html).toContain("on Sunday, March 14, 2027 at 6:00 PM.");
    }
  });

  it("leaves the time out when the booking is gone", () => {
    const mail = eventReminderEmail("ada@example.com", {
      ...event,
      startTime: null,
      venueAddress: null,
      locale: "fr-CA",
    });
    expect(mail.html).toContain("24 personnes : dimanche 14 mars 2027.");
  });

  it.each([
    [
      "es-MX",
      "Tu evento en Café & Cie está confirmado",
      "24 personas: domingo, 14 de marzo de 2027, 6:00 pm. Recibimos tu depósito de $500.",
      "Tu solicitud de evento en Café & Cie",
      "no puede recibir a tu grupo de 24 personas el domingo, 14 de marzo de 2027.",
    ],
    [
      "fr-CA",
      "Votre événement chez Café & Cie est confirmé",
      "24 personnes : dimanche 14 mars 2027 à 18 h 00. Nous avons reçu votre dépôt de $500.",
      "Votre demande d'événement chez Café & Cie",
      "ne peut pas recevoir votre groupe de 24 personnes le dimanche 14 mars 2027.",
    ],
  ])("sends the yes and the no in %s", (locale, confirmed, yes, declined, no) => {
    const upcoming = {
      ...event,
      startTime: "18:00",
      venueAddress: null,
      deposit: "$500",
      depositTerms: null,
      locale,
    };
    const accepted = confirmationEmail("ada@example.com", upcoming);
    expect(accepted.subject).toBe(confirmed);
    expect(accepted.html).toContain(yes);

    const refused = requestDeclinedEmail("ada@example.com", { ...event, locale });
    expect(refused.subject).toBe(declined);
    expect(refused.html).toContain(no);
  });
});

describe("confirmationEmail deposit terms (#15534)", () => {
  it("states the terms the guest accepted under", () => {
    const mail = confirmationEmail("ada@example.com", {
      ...event,
      startTime: "18:00",
      venueAddress: null,
      deposit: "$500",
      depositTerms: { freeHours: 48, lateFee: "$150" },
    });
    expect(mail.html).toContain("at least 48 hours before it starts");
    expect(mail.html).toContain("the venue may keep $150");
  });
});
