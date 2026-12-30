import { describe, it, expect, vi, beforeEach } from "vitest";
import { ApiClient, ApiValidationError } from "./client.js";
import { ReservationsClient } from "./reservations.js";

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
  return new ReservationsClient(apiClient);
}

const fakePagination = {
  page: 1,
  limit: 10,
  total: 1,
  totalPages: 1,
  hasNext: false,
  hasPrev: false,
};

const fakeReservation = {
  id: "r1",
  venueId: "v1",
  guestId: "g1",
  tableId: "t1",
  partySize: 2,
  status: "CONFIRMED",
  date: "2026-06-01",
  startTime: "19:00",
  endTime: "20:30",
  durationMinutes: 90,
  notes: null,
  cancellationReason: null,
  cancellationNote: null,
  occasion: null,
  seatingPreference: null,
  guestName: null,
  guestEmail: null,
  guestPhone: null,
  userId: null,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

describe("ReservationsClient", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  describe("list", () => {
    it("requests /api/v1/reservations with no params when called with defaults", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ data: [fakeReservation], pagination: { ...fakePagination, total: 1 } })
      );

      await makeClient().list();

      const [url] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/reservations");
    });

    it("appends filter query params", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ data: [], pagination: { ...fakePagination, total: 0 } })
      );

      await makeClient().list({ venueId: "v1", date: "2026-06-01", status: "CONFIRMED" });

      const [url] = mockFetch.mock.calls[0]!;
      const parsed = new URL(url as string);
      expect(parsed.searchParams.get("venueId")).toBe("v1");
      expect(parsed.searchParams.get("date")).toBe("2026-06-01");
      expect(parsed.searchParams.get("status")).toBe("CONFIRMED");
    });

    it("returns the nested paginated response", async () => {
      const body = { data: [fakeReservation], pagination: { ...fakePagination, total: 1 } };
      mockFetch.mockResolvedValueOnce(jsonResponse(body));

      const result = await makeClient().list();
      expect(result).toEqual(body);
    });

    it("throws ApiValidationError when response is missing pagination object", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ data: [fakeReservation], total: 1, page: 1, limit: 10 })
      );

      await expect(makeClient().list()).rejects.toThrow(ApiValidationError);
    });

    it("throws ApiValidationError when data is not an array", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ data: fakeReservation, pagination: fakePagination })
      );

      await expect(makeClient().list()).rejects.toThrow(ApiValidationError);
    });
  });

  describe("me", () => {
    it("requests /api/v1/reservations/me with pagination", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ data: [], pagination: { ...fakePagination, total: 0 } })
      );

      await makeClient().me();

      const [url] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/reservations/me?page=1&limit=10");
    });

    it("passes custom page and limit", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({
          data: [],
          pagination: { page: 3, limit: 5, total: 0, totalPages: 0, hasNext: false, hasPrev: true },
        })
      );

      await makeClient().me(3, 5);

      const [url] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/reservations/me?page=3&limit=5");
    });

    it("throws ApiValidationError when pagination object is absent", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: [], total: 0, page: 1, limit: 10 }));

      await expect(makeClient().me()).rejects.toThrow(ApiValidationError);
    });
  });

  describe("get", () => {
    it("requests GET /api/v1/reservations/:id", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeReservation }));

      await makeClient().get("r1");

      const [url] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/reservations/r1");
    });

    it("unwraps data from ApiResponse", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeReservation }));

      const result = await makeClient().get("r1");
      expect(result).toEqual(fakeReservation);
    });
  });

  describe("create", () => {
    it("sends POST /api/v1/reservations with body", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeReservation }));

      await makeClient().create({
        venueId: "v1",
        guestId: "g1",
        tableId: "t1",
        partySize: 2,
        date: "2026-06-01",
        startTime: "19:00",
        endTime: "21:00",
      });

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/reservations");
      expect(options?.method).toBe("POST");
    });

    it("returns the created reservation", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeReservation }));

      const result = await makeClient().create({
        venueId: "v1",
        guestId: "g1",
        tableId: "t1",
        partySize: 2,
        date: "2026-06-01",
        startTime: "19:00",
        endTime: "21:00",
      });
      expect(result).toEqual(fakeReservation);
    });
  });

  describe("update", () => {
    it("sends PATCH /api/v1/reservations/:id", async () => {
      const updated = { ...fakeReservation, partySize: 4 };
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: updated }));

      await makeClient().update("r1", { partySize: 4 });

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/reservations/r1");
      expect(options?.method).toBe("PATCH");
      expect(JSON.parse(options?.body as string)).toMatchObject({ partySize: 4 });
    });
  });

  describe("updateWithWarning", () => {
    it("returns the reservation and the code of a warning about the move (#14695)", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({
          data: fakeReservation,
          warning: "The deposit will run out.",
          warningCode: "DEPOSIT_WOULD_EXPIRE",
        })
      );

      const result = await makeClient().updateWithWarning("r1", { partySize: 4 });

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/reservations/r1");
      expect(options?.method).toBe("PATCH");
      expect(JSON.parse(options?.body as string)).toEqual({ partySize: 4 });
      expect(result).toEqual({
        reservation: fakeReservation,
        warningCode: "DEPOSIT_WOULD_EXPIRE",
      });
    });

    it("keeps the saved reservation when the warning is one it does not know", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ data: fakeReservation, warningCode: "SOMETHING_NEWER" })
      );

      const result = await makeClient().updateWithWarning("r1", { partySize: 4 });

      expect(result.reservation).toEqual(fakeReservation);
    });
  });

  describe("markNoShow", () => {
    it("sends PATCH with status NO_SHOW and returns both the reservation and an optional warning (#5719 M2)", async () => {
      const noShow = { ...fakeReservation, status: "NO_SHOW" };
      mockFetch.mockResolvedValueOnce(
        jsonResponse({
          data: noShow,
          warning: "Deposit authorization is still pending — no charge was made.",
        })
      );

      const result = await makeClient().markNoShow("r1");

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/reservations/r1");
      expect(options?.method).toBe("PATCH");
      expect(JSON.parse(options?.body as string)).toEqual({ status: "NO_SHOW" });
      expect(result.reservation).toEqual(noShow);
      expect(result.warning).toMatch(/pending/i);
    });

    it("says so when staff go ahead for a party on record as seated (#15086)", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ data: { ...fakeReservation, status: "NO_SHOW" } })
      );
      await makeClient().markNoShow("r1", true);
      expect(JSON.parse(mockFetch.mock.calls[0]![1]?.body as string)).toEqual({
        status: "NO_SHOW",
        despiteSeating: true,
      });
    });

    it("omits warning when the response doesn't carry one", async () => {
      const noShow = { ...fakeReservation, status: "NO_SHOW" };
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: noShow }));

      const result = await makeClient().markNoShow("r1");

      expect(result.reservation).toEqual(noShow);
      expect(result.warning).toBeUndefined();
    });
  });

  describe("cancel", () => {
    it("sends DELETE /api/v1/reservations/:id", async () => {
      const cancelled = { ...fakeReservation, status: "CANCELLED" };
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: cancelled }));

      await makeClient().cancel("r1");

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/reservations/r1");
      expect(options?.method).toBe("DELETE");
    });
  });

  describe("cancelWithReason", () => {
    it("delegates to update with CANCELLED status", async () => {
      const cancelled = { ...fakeReservation, status: "CANCELLED" };
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: cancelled }));

      await makeClient().cancelWithReason("r1", {
        cancellationReason: "guest_request",
        cancellationNote: "Changed plans",
      });

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/reservations/r1");
      expect(options?.method).toBe("PATCH");
      const body = JSON.parse(options?.body as string);
      expect(body.status).toBe("CANCELLED");
      expect(body.cancellationReason).toBe("guest_request");
    });

    it("throws ApiValidationError when response is malformed", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: { id: "r1" } }));

      await expect(
        makeClient().cancelWithReason("r1", {
          cancellationReason: "guest_request",
        })
      ).rejects.toBeInstanceOf(ApiValidationError);
    });
  });

  describe("walkIn", () => {
    it("sends POST /api/v1/reservations/walk-in", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeReservation }));

      await makeClient().walkIn({ partySize: 2, tableId: "t1", venueId: "v1" });

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/reservations/walk-in");
      expect(options?.method).toBe("POST");
    });

    it("passes guestId through in the POST body when supplied (booking-guest-reuse M1.2)", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeReservation }));

      await makeClient().walkIn({ partySize: 2, tableId: "t1", venueId: "v1", guestId: "gst_1" });

      const [, options] = mockFetch.mock.calls[0]!;
      const body = JSON.parse(options?.body as string) as Record<string, unknown>;
      expect(body.guestId).toBe("gst_1");
    });

    it("sends no guestId key at all when it is omitted (never defaults to null)", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeReservation }));

      await makeClient().walkIn({ partySize: 2, tableId: "t1", venueId: "v1" });

      const [, options] = mockFetch.mock.calls[0]!;
      const body = JSON.parse(options?.body as string) as Record<string, unknown>;
      expect(body).not.toHaveProperty("guestId");
    });
  });

  describe("error handling", () => {
    it("propagates 404 errors", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ error: "Not Found", message: "Not found", statusCode: 404 }, 404)
      );

      await expect(makeClient().get("bad")).rejects.toThrow();
    });

    it("propagates network errors", async () => {
      mockFetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));

      await expect(makeClient().list()).rejects.toThrow(TypeError);
    });
  });

  describe("schema validation", () => {
    it("throws ApiValidationError when get() receives a malformed reservation", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: { id: "r1", status: "CONFIRMED" } }));

      await expect(makeClient().get("r1")).rejects.toBeInstanceOf(ApiValidationError);
    });

    it("invokes onError callback with ApiValidationError when get() receives a malformed response", async () => {
      const onError = vi.fn();
      const apiClient = new ApiClient({
        baseUrl: "https://api.test.com",
        maxRetries: 0,
        onError,
      });
      const client = new ReservationsClient(apiClient);

      mockFetch.mockResolvedValueOnce(jsonResponse({ data: { id: "r1", status: "CONFIRMED" } }));

      await expect(client.get("r1")).rejects.toBeInstanceOf(ApiValidationError);
      expect(onError).toHaveBeenCalledOnce();
      expect(onError.mock.calls[0]![0]).toBeInstanceOf(ApiValidationError);
    });

    it("throws ApiValidationError when list() receives a non-array data field", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ data: "not-an-array", total: 0, page: 1, limit: 10 })
      );

      await expect(makeClient().list()).rejects.toBeInstanceOf(ApiValidationError);
    });

    it("throws ApiValidationError when create() receives a malformed response", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: { id: "r1" } }));

      await expect(
        makeClient().create({
          venueId: "v1",
          guestId: "g1",
          tableId: "t1",
          partySize: 2,
          date: "2026-06-01",
          startTime: "19:00",
          endTime: "21:00",
        })
      ).rejects.toBeInstanceOf(ApiValidationError);
    });

    it("throws ApiValidationError when update() receives a malformed response", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: { id: "r1" } }));

      await expect(makeClient().update("r1", { partySize: 4 })).rejects.toBeInstanceOf(
        ApiValidationError
      );
    });

    it("throws ApiValidationError when cancel() receives a malformed response", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: { id: "r1" } }));

      await expect(makeClient().cancel("r1")).rejects.toBeInstanceOf(ApiValidationError);
    });

    it("throws ApiValidationError when cancelWithReason() receives a malformed response", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: { id: "r1" } }));

      await expect(
        makeClient().cancelWithReason("r1", { cancellationReason: "guest_request" })
      ).rejects.toBeInstanceOf(ApiValidationError);
    });

    it("throws ApiValidationError when walkIn() receives a malformed response", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: { id: "r1" } }));

      await expect(
        makeClient().walkIn({ partySize: 2, tableId: "t1", venueId: "v1" })
      ).rejects.toBeInstanceOf(ApiValidationError);
    });
  });
});

describe("ReservationsClient.manageReservation", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  const managedPayload = {
    reservation: {
      id: "res_1",
      date: "2026-06-15",
      startTime: "19:00",
      endTime: "21:00",
      partySize: 4,
      guestName: "Jane Doe",
      guestEmail: "jane@example.com",
      status: "PENDING",
      notes: null,
    },
    venue: {
      id: "venue_1",
      name: "The Oak Table",
      slug: "the-oak-table",
      ianaTimezone: "America/Los_Angeles",
    },
  };

  it("GETs /public/v1/reservations/manage with the URL-encoded token and unwraps data", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: managedPayload }));

    const result = await makeClient().manageReservation("tok/with+special");

    const [url, options] = mockFetch.mock.calls[0]!;
    const parsed = new URL(url as string);
    expect(parsed.pathname).toBe("/public/v1/reservations/manage");
    expect(parsed.searchParams.get("token")).toBe("tok/with+special");
    expect(options?.method ?? "GET").toBe("GET");
    expect(result).toEqual(managedPayload);
  });

  it("carries the venue cancellation (refund status and rebook offers) through", async () => {
    const venueCancellation = {
      refundStatus: "done",
      closureDate: "2026-11-05",
      closureMessage: "Closed for a private event",
      offers: [
        {
          id: "2026-11-05T01:30:00.000Z",
          date: "2026-11-04",
          startTime: "2026-11-05T01:30:00.000Z",
        },
      ],
      rebooked: null,
    };
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ data: { ...managedPayload, venueCancellation } })
    );

    const result = await makeClient().manageReservation("tok");
    expect(result.venueCancellation).toEqual(venueCancellation);
  });

  it("carries the rebooked state (new start and manage token) through", async () => {
    const venueCancellation = {
      refundStatus: "done",
      closureDate: "2026-11-05",
      closureMessage: "Closed for a private event",
      offers: [],
      rebooked: { startTime: "2026-11-08T02:00:00.000Z", manageToken: "tok-new" },
    };
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ data: { ...managedPayload, venueCancellation } })
    );

    const result = await makeClient().manageReservation("tok");
    expect(result.venueCancellation).toEqual(venueCancellation);
  });

  it("defaults the closure fields to null when an older API omits them", async () => {
    const venueCancellation = { refundStatus: "done", offers: [], rebooked: null };
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ data: { ...managedPayload, venueCancellation } })
    );

    const result = await makeClient().manageReservation("tok");
    expect(result.venueCancellation).toEqual({
      ...venueCancellation,
      closureDate: null,
      closureMessage: null,
    });
  });

  it("rejects an unknown refund status", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        data: { ...managedPayload, venueCancellation: { refundStatus: "weird", offers: [] } },
      })
    );

    await expect(makeClient().manageReservation("tok")).rejects.toBeInstanceOf(ApiValidationError);
  });

  it("accepts a null venue", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { ...managedPayload, venue: null } }));

    const result = await makeClient().manageReservation("tok");
    expect(result.venue).toBeNull();
  });

  it("throws ApiValidationError on a malformed reservation status", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        data: {
          ...managedPayload,
          reservation: { ...managedPayload.reservation, status: "BOGUS" },
        },
      })
    );

    await expect(makeClient().manageReservation("tok")).rejects.toBeInstanceOf(ApiValidationError);
  });

  it("carries an optional venue.phone through", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        data: {
          ...managedPayload,
          venue: { ...managedPayload.venue, phone: "+15035551234" },
        },
      })
    );

    const result = await makeClient().manageReservation("tok");
    expect(result.venue?.phone).toBe("+15035551234");
  });
});

describe("ReservationsClient.manageReservation night-of venue fields", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  const payload = {
    reservation: {
      id: "res_1",
      date: "2026-06-15",
      startTime: "2026-06-15T19:00:00.000Z",
      endTime: "2026-06-15T21:00:00.000Z",
      partySize: 4,
      guestName: "Jane Doe",
      guestEmail: "jane@example.com",
      status: "CONFIRMED",
      notes: null,
    },
    venue: {
      id: "venue_1",
      name: "The Oak Table",
      slug: "the-oak-table",
      ianaTimezone: "America/Los_Angeles",
    },
  };

  it("carries the venue address and tonight note through", async () => {
    const address = {
      line1: "1 Oak St",
      city: "Portland",
      region: "OR",
      postalCode: "97201",
      country: "US",
    };
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        data: { ...payload, venue: { ...payload.venue, address, tonightNote: "Patio's open" } },
      })
    );

    const result = await makeClient().manageReservation("tok");
    expect(result.venue?.address).toEqual(address);
    expect(result.venue?.tonightNote).toBe("Patio's open");
  });

  it("carries how many signals the booking already sent, undefined from an older API", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ data: { ...payload, guestSignals: { late: 2, arrived: 1 } } })
    );
    expect((await makeClient().manageReservation("tok")).guestSignals).toEqual({
      late: 2,
      arrived: 1,
    });

    mockFetch.mockResolvedValueOnce(jsonResponse({ data: payload }));
    expect((await makeClient().manageReservation("tok")).guestSignals).toBeUndefined();
  });

  it("leaves them undefined when the venue has none", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: payload }));

    const result = await makeClient().manageReservation("tok");
    expect(result.venue?.address).toBeUndefined();
    expect(result.venue?.tonightNote).toBeUndefined();
  });

  it("accepts tonightNote: null, the value the manage route sends when the venue has no note", async () => {
    // Captured from GET /public/v1/reservations/manage on demo-bistro (2026-12-16).
    // The route always includes tonightNote, and it is null when unset. A schema
    // that only allows a string or a missing key rejects the 200 and the page
    // shows "Something went wrong".
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        data: {
          reservation: {
            id: "cmxqhs7hk000501d5bwcugjr8",
            date: "2026-12-20",
            startTime: "2026-12-20T23:00:00.000Z",
            endTime: "2026-12-21T00:15:00.000Z",
            partySize: 2,
            guestName: "Schema Probe",
            guestEmail: "schema-probe@example.com",
            status: "CONFIRMED",
            notes: null,
          },
          venueCancellation: null,
          guestSignals: { late: 0, arrived: 0 },
          venue: {
            id: "demo-venue-bistro",
            name: "Demo Bistro",
            slug: "demo-bistro",
            ianaTimezone: "America/New_York",
            phone: "(206) 555-0142",
            modificationCutoffHours: null,
            maxPartySizeChange: null,
            tonightNote: null,
          },
        },
      })
    );

    const result = await makeClient().manageReservation("tok");
    expect(result.venue?.name).toBe("Demo Bistro");
    expect(result.venue?.tonightNote).toBeNull();
    expect(result.reservation.status).toBe("CONFIRMED");
  });
});

describe("ReservationsClient.signalManaged", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it("POSTs a running-late signal with the token as a Bearer header", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { kind: "running-late", minutes: 15 } }));

    const result = await makeClient().signalManaged("tok-abc", {
      kind: "running-late",
      minutes: 15,
    });

    const [url, options] = mockFetch.mock.calls[0]!;
    expect(new URL(url as string).pathname).toBe("/public/v1/reservations/manage/signal");
    expect(options?.method).toBe("POST");
    expect((options?.headers as Record<string, string>).Authorization).toBe("Bearer tok-abc");
    expect(JSON.parse(options?.body as string)).toEqual({ kind: "running-late", minutes: 15 });
    expect(result).toEqual({ kind: "running-late", minutes: 15 });
  });

  it("POSTs an arrived signal without minutes", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { kind: "arrived" } }));

    const result = await makeClient().signalManaged("tok-abc", { kind: "arrived" });

    const [, options] = mockFetch.mock.calls[0]!;
    expect(JSON.parse(options?.body as string)).toEqual({ kind: "arrived" });
    expect(result).toEqual({ kind: "arrived" });
  });

  it("surfaces a server refusal as an ApiClientError carrying the status", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse(
        {
          type: "about:blank",
          title: "Cannot Signal",
          status: 409,
          detail: "Signals are only accepted around the reservation time",
        },
        409
      )
    );

    await expect(makeClient().signalManaged("tok", { kind: "arrived" })).rejects.toMatchObject({
      statusCode: 409,
    });
  });

  it("rejects a malformed success body", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { kind: "bogus" } }));

    await expect(makeClient().signalManaged("tok", { kind: "arrived" })).rejects.toBeInstanceOf(
      ApiValidationError
    );
  });
});

describe("ReservationsClient.cancelManaged", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it("DELETEs /public/v1/reservations/manage with the token as a Bearer header and unwraps data", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { status: "CANCELLED" } }));

    const result = await makeClient().cancelManaged("tok-abc");

    const [url, options] = mockFetch.mock.calls[0]!;
    expect(new URL(url as string).pathname).toBe("/public/v1/reservations/manage");
    expect(options?.method).toBe("DELETE");
    expect((options?.headers as Record<string, string>).Authorization).toBe("Bearer tok-abc");
    expect(result).toEqual({ status: "CANCELLED" });
  });

  it("sends cancellationReason/cancellationNote as the JSON body when provided", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { status: "CANCELLED" } }));

    await makeClient().cancelManaged("tok-abc", {
      cancellationReason: "guest_cancelled",
      cancellationNote: "Change of plans",
    });

    const [, options] = mockFetch.mock.calls[0]!;
    expect(JSON.parse(options?.body as string)).toEqual({
      cancellationReason: "guest_cancelled",
      cancellationNote: "Change of plans",
    });
  });
});

describe("ReservationsClient.rebookManaged", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it("POSTs the offer id with the token as a Bearer header and returns the new manage token", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse(
        {
          data: { reservationId: "res_2", startTime: "2026-11-06T02:00:00.000Z" },
          manageToken: "tok-new",
        },
        201
      )
    );

    const result = await makeClient().rebookManaged("tok-abc", "2026-11-06T02:00:00.000Z");

    const [url, options] = mockFetch.mock.calls[0]!;
    expect(new URL(url as string).pathname).toBe("/public/v1/reservations/manage/rebook");
    expect(options?.method).toBe("POST");
    expect((options?.headers as Record<string, string>).Authorization).toBe("Bearer tok-abc");
    expect(JSON.parse(options?.body as string)).toEqual({ offerId: "2026-11-06T02:00:00.000Z" });
    expect(result).toEqual({
      reservationId: "res_2",
      startTime: "2026-11-06T02:00:00.000Z",
      manageToken: "tok-new",
    });
  });

  it("rejects a response without a manage token", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ data: { reservationId: "res_2", startTime: "2026-11-06T02:00:00.000Z" } }, 201)
    );

    await expect(makeClient().rebookManaged("tok", "x")).rejects.toBeInstanceOf(ApiValidationError);
  });
});

describe("ReservationsClient.modifyManaged", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  const modified = {
    id: "res_1",
    date: "2026-06-16",
    startTime: "20:00",
    endTime: "22:00",
    partySize: 4,
    guestName: "Jane Doe",
    guestEmail: "jane@example.com",
    status: "CONFIRMED",
    notes: null,
  };

  it("PATCHes /public/v1/reservations/manage with Bearer token, x-session-id and holdId", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { reservation: modified } }));

    const result = await makeClient().modifyManaged(
      "tok-abc",
      { partySize: 4 },
      { holdId: "hold_1", sessionId: "sess_1" }
    );

    const [url, options] = mockFetch.mock.calls[0]!;
    expect(new URL(url as string).pathname).toBe("/public/v1/reservations/manage");
    expect(options?.method).toBe("PATCH");
    const headers = options?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer tok-abc");
    expect(headers["x-session-id"]).toBe("sess_1");
    expect(JSON.parse(options?.body as string)).toEqual({ partySize: 4, holdId: "hold_1" });
    expect(result).toEqual(modified);
  });

  it("omits x-session-id and holdId when no hold is passed", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { reservation: modified } }));

    await makeClient().modifyManaged("tok-abc", { specialRequests: "window seat" });

    const [, options] = mockFetch.mock.calls[0]!;
    expect((options?.headers as Record<string, string>)["x-session-id"]).toBeUndefined();
    expect(JSON.parse(options?.body as string)).toEqual({ specialRequests: "window seat" });
  });
});

describe("ReservationsClient.manageReservation modification limits", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  const base = {
    reservation: {
      id: "res_1",
      date: "2026-06-15",
      startTime: "19:00",
      endTime: "21:00",
      partySize: 4,
      guestName: null,
      guestEmail: null,
      status: "CONFIRMED",
      notes: null,
    },
    venue: { id: "v", name: "V", slug: "v", ianaTimezone: "UTC" },
  };

  it("accepts the nullable modification fields on the venue", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        data: {
          ...base,
          venue: { ...base.venue, modificationCutoffHours: 4, maxPartySizeChange: null },
        },
      })
    );

    const result = await makeClient().manageReservation("tok");
    expect(result.venue?.modificationCutoffHours).toBe(4);
    expect(result.venue?.maxPartySizeChange).toBeNull();
  });

  it("still accepts a venue without the modification fields", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: base }));

    await expect(makeClient().manageReservation("tok")).resolves.toEqual(base);
  });
});

describe("ReservationsClient invites", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  const invite = {
    venue: {
      name: "The Oak Table",
      slug: "the-oak-table",
      address: {
        line1: "1 Market St",
        city: "Portland",
        region: "OR",
        postalCode: "97201",
        country: "US",
      },
    },
    date: "2026-06-15",
    time: "19:00",
    durationMinutes: 90,
    partySize: 4,
    rsvps: [{ firstName: "Sam", status: "IN" }],
    status: "CONFIRMED",
  };

  it("GETs /public/v1/invites/:token with the URL-encoded token and unwraps data", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: invite }));

    const result = await makeClient().getInvite("v1.tok/en");

    const [url, options] = mockFetch.mock.calls[0]!;
    expect(new URL(url as string).pathname).toBe("/public/v1/invites/v1.tok%2Fen");
    expect(options?.method ?? "GET").toBe("GET");
    expect(result).toEqual(invite);
  });

  it("GETs /public/v1/proposals/:token with the URL-encoded token and unwraps data", async () => {
    const proposal = {
      venue: {
        name: "The Oak Table",
        slug: "the-oak-table",
        currencyCode: "USD",
        address: {
          line1: "120 Dock Street",
          city: "Brooklyn",
          region: "NY",
          postalCode: "11201",
          country: "US",
        },
      },
      date: "2027-01-15",
      status: "SENT",
      seatCount: 16,
      pricePerHeadCents: 9000,
      minimumSpendCents: null,
      depositCents: 50000,
      arrangement: { tableIds: ["t1"] },
      floorPlan: { id: "fp1", name: "Main", layoutJson: { width: 800, height: 600 } },
      tables: [{ id: "t1", name: "T1", capacity: 8, floorPlanId: "fp1", shapeMetadata: null }],
    };
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: proposal }));

    const result = await makeClient().getProposal("tok/en");

    const [url] = mockFetch.mock.calls[0]!;
    expect(new URL(url as string).pathname).toBe("/public/v1/proposals/tok%2Fen");
    expect(result).toEqual(proposal);
  });

  it("POSTs /public/v1/proposals/:token/accept and returns the payment details", async () => {
    const due = {
      status: "PAYMENT_REQUIRED",
      clientSecret: "pi_secret",
      amountCents: 50000,
      currency: "usd",
    };
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: due }));

    const result = await makeClient().acceptProposal("tok/en");

    const [url, options] = mockFetch.mock.calls[0]!;
    expect(new URL(url as string).pathname).toBe("/public/v1/proposals/tok%2Fen/accept");
    expect(options?.method).toBe("POST");
    expect(result).toEqual(due);
  });

  it("POSTs /public/v1/proposals/:token/decline with optional note", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { status: "DECLINED" } }));

    const result = await makeClient().declineProposal("tok/en", "Can we do 7pm instead?");

    const [url, options] = mockFetch.mock.calls[0]!;
    expect(new URL(url as string).pathname).toBe("/public/v1/proposals/tok%2Fen/decline");
    expect(options?.method).toBe("POST");
    expect(JSON.parse(options?.body as string)).toEqual({ note: "Can we do 7pm instead?" });
    expect(result).toEqual({ status: "DECLINED" });
  });

  it("POSTs the first name and status to /public/v1/invites/:token/rsvp", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { ok: true } }, 201));

    await makeClient().rsvpInvite("v1.tok", { firstName: "Sam", status: "IN" });

    const [url, options] = mockFetch.mock.calls[0]!;
    expect(new URL(url as string).pathname).toBe("/public/v1/invites/v1.tok/rsvp");
    expect(options?.method).toBe("POST");
    expect(JSON.parse(options?.body as string)).toEqual({ firstName: "Sam", status: "IN" });
  });
});

describe("ReservationsClient party invite (manage token)", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it("createManagedInvite POSTs with the token as a Bearer header and returns the invite token", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { inviteToken: "v1.secret" } }, 201));

    const result = await makeClient().createManagedInvite("tok-abc");

    const [url, options] = mockFetch.mock.calls[0]!;
    expect(new URL(url as string).pathname).toBe("/public/v1/reservations/manage/invite");
    expect(options?.method).toBe("POST");
    expect((options?.headers as Record<string, string>).Authorization).toBe("Bearer tok-abc");
    expect(result).toBe("v1.secret");
  });

  it("getManagedInviteSummary GETs the RSVP counts with the Bearer header", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ data: { invited: true, confirmed: 2, declined: 1, partySize: 4 } })
    );

    const result = await makeClient().getManagedInviteSummary("tok-abc");

    const [url, options] = mockFetch.mock.calls[0]!;
    expect(new URL(url as string).pathname).toBe("/public/v1/reservations/manage/invite");
    expect((options?.headers as Record<string, string>).Authorization).toBe("Bearer tok-abc");
    expect(result).toEqual({ invited: true, confirmed: 2, declined: 1, partySize: 4 });
  });

  it("rejects a malformed summary body", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { invited: true } }));
    await expect(makeClient().getManagedInviteSummary("tok")).rejects.toThrow();
  });
});

describe("ReservationsClient time-upgrade authorization (manage token)", () => {
  const sampleAuth = {
    id: "rtua_1",
    venueId: "v1",
    reservationId: "r1",
    status: "ACTIVE" as const,
    explicitOptIn: true as const,
    serviceDate: "2026-07-10",
    originalStartTime: "2026-07-10T23:00:00.000Z",
    originalEndTime: "2026-07-11T00:30:00.000Z",
    targetStartTime: "2026-07-10T22:00:00.000Z",
    targetEndTime: "2026-07-10T23:30:00.000Z",
    targetLocalTime: "18:00",
    ianaTimezone: "America/New_York",
    partySize: 4,
    durationMinutes: 90,
    version: 1,
    authorizedAt: "2026-07-01T12:00:00.000Z",
    expiresAt: "2026-07-10T20:00:00.000Z",
    withdrawnAt: null,
    withdrawalReason: null,
    expiredAt: null,
    expiredReason: null,
    consumedAt: null,
    createdAt: "2026-07-01T12:00:00.000Z",
    updatedAt: "2026-07-01T12:00:00.000Z",
  };

  beforeEach(() => {
    mockFetch.mockReset();
  });

  it("createManagedTimeUpgrade POSTs with Bearer token and returns the authorization", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: sampleAuth }, 201));

    const body = {
      explicitOptIn: true as const,
      serviceDate: "2026-07-10",
      originalStartTime: "2026-07-10T23:00:00.000Z",
      targetStartTime: "2026-07-10T22:00:00.000Z",
      targetLocalTime: "18:00",
      partySize: 4,
      durationMinutes: 90,
      expiresAt: "2026-07-10T20:00:00.000Z",
    };

    const result = await makeClient().createManagedTimeUpgrade("tok-abc", body);

    const [url, options] = mockFetch.mock.calls[0]!;
    expect(new URL(url as string).pathname).toBe("/public/v1/reservations/manage/time-upgrade");
    expect(options?.method).toBe("POST");
    expect((options?.headers as Record<string, string>).Authorization).toBe("Bearer tok-abc");
    expect(JSON.parse(options?.body as string)).toEqual(body);
    expect(result).toEqual(sampleAuth);
  });

  it("getManagedTimeUpgrade GETs active authorization and history", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ data: { active: sampleAuth, history: [sampleAuth] } })
    );

    const result = await makeClient().getManagedTimeUpgrade("tok-abc");

    const [url, options] = mockFetch.mock.calls[0]!;
    expect(new URL(url as string).pathname).toBe("/public/v1/reservations/manage/time-upgrade");
    expect((options?.headers as Record<string, string>).Authorization).toBe("Bearer tok-abc");
    expect(result).toEqual({ active: sampleAuth, history: [sampleAuth] });
  });

  it("revokeManagedTimeUpgrade DELETEs with Bearer token and optional body", async () => {
    const withdrawn = {
      ...sampleAuth,
      status: "WITHDRAWN" as const,
      version: 2,
      withdrawnAt: "2026-07-02T12:00:00.000Z",
      withdrawalReason: "Changed plans",
    };
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: withdrawn }));

    const result = await makeClient().revokeManagedTimeUpgrade("tok-abc", "rtua/1", {
      reason: "Changed plans",
      expectedVersion: 1,
    });

    const [url, options] = mockFetch.mock.calls[0]!;
    expect(new URL(url as string).pathname).toBe(
      "/public/v1/reservations/manage/time-upgrade/rtua%2F1"
    );
    expect(options?.method).toBe("DELETE");
    expect((options?.headers as Record<string, string>).Authorization).toBe("Bearer tok-abc");
    expect(JSON.parse(options?.body as string)).toEqual({
      reason: "Changed plans",
      expectedVersion: 1,
    });
    expect(result).toEqual(withdrawn);
  });
});

describe("ReservationsClient public post-visit feedback (#13684)", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it("getPublicFeedback GETs /public/v1/feedback/:token and unwraps data", async () => {
    const context = {
      venueName: "The Oak Table",
      venueSlug: "the-oak-table",
      visitDate: "2026-12-20",
      submitted: false,
    };
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: context }));

    const result = await makeClient().getPublicFeedback("res_1.exp/sig");

    const [url, options] = mockFetch.mock.calls[0]!;
    expect(new URL(url as string).pathname).toBe("/public/v1/feedback/res_1.exp%2Fsig");
    expect(options?.method).toBe("GET");
    expect(result).toEqual(context);
  });

  it("submitPublicFeedback POSTs rating, tags, and comment and returns submitted: true", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { submitted: true } }, 201));

    const result = await makeClient().submitPublicFeedback("res_1.exp.sig", {
      rating: 5,
      tags: ["food", "service"],
      comment: "Wonderful evening!",
    });

    const [url, options] = mockFetch.mock.calls[0]!;
    expect(new URL(url as string).pathname).toBe("/public/v1/feedback/res_1.exp.sig");
    expect(options?.method).toBe("POST");
    expect(JSON.parse(options?.body as string)).toEqual({
      rating: 5,
      tags: ["food", "service"],
      comment: "Wonderful evening!",
    });
    expect(result).toEqual({ submitted: true });
  });

  it("surfaces 409 already submitted as ApiClientError", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse(
        {
          type: "about:blank",
          title: "Already Submitted",
          status: 409,
          detail: "Feedback was already submitted for this visit.",
        },
        409
      )
    );

    await expect(
      makeClient().submitPublicFeedback("res_1.exp.sig", { rating: 4 })
    ).rejects.toMatchObject({ statusCode: 409 });
  });
});
