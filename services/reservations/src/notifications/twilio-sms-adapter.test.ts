import { describe, it, expect, vi, beforeEach } from "vitest";
import { TwilioSmsAdapter } from "./twilio-sms-adapter.js";
import { ProviderRejectedError } from "./provider-rejected-error.js";
import type { SmsNotificationInput, WaitlistUpdateInput, WinbackMessageInput } from "./sms-port.js";

const mockCreate = vi.fn().mockResolvedValue({ sid: "SM123", status: "queued" });
const mockTwilioClient = {
  messages: {
    create: mockCreate,
  },
};

const defaultSmsInput: SmsNotificationInput = {
  reservationId: "res_abc123",
  date: "2026-06-15",
  startTime: "19:00",
  venueTimezone: "America/Los_Angeles",
  partySize: 4,
  guestName: "Jane Doe",
  guestPhone: "+15551234567",
  venueName: "The Oak Table",
  manageToken: "tok_abc123",
  manageBaseUrl: "https://app.mbe.dev",
};

const defaultWaitlistInput: WaitlistUpdateInput = {
  guestName: "Jane Doe",
  guestPhone: "+15551234567",
  venueName: "The Oak Table",
  date: "2026-06-15",
  partySize: 2,
  manageToken: "tok_abc123",
  manageBaseUrl: "https://app.mbe.dev",
};

const defaultWinbackInput: WinbackMessageInput = {
  guestName: "Jane Doe",
  guestPhone: "+15551234567",
  venueName: "The Oak Table",
  manageBaseUrl: "https://app.mbe.dev",
};

describe("TwilioSmsAdapter", () => {
  beforeEach(() => {
    mockCreate.mockClear();
    mockCreate.mockResolvedValue({ sid: "SM123", status: "queued" });
  });

  it("sendBookingReminder sends SMS to guest phone", async () => {
    const adapter = new TwilioSmsAdapter({
      client: mockTwilioClient as never,
      fromNumber: "+15559876543",
    });

    await adapter.sendBookingReminder(defaultSmsInput);

    expect(mockCreate).toHaveBeenCalledOnce();
    const call = mockCreate.mock.calls[0]![0];
    expect(call.to).toBe("+15551234567");
    expect(call.from).toBe("+15559876543");
    expect(call.body).toContain("The Oak Table");
    expect(call.body).toContain("7:00 PM");
    expect(call.body).toContain("June 15");
    expect(call.body.length).toBeLessThanOrEqual(160);
  });

  it("sendBookingReminder rejects a date string missing a segment", async () => {
    const adapter = new TwilioSmsAdapter({
      client: mockTwilioClient as never,
      fromNumber: "+15559876543",
    });

    await expect(
      adapter.sendBookingReminder({ ...defaultSmsInput, date: "2026-06" })
    ).rejects.toThrow("Invalid date string: 2026-06");
  });

  it("sendBookingReminder rejects non-numeric and impossible calendar dates", async () => {
    const adapter = new TwilioSmsAdapter({
      client: mockTwilioClient as never,
      fromNumber: "+15559876543",
    });

    for (const badDate of ["2026-ab-15", "2026-13-01", "2026-02-29", "2026-02-30", "2026-06-00"]) {
      await expect(
        adapter.sendBookingReminder({ ...defaultSmsInput, date: badDate })
      ).rejects.toThrow(`Invalid date string: ${badDate}`);
    }
  });

  it("sendBookingReminder formats SMS dates in UTC without process-timezone drift", async () => {
    const spy = vi.spyOn(Date.prototype, "toLocaleDateString");
    try {
      const adapter = new TwilioSmsAdapter({
        client: mockTwilioClient as never,
        fromNumber: "+15559876543",
      });

      await adapter.sendBookingReminder({ ...defaultSmsInput, date: "2024-02-29" });
      expect(mockCreate.mock.calls[0]![0].body).toContain("February 29");
      const lastCall = spy.mock.calls[spy.mock.calls.length - 1];
      expect(lastCall?.[1]).toEqual({ month: "long", day: "numeric", timeZone: "UTC" });
    } finally {
      spy.mockRestore();
    }
  });

  it.each([
    [
      "es-MX",
      "Ana, recordatorio: Café Olé, 1 de marzo, 7:00 pm, 2 personas. Administra: ",
      "Recordatorio: Café Olé, 1 de marzo, 7:00 pm, 1 persona. Administra: ",
    ],
    [
      "fr-CA",
      "Ana, rappel : Café Olé, 1er mars à 19 h 00, 2 personnes. Gérez : ",
      "Rappel : Café Olé, 1er mars à 19 h 00, 1 personne. Gérez : ",
    ],
  ])(
    "sendBookingReminder writes to a guest who booked in %s (#14739)",
    async (locale, named, unnamed) => {
      const adapter = new TwilioSmsAdapter({
        client: mockTwilioClient as never,
        fromNumber: "+15559876543",
      });
      const input = {
        ...defaultSmsInput,
        venueName: "Café Olé",
        date: "2026-03-01",
        startTime: "19:00",
        manageBaseUrl: "https://m.co",
        locale,
      };
      const url = "https://m.co/hospitality/reservations/manage?token=tok_abc123";

      await adapter.sendBookingReminder({ ...input, guestName: "Ana", partySize: 2 });
      await adapter.sendBookingReminder({ ...input, guestName: null, partySize: 1 });
      // A long name falls back to a shorter text; the link is never cut.
      await adapter.sendBookingReminder({ ...input, guestName: "A".repeat(60), partySize: 2 });

      const bodies = mockCreate.mock.calls.map((c) => (c[0] as { body: string }).body);
      expect(bodies[0]).toBe(named + url);
      expect(bodies[1]).toBe(unnamed + url);
      expect(bodies[2]).toContain(url);
      expect(bodies[2]!.length).toBeLessThanOrEqual(160);
    }
  );

  it("sendBookingReminder keeps a curly apostrophe from making the text cost more (#14739)", async () => {
    const adapter = new TwilioSmsAdapter({
      client: mockTwilioClient as never,
      fromNumber: "+15559876543",
    });

    await adapter.sendBookingReminder({
      ...defaultSmsInput,
      venueName: "L\u2019Express",
      locale: "fr-CA",
    });

    expect(mockCreate.mock.calls[0]![0].body).toContain("L'Express");
  });

  it("sendBookingReminder includes manage link", async () => {
    const adapter = new TwilioSmsAdapter({
      client: mockTwilioClient as never,
      fromNumber: "+15559876543",
    });

    await adapter.sendBookingReminder(defaultSmsInput);

    const call = mockCreate.mock.calls[0]![0];
    expect(call.body).toContain(
      "https://app.mbe.dev/hospitality/reservations/manage?token=tok_abc123"
    );
  });

  it("sendWaitlistUpdate sends SMS with waitlist info", async () => {
    const adapter = new TwilioSmsAdapter({
      client: mockTwilioClient as never,
      fromNumber: "+15559876543",
    });

    await adapter.sendWaitlistUpdate(defaultWaitlistInput);

    expect(mockCreate).toHaveBeenCalledOnce();
    const call = mockCreate.mock.calls[0]![0];
    expect(call.to).toBe("+15551234567");
    expect(call.body).toContain("The Oak Table");
    expect(call.body).toContain("waitlist");
    expect(call.body).toContain(
      "https://app.mbe.dev/hospitality/reservations/manage?token=tok_abc123"
    );
    expect(call.body.length).toBeLessThanOrEqual(160);
  });

  it("sendWinbackMessage sends win-back SMS", async () => {
    const adapter = new TwilioSmsAdapter({
      client: mockTwilioClient as never,
      fromNumber: "+15559876543",
    });

    await adapter.sendWinbackMessage(defaultWinbackInput);

    expect(mockCreate).toHaveBeenCalledOnce();
    const call = mockCreate.mock.calls[0]![0];
    expect(call.to).toBe("+15551234567");
    expect(call.body).toContain("The Oak Table");
    expect(call.body.length).toBeLessThanOrEqual(160);
  });

  it.each([
    ["es-MX", "Jane, te extrañamos en The Oak Table. Vuelve a reservar: "],
    ["fr-CA", "Jane, vous nous manquez chez The Oak Table. Réservez à nouveau : "],
  ])(
    "sendWinbackMessage writes to a guest who last booked in %s (#14763)",
    async (locale, text) => {
      const adapter = new TwilioSmsAdapter({
        client: mockTwilioClient as never,
        fromNumber: "+15559876543",
      });

      await adapter.sendWinbackMessage({
        ...defaultWinbackInput,
        guestName: "Jane",
        manageBaseUrl: "https://m.co/v/oak",
        locale,
      });

      expect(mockCreate.mock.calls[0]![0].body).toBe(`${text}https://m.co/v/oak`);
    }
  );

  it("no-ops gracefully when client is null (missing Twilio config)", async () => {
    const adapter = new TwilioSmsAdapter({
      client: null,
      fromNumber: "+15559876543",
    });

    await expect(adapter.sendBookingReminder(defaultSmsInput)).resolves.toBeUndefined();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("retries on transient failure (3 attempts with exponential backoff)", async () => {
    mockCreate
      .mockRejectedValueOnce(new Error("Twilio temporary error"))
      .mockRejectedValueOnce(new Error("Twilio temporary error"))
      .mockResolvedValueOnce({ sid: "SM456", status: "queued" });

    const adapter = new TwilioSmsAdapter({
      client: mockTwilioClient as never,
      fromNumber: "+15559876543",
      retryDelayMs: 1, // speed up test
    });

    await adapter.sendBookingReminder(defaultSmsInput);

    expect(mockCreate).toHaveBeenCalledTimes(3);
  });

  it("throws after 3 failed attempts", async () => {
    mockCreate.mockRejectedValue(new Error("Twilio permanent error"));

    const adapter = new TwilioSmsAdapter({
      client: mockTwilioClient as never,
      fromNumber: "+15559876543",
      retryDelayMs: 1, // speed up test
    });

    await expect(adapter.sendBookingReminder(defaultSmsInput)).rejects.toThrow(
      "Twilio permanent error"
    );

    expect(mockCreate).toHaveBeenCalledTimes(3);
  });

  it("handles null guestName gracefully (uses fallback)", async () => {
    const adapter = new TwilioSmsAdapter({
      client: mockTwilioClient as never,
      fromNumber: "+15559876543",
    });

    await adapter.sendBookingReminder({ ...defaultSmsInput, guestName: null });

    expect(mockCreate).toHaveBeenCalledOnce();
    const call = mockCreate.mock.calls[0]![0];
    expect(call.body).not.toContain("null");
  });

  describe("waitlist notifications", () => {
    it.each(["https://eat.example/c/tok", `https://eat.example/c/${"t".repeat(120)}`])(
      "writes the offered time on a 12-hour clock (#14458): %s",
      async (claimUrl) => {
        const adapter = new TwilioSmsAdapter({
          client: mockTwilioClient as never,
          fromNumber: "+15559876543",
        });

        await adapter.sendTimeWaitlistOffer({
          guestPhone: "+15551234567",
          guestName: "Jane",
          venueName: "The Oak Table",
          serviceDate: "2026-06-05",
          requestedTime: "19:00",
          partySize: 2,
          claimUrl,
        });

        const { body } = mockCreate.mock.calls[0]![0];
        expect(body).toContain("7:00 PM");
        expect(body).not.toContain("19:00");
      }
    );

    const addedInput = {
      guestPhone: "+15551234567",
      guestName: "Jane Doe",
      position: 3,
      estimatedWaitMinutes: 25,
    };
    const positionInput = {
      guestPhone: "+15551234567",
      guestName: "Jane Doe",
      position: 1,
      estimatedWaitMinutes: 5,
    };
    const tableReadyInput = {
      guestPhone: "+15551234567",
      guestName: "Jane Doe",
    };

    function adapter() {
      return new TwilioSmsAdapter({
        client: mockTwilioClient as never,
        fromNumber: "+15559876543",
      });
    }

    it("sendWaitlistAdded sends position + estimated wait", async () => {
      await adapter().sendWaitlistAdded(addedInput);

      expect(mockCreate).toHaveBeenCalledOnce();
      const call = mockCreate.mock.calls[0]![0];
      expect(call.to).toBe("+15551234567");
      expect(call.from).toBe("+15559876543");
      expect(call.body).toContain("#3");
      expect(call.body).toContain("25 min");
      expect(call.body.length).toBeLessThanOrEqual(160);
    });

    it("sendWaitlistAdded says the estimate is unavailable (never 0 min) when null", async () => {
      await adapter().sendWaitlistAdded({ ...addedInput, estimatedWaitMinutes: null });

      const call = mockCreate.mock.calls[0]![0];
      expect(call.body).toContain("#3");
      expect(call.body).toContain("estimate unavailable");
      expect(call.body).not.toMatch(/\d+ min/);
      expect(call.body.length).toBeLessThanOrEqual(160);
    });

    it("sendWaitlistPositionUpdate omits the estimate (never 0 min) when null", async () => {
      await adapter().sendWaitlistPositionUpdate({ ...positionInput, estimatedWaitMinutes: null });

      const call = mockCreate.mock.calls[0]![0];
      expect(call.body).toContain("#1");
      expect(call.body).not.toMatch(/\d+ min/);
    });

    it("sendWaitlistPositionUpdate sends the updated position", async () => {
      await adapter().sendWaitlistPositionUpdate(positionInput);

      const call = mockCreate.mock.calls[0]![0];
      expect(call.body).toContain("#1");
      expect(call.body).toContain("5 min");
      expect(call.body.length).toBeLessThanOrEqual(160);
    });

    it("sendWaitlistTableReady sends the table-ready message", async () => {
      await adapter().sendWaitlistTableReady(tableReadyInput);

      const call = mockCreate.mock.calls[0]![0];
      expect(call.body).toContain("table is ready");
      expect(call.body).toContain("5 minutes");
      expect(call.body.length).toBeLessThanOrEqual(160);
    });

    it("names the venue in every waitlist text (#14738)", async () => {
      const a = adapter();
      const venueName = "The Oak Table";
      await a.sendWaitlistAdded({ ...addedInput, venueName });
      await a.sendWaitlistPositionUpdate({ ...positionInput, venueName });
      await a.sendWaitlistTableReady({ ...tableReadyInput, venueName });

      expect(mockCreate.mock.calls.map(([call]) => call.body)).toEqual([
        "Jane Doe, you're #3 at The Oak Table, est. 25 min wait. We'll text when your table is ready.",
        "Jane Doe, update: you're now #1 at The Oak Table, est. 5 min.",
        "Jane Doe, your table at The Oak Table is ready! Please check in within 5 minutes.",
      ]);
    });

    it("drops the guest's name before the venue or the message when it is too long (#14738)", async () => {
      const long = { guestName: "X".repeat(200), venueName: "The Oak Table" };
      await adapter().sendWaitlistTableReady({ ...tableReadyInput, ...long });

      expect(mockCreate.mock.calls[0]![0].body).toBe(
        "Your table at The Oak Table is ready! Please check in within 5 minutes."
      );
    });

    it("uses the Guest fallback when guestName is null", async () => {
      const a = adapter();
      await a.sendWaitlistAdded({ ...addedInput, guestName: null });
      await a.sendWaitlistPositionUpdate({ ...positionInput, guestName: null });
      await a.sendWaitlistTableReady({ ...tableReadyInput, guestName: null });

      for (const call of mockCreate.mock.calls) {
        expect(call[0].body).toMatch(/^Guest,/);
        expect(call[0].body).not.toContain("null");
      }
    });

    it.each([
      [
        "es-MX",
        [
          "Ana, tienes el lugar 3 en la fila en Oak, espera aprox. de 25 min. Te escribiremos cuando tu mesa esté lista.",
          "Tienes el lugar 3 en la fila, sin tiempo estimado. Te escribiremos cuando tu mesa esté lista.",
          "Ana, ahora tienes el lugar 1 en la fila en Oak, aprox. 5 min.",
          "Ana, ¡tu mesa en Oak esta lista! Preséntate en los proximos 5 minutos.",
          "¡Tu mesa esta lista! Preséntate en los proximos 5 minutos.",
          "Ana, hay una mesa libre en Oak: 1 de marzo, 7:00 pm, 2 personas. Resérvala en 30 min: https://x.co/c",
        ],
      ],
      [
        "fr-CA",
        [
          "Ana, vous etes en position 3 chez Oak, environ 25 min d'attente. Nous vous écrirons quand votre table sera prete.",
          "Vous etes en position 3, attente non estimée. Nous vous écrirons quand votre table sera prete.",
          "Ana, vous etes maintenant en position 1 chez Oak, environ 5 min.",
          "Ana, votre table chez Oak est prete! Présentez-vous d'ici 5 minutes.",
          "Votre table est prete! Présentez-vous d'ici 5 minutes.",
          "Ana, une table s'est libérée chez Oak : 1er mars à 19 h 00, 2 personnes. Réservez d'ici 30 min : https://x.co/c",
        ],
      ],
    ])("writes every waitlist text in %s (#14763)", async (locale, texts) => {
      const a = adapter();
      const ana = { guestPhone: "+15551234567", guestName: "Ana", venueName: "Oak", locale };
      const nobody = { ...ana, guestName: null, venueName: null };
      await a.sendWaitlistAdded({ ...ana, position: 3, estimatedWaitMinutes: 25 });
      await a.sendWaitlistAdded({ ...nobody, position: 3, estimatedWaitMinutes: null });
      await a.sendWaitlistPositionUpdate({ ...ana, position: 1, estimatedWaitMinutes: 5 });
      await a.sendWaitlistTableReady(ana);
      await a.sendWaitlistTableReady(nobody);
      await a.sendTimeWaitlistOffer({
        ...ana,
        serviceDate: "2027-03-01",
        requestedTime: "19:00",
        partySize: 2,
        claimUrl: "https://x.co/c",
      });

      expect(mockCreate.mock.calls.map(([call]) => call.body)).toEqual(texts);
    });

    it("no-ops gracefully when client is null", async () => {
      const a = new TwilioSmsAdapter({ client: null, fromNumber: "+15559876543" });

      await expect(a.sendWaitlistAdded(addedInput)).resolves.toBeUndefined();
      await expect(a.sendWaitlistPositionUpdate(positionInput)).resolves.toBeUndefined();
      await expect(a.sendWaitlistTableReady(tableReadyInput)).resolves.toBeUndefined();
      expect(mockCreate).not.toHaveBeenCalled();
    });

    it("fits an over-long name's text in one segment, whole", async () => {
      await adapter().sendWaitlistAdded({ ...addedInput, guestName: "X".repeat(200) });

      expect(mockCreate.mock.calls[0]![0].body).toBe(
        "You're #3, est. 25 min wait. We'll text when your table is ready."
      );
    });
  });

  describe("booking reminder link", () => {
    const reminderAdapter = (): TwilioSmsAdapter =>
      new TwilioSmsAdapter({ client: mockTwilioClient as never, fromNumber: "+15559876543" });

    it("never truncates a real-length manage token and shows venue-local time", async () => {
      const token = Buffer.from(
        `res_abc123:jane@example.com:1790000000000:${"a".repeat(64)}`
      ).toString("base64url");
      await reminderAdapter().sendBookingReminder({
        ...defaultSmsInput,
        manageToken: token,
        startTime: "2026-06-15T23:00:00.000Z",
        venueTimezone: "America/New_York",
      });
      const body = mockCreate.mock.calls[0]![0].body as string;
      expect(body.endsWith(`?token=${encodeURIComponent(token)}`)).toBe(true);
      expect(body).toContain("7:00 PM");
    });

    it("never truncates a real-length manage token in a waitlist update", async () => {
      const token = Buffer.from(
        `res_abc123:jane@example.com:1790000000000:${"a".repeat(64)}`
      ).toString("base64url");
      await reminderAdapter().sendWaitlistUpdate({
        ...defaultWaitlistInput,
        manageToken: token,
        venueName: "The Oak Table and Wine Garden",
      });
      const body = mockCreate.mock.calls[0]![0].body as string;
      expect(body.endsWith(`?token=${encodeURIComponent(token)}`)).toBe(true);
      expect(body.toLowerCase()).toContain("waitlist");
    });

    it("encodes reserved characters in the token", async () => {
      await reminderAdapter().sendBookingReminder({ ...defaultSmsInput, manageToken: "a b&c" });
      expect(mockCreate.mock.calls[0]![0].body).toContain("?token=a%20b%26c");
    });
  });
});

describe("sendWinbackMessage failures", () => {
  const twilioError = (status: number) =>
    Object.assign(new Error("The 'To' number +15551234567 is not valid"), { status, code: 21211 });
  const adapter = () =>
    new TwilioSmsAdapter({
      client: mockTwilioClient as never,
      fromNumber: "+15559876543",
      retryDelayMs: 0,
    });
  const failure = () =>
    adapter()
      .sendWinbackMessage(defaultWinbackInput)
      .catch((e: unknown) => e);

  beforeEach(() => {
    mockCreate.mockReset();
  });

  it("reports a 4xx refusal as a proven rejection, without the guest's number", async () => {
    mockCreate.mockRejectedValue(twilioError(400));

    const err = await failure();

    expect(err).toBeInstanceOf(ProviderRejectedError);
    expect((err as Error).message).toContain("21211");
    expect((err as Error).message).not.toContain("+15551234567");
  });

  it.each([408, 429, 500])("leaves a %i ambiguous", async (status) => {
    mockCreate.mockRejectedValue(twilioError(status));

    expect(await failure()).not.toBeInstanceOf(ProviderRejectedError);
  });

  it("stays ambiguous when an earlier attempt may have been delivered", async () => {
    mockCreate
      .mockRejectedValueOnce(new Error("socket hang up"))
      .mockRejectedValue(twilioError(400));

    expect(await failure()).not.toBeInstanceOf(ProviderRejectedError);
  });
});
