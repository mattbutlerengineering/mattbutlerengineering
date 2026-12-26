import { describe, it, expect, vi, beforeEach } from "vitest";
import { ApiClient, ApiClientError, ApiValidationError } from "./client.js";
import { PublicVenueClient } from "./public-venue.js";

const mockFetch = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", mockFetch);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText: status === 200 ? "OK" : "Error",
    headers: { "Content-Type": "application/json" },
  });
}

function makeClient() {
  const apiClient = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });
  return new PublicVenueClient(apiClient);
}

describe("PublicVenueClient.recognizeGuest", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  const fakeRecognition = {
    recognized: true,
    firstName: "Jane",
    visitCount: 5,
    hasPreferences: true,
  };

  it("requests GET /public/v1/venues/:slug/guests/recognize with email query param", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeRecognition }));

    await makeClient().recognizeGuest("the-oak-table", "jane@example.com");

    const [url] = mockFetch.mock.calls[0]!;
    const parsed = new URL(url as string);
    expect(parsed.pathname).toBe("/public/v1/venues/the-oak-table/guests/recognize");
    expect(parsed.searchParams.get("email")).toBe("jane@example.com");
  });

  it("unwraps and returns the validated recognition result", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeRecognition }));

    const result = await makeClient().recognizeGuest("the-oak-table", "jane@example.com");
    expect(result).toEqual(fakeRecognition);
  });

  it("throws ApiValidationError when the response is malformed", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { recognized: true } }));

    await expect(
      makeClient().recognizeGuest("the-oak-table", "jane@example.com")
    ).rejects.toBeInstanceOf(ApiValidationError);
  });

  it("propagates errors from the server", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ error: "Not Found", message: "Venue not found", statusCode: 404 }, 404)
    );

    await expect(makeClient().recognizeGuest("missing", "jane@example.com")).rejects.toThrow();
  });

  it("surfaces the real RFC 7807 detail message on a 404, not a synthesized generic one", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse(
        {
          type: "about:blank",
          title: "Not Found",
          status: 404,
          detail: "No venue found with slug 'missing'.",
        },
        404
      )
    );

    const error = await makeClient()
      .recognizeGuest("missing", "jane@example.com")
      .catch((err: unknown) => err as ApiClientError);

    expect(error).toBeInstanceOf(ApiClientError);
    expect((error as ApiClientError).problemDetails.detail).toBe(
      "No venue found with slug 'missing'."
    );
  });
});

describe("PublicVenueClient.joinWaitlist", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  const joinPayload = {
    venueId: "v1",
    partySize: 4,
    guestName: "Jane Doe",
    guestPhone: "+15551234567",
  };

  it("sends POST /public/v1/venues/:slug/waitlist with the payload", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ data: { statusToken: "tok-1", position: 3, estimatedWaitMinutes: 45 } })
    );

    await makeClient().joinWaitlist("the-oak-table", joinPayload);

    const [url, options] = mockFetch.mock.calls[0]!;
    expect(url).toBe("https://api.test.com/public/v1/venues/the-oak-table/waitlist");
    expect(options?.method).toBe("POST");
    expect(JSON.parse(options?.body as string)).toEqual(joinPayload);
  });

  it("unwraps and returns the validated waitlist join result", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ data: { statusToken: "tok-1", position: 3, estimatedWaitMinutes: 45 } })
    );

    const result = await makeClient().joinWaitlist("the-oak-table", joinPayload);
    expect(result).toEqual({ statusToken: "tok-1", position: 3, estimatedWaitMinutes: 45 });
  });

  it("throws ApiValidationError when the response is malformed", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { position: 3 } }));

    await expect(makeClient().joinWaitlist("the-oak-table", joinPayload)).rejects.toBeInstanceOf(
      ApiValidationError
    );
  });

  it("propagates errors from the server", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ error: "Bad Request", message: "Invalid payload", statusCode: 400 }, 400)
    );

    await expect(makeClient().joinWaitlist("the-oak-table", joinPayload)).rejects.toThrow();
  });
});

describe("PublicVenueClient.depositIntent", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  const fakeIntent = {
    clientSecret: "pi_secret_test",
    depositId: "dep-1",
    amountCents: 2500,
    currency: "usd",
  };

  it("sends POST /public/v1/venues/:slug/deposits/payment-intent with the payload", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeIntent }));

    await makeClient().depositIntent("the-oak-table", { reservationId: "res-123" }, "sess-123");

    const [url, options] = mockFetch.mock.calls[0]!;
    expect(url).toBe("https://api.test.com/public/v1/venues/the-oak-table/deposits/payment-intent");
    expect(options?.method).toBe("POST");
    expect(JSON.parse(options?.body as string)).toEqual({ reservationId: "res-123" });
  });

  it("sends the booking session id as the x-session-id ownership proof (#6304)", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeIntent }));

    await makeClient().depositIntent("the-oak-table", { reservationId: "res-123" }, "sess-123");

    const [, options] = mockFetch.mock.calls[0]!;
    expect((options?.headers as Record<string, string>)["x-session-id"]).toBe("sess-123");
  });

  it("sends a checkout guest token as a header, never in the URL or body (#13902)", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeIntent }));

    await makeClient().depositIntent("the-oak-table", { holdId: "h1" }, "sess-123", "gc1.p.s");

    const [url, options] = mockFetch.mock.calls[0]!;
    expect((options?.headers as Record<string, string>)["x-guest-token"]).toBe("gc1.p.s");
    expect(`${url}${options?.body as string}`).not.toContain("gc1.p.s");
  });

  it("unwraps and returns the validated payment intent", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeIntent }));

    const result = await makeClient().depositIntent(
      "the-oak-table",
      { reservationId: "res-123" },
      "sess-123"
    );
    expect(result).toEqual(fakeIntent);
  });

  it("preserves intentType ('setup' | 'payment') for SetupIntent card-on-file responses (#12870)", async () => {
    const setupIntent = {
      ...fakeIntent,
      clientSecret: "seti_secret_test",
      intentType: "setup" as const,
    };
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: setupIntent }));

    const result = await makeClient().depositIntent(
      "the-oak-table",
      { holdId: "hold-123" },
      "sess-123"
    );
    expect(result).toEqual(setupIntent);
  });

  it("throws ApiValidationError when the response is malformed", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { clientSecret: "pi_secret_test" } }));

    await expect(
      makeClient().depositIntent("the-oak-table", { reservationId: "res-123" }, "sess-123")
    ).rejects.toBeInstanceOf(ApiValidationError);
  });

  it("propagates errors from the server", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ error: "Conflict", message: "Deposit already exists", statusCode: 409 }, 409)
    );

    await expect(
      makeClient().depositIntent("the-oak-table", { reservationId: "res-123" }, "sess-123")
    ).rejects.toThrow();
  });
});

describe("PublicVenueClient.waitlistEstimate", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it("sends GET /public/v1/venues/:slug/waitlist/status?token= and returns the validated estimate", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ data: { position: 1, estimatedWaitMinutes: 75, status: "waiting" } })
    );

    const result = await makeClient().waitlistEstimate("the-oak-table", "tok-1");

    const [url] = mockFetch.mock.calls[0]!;
    expect(url).toBe(
      "https://api.test.com/public/v1/venues/the-oak-table/waitlist/status?token=tok-1"
    );
    expect(result).toEqual({ position: 1, estimatedWaitMinutes: 75, status: "waiting" });
  });

  it("throws ApiValidationError when the response is malformed", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { position: 1 } }));

    await expect(makeClient().waitlistEstimate("the-oak-table", "tok-1")).rejects.toBeInstanceOf(
      ApiValidationError
    );
  });
});

describe("PublicVenueClient.memberStatus", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it("requests GET /public/v1/venues/:slug/member and returns the validated status", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { member: true, leadDays: 14 } }));

    const result = await makeClient().memberStatus("the-oak-table");

    const [url] = mockFetch.mock.calls[0]!;
    expect(new URL(url as string).pathname).toBe("/public/v1/venues/the-oak-table/member");
    expect(result).toEqual({ member: true, leadDays: 14 });
  });

  it("rejects a malformed status", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { member: "yes" } }));

    await expect(makeClient().memberStatus("the-oak-table")).rejects.toBeInstanceOf(
      ApiValidationError
    );
  });
});

describe("PublicVenueClient.requestEvent", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  const payload = {
    guestName: "Ada",
    guestEmail: "ada@example.com",
    partySize: 24,
    requestedDate: "2027-03-14",
  };

  it("POSTs to the slug's event-requests route and unwraps the result", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { id: "evr-1", status: "NEW" } }, 201));

    const result = await makeClient().requestEvent("the-oak-table", payload);

    const [url, options] = mockFetch.mock.calls[0]!;
    expect(url).toBe("https://api.test.com/public/v1/venues/the-oak-table/event-requests");
    expect(options?.method).toBe("POST");
    expect(JSON.parse(options?.body as string)).toEqual(payload);
    expect(result).toEqual({ id: "evr-1", status: "NEW" });
  });
});

describe("PublicVenueClient.createSlotAlert", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  const payload = {
    date: "2026-07-18",
    windowStartMin: 1080,
    windowEndMin: 1200,
    partySize: 4,
    guestName: "Alex Rivera",
    guestEmail: "alex@example.com",
    notificationConsentAt: "2026-07-10T12:00:00.000Z",
  };

  it("POSTs to /public/v1/venues/:slug/slot-alerts and returns the validated alert", async () => {
    const expected = {
      id: "alert-1",
      date: "2026-07-18",
      windowStartMin: 1080,
      windowEndMin: 1200,
      partySize: 4,
      status: "WAITING",
      createdAt: "2026-07-10T12:00:00.000Z",
    };
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: expected }, 201));

    const result = await makeClient().createSlotAlert("the-oak-table", payload);

    const [url, options] = mockFetch.mock.calls[0]!;
    expect(url).toBe("https://api.test.com/public/v1/venues/the-oak-table/slot-alerts");
    expect(options?.method).toBe("POST");
    expect(JSON.parse(options?.body as string)).toEqual(payload);
    expect(result).toEqual(expected);
  });

  it("throws ApiValidationError when the slot-alert response is malformed", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { id: "alert-1" } }, 201));

    await expect(makeClient().createSlotAlert("the-oak-table", payload)).rejects.toBeInstanceOf(
      ApiValidationError
    );
  });
});

describe("PublicVenueClient.claimSlotAlert", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it("POSTs /public/v1/venues/:slug/slot-alerts/claim with { claimToken } in body and returns the validated hold claim", async () => {
    const expected = {
      alertId: "alert-1",
      date: "2026-07-18",
      partySize: 4,
      expiresAt: "2026-07-10T12:15:00.000Z",
      sessionId: "sess-123",
      hold: {
        id: "hold-1",
        venueId: "venue-1",
        tableId: "table-1",
        date: "2026-07-18",
        startTime: "2026-07-18T19:00:00.000Z",
        endTime: "2026-07-18T21:00:00.000Z",
        partySize: 4,
        sessionId: "sess-123",
        expiresAt: "2026-07-10T12:15:00.000Z",
        createdAt: "2026-07-10T12:00:00.000Z",
      },
    };
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: expected }));

    const result = await makeClient().claimSlotAlert("the-oak-table", "tok/abc+1");

    const [url, options] = mockFetch.mock.calls[0]!;
    expect(url).toBe("https://api.test.com/public/v1/venues/the-oak-table/slot-alerts/claim");
    expect(options?.method).toBe("POST");
    expect(JSON.parse(options?.body as string)).toEqual({ claimToken: "tok/abc+1" });
    expect(result).toEqual(expected);
  });

  it("propagates 410 expired claim errors cleanly", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse(
        {
          type: "about:blank",
          title: "Claim Expired",
          status: 410,
          detail: "This claim link has expired.",
        },
        410
      )
    );

    const err = await makeClient()
      .claimSlotAlert("the-oak-table", "expired-tok")
      .catch((e: unknown) => e as ApiClientError);
    expect(err).toBeInstanceOf(ApiClientError);
    expect((err as ApiClientError).statusCode).toBe(410);
  });
});

describe("PublicVenueClient slot-alert manage token endpoints (#13122)", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  const statusView = {
    id: "alert-1",
    date: "2026-07-18",
    windowStartMin: 1140,
    windowEndMin: 1260,
    partySize: 2,
    status: "WAITING" as const,
    notifiedAt: null,
    expiresAt: null,
    declinedAt: null,
    createdAt: "2026-07-10T12:00:00.000Z",
  };

  it("slotAlertStatus sends GET with Bearer token and validates SlotAlertStatusView", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: statusView }));

    const result = await makeClient().slotAlertStatus("the-oak-table", "mgr-tok-1");

    const [url, options] = mockFetch.mock.calls[0]!;
    expect(url).toBe("https://api.test.com/public/v1/venues/the-oak-table/slot-alerts/status");
    expect(options?.method).toBe("GET");
    expect((options?.headers as Record<string, string>)?.Authorization).toBe("Bearer mgr-tok-1");
    expect(result).toEqual(statusView);
  });

  it("declineSlotAlert sends POST with Bearer token and returns updated status", async () => {
    const declined = {
      ...statusView,
      status: "CANCELLED" as const,
      declinedAt: "2026-07-10T12:05:00.000Z",
    };
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: declined }));

    const result = await makeClient().declineSlotAlert("the-oak-table", "mgr-tok-1");

    const [url, options] = mockFetch.mock.calls[0]!;
    expect(url).toBe("https://api.test.com/public/v1/venues/the-oak-table/slot-alerts/decline");
    expect(options?.method).toBe("POST");
    expect((options?.headers as Record<string, string>)?.Authorization).toBe("Bearer mgr-tok-1");
    expect(result).toEqual(declined);
  });

  it("cancelSlotAlert sends DELETE with Bearer token and returns updated status", async () => {
    const cancelled = {
      ...statusView,
      status: "CANCELLED" as const,
    };
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: cancelled }));

    const result = await makeClient().cancelSlotAlert("the-oak-table", "mgr-tok-1");

    const [url, options] = mockFetch.mock.calls[0]!;
    expect(url).toBe("https://api.test.com/public/v1/venues/the-oak-table/slot-alerts/cancel");
    expect(options?.method).toBe("DELETE");
    expect((options?.headers as Record<string, string>)?.Authorization).toBe("Bearer mgr-tok-1");
    expect(result).toEqual(cancelled);
  });
});
