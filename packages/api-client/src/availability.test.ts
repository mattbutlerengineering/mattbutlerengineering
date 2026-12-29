import { describe, it, expect, vi, beforeEach } from "vitest";
import { ApiClient } from "./client.js";
import { AvailabilityClient, HoldsClient } from "./availability.js";

const mockFetch = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", mockFetch);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText: status === 200 ? "OK" : "Error",
    headers: { "Content-Type": "application/json" },
  });
}

function makeApiClient() {
  return new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });
}

const fakeTimeSlot = {
  time: "19:00",
  available: true,
  tableIds: ["t1", "t2"],
};

const fakeDateAvailability = {
  date: "2026-06-01",
  available: true,
  slotsCount: 5,
};

// The staff holds methods validate success bodies against the endpoint
// definition's schemas, so these fakes are complete wire bodies.
const fakeHold = {
  id: "h1",
  venueId: "v1",
  tableId: "t1",
  date: "2026-06-01",
  startTime: "2026-06-01T19:00:00.000Z",
  endTime: "2026-06-01T20:30:00.000Z",
  partySize: 2,
  sessionId: "sess-abc",
  expiresAt: "2026-06-01T19:10:00.000Z",
  createdAt: "2026-06-01T19:00:00.000Z",
};

const fakeReservation = {
  id: "r1",
  date: "2026-06-01",
  startTime: "2026-06-01T19:00:00.000Z",
  endTime: "2026-06-01T20:30:00.000Z",
  partySize: 2,
  status: "CONFIRMED",
  notes: null,
  cancellationReason: null,
  cancellationNote: null,
  occasion: null,
  seatingPreference: null,
  guestName: null,
  guestEmail: null,
  guestPhone: null,
  guestId: "g1",
  userId: null,
  tableId: "t1",
  venueId: "v1",
  createdAt: "2026-06-01T18:00:00.000Z",
  updatedAt: "2026-06-01T18:00:00.000Z",
};

describe("AvailabilityClient", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  describe("getTimeSlots", () => {
    it("requests /api/v1/availability/:venueId with required params", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: [fakeTimeSlot] }));

      await new AvailabilityClient(makeApiClient()).getTimeSlots({
        venueId: "v1",
        date: "2026-06-01",
        partySize: 2,
      });

      const [url] = mockFetch.mock.calls[0]!;
      const parsed = new URL(url as string);
      expect(parsed.pathname).toBe("/api/v1/availability/v1");
      expect(parsed.searchParams.get("date")).toBe("2026-06-01");
      expect(parsed.searchParams.get("partySize")).toBe("2");
    });

    it("includes optional duration when provided", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: [] }));

      await new AvailabilityClient(makeApiClient()).getTimeSlots({
        venueId: "v1",
        date: "2026-06-01",
        partySize: 2,
        duration: 90,
      });

      const [url] = mockFetch.mock.calls[0]!;
      expect(new URL(url as string).searchParams.get("duration")).toBe("90");
    });

    it("omits duration when not provided", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: [] }));

      await new AvailabilityClient(makeApiClient()).getTimeSlots({
        venueId: "v1",
        date: "2026-06-01",
        partySize: 2,
      });

      const [url] = mockFetch.mock.calls[0]!;
      expect(new URL(url as string).searchParams.has("duration")).toBe(false);
    });

    it("returns the time slots array", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: [fakeTimeSlot] }));

      const result = await new AvailabilityClient(makeApiClient()).getTimeSlots({
        venueId: "v1",
        date: "2026-06-01",
        partySize: 2,
      });
      expect(result).toEqual([fakeTimeSlot]);
    });
  });

  describe("getTimeSlotsForVenue (public, slug-scoped)", () => {
    it("requests /public/v1/venues/:slug/availability with date and partySize", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: [fakeTimeSlot] }));

      await new AvailabilityClient(makeApiClient()).getTimeSlotsForVenue("joes-bistro", {
        date: "2026-06-01",
        partySize: 2,
      });

      const [url, init] = mockFetch.mock.calls[0]!;
      const parsed = new URL(url as string);
      expect(parsed.pathname).toBe("/public/v1/venues/joes-bistro/availability");
      expect(parsed.searchParams.get("date")).toBe("2026-06-01");
      expect(parsed.searchParams.get("partySize")).toBe("2");
      expect(init?.method).toBe("GET");
    });

    it("never targets the authenticated /api/v1/availability route", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: [] }));

      await new AvailabilityClient(makeApiClient()).getTimeSlotsForVenue("joes-bistro", {
        date: "2026-06-01",
        partySize: 2,
      });

      const [url] = mockFetch.mock.calls[0]!;
      expect(new URL(url as string).pathname.startsWith("/api/v1/availability")).toBe(false);
    });

    it("unwraps the data envelope into the time slots array", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: [fakeTimeSlot] }));

      const result = await new AvailabilityClient(makeApiClient()).getTimeSlotsForVenue(
        "joes-bistro",
        { date: "2026-06-01", partySize: 2 }
      );
      expect(result).toEqual([fakeTimeSlot]);
    });

    it("rejects when the venue slug is unknown (404)", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ title: "Venue Not Found", status: 404, detail: "No venue" }, 404)
      );

      await expect(
        new AvailabilityClient(makeApiClient()).getTimeSlotsForVenue("nope", {
          date: "2026-06-01",
          partySize: 2,
        })
      ).rejects.toThrow();
    });
  });

  describe("getPublicAvailability (public, slug-scoped, full envelope)", () => {
    it("returns the slots plus closure and bookingPaused alongside them", async () => {
      const body = {
        data: [],
        closure: { message: "Closed for a private event" },
        bookingPaused: { message: "Booking is paused", phone: "555-0100" },
      };
      mockFetch.mockResolvedValueOnce(jsonResponse(body));

      const result = await new AvailabilityClient(makeApiClient()).getPublicAvailability(
        "joes-bistro",
        { date: "2026-06-01", partySize: 2 }
      );

      const [url] = mockFetch.mock.calls[0]!;
      const parsed = new URL(url as string);
      expect(parsed.pathname).toBe("/public/v1/venues/joes-bistro/availability");
      expect(parsed.searchParams.has("time")).toBe(false);
      expect(parsed.searchParams.has("windowMinutes")).toBe(false);
      expect(result).toEqual(body);
    });

    it("forwards preferred time and acceptable windowMinutes when provided", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: [] }));

      await new AvailabilityClient(makeApiClient()).getPublicAvailability("joes-bistro", {
        date: "2026-06-01",
        partySize: 4,
        time: "19:00",
        windowMinutes: 30,
      });

      const [url] = mockFetch.mock.calls[0]!;
      const parsed = new URL(url as string);
      expect(parsed.pathname).toBe("/public/v1/venues/joes-bistro/availability");
      expect(parsed.searchParams.get("date")).toBe("2026-06-01");
      expect(parsed.searchParams.get("partySize")).toBe("4");
      expect(parsed.searchParams.get("time")).toBe("19:00");
      expect(parsed.searchParams.get("windowMinutes")).toBe("30");
    });

    it("forwards windowMinutes 0 when exact-time window is explicitly chosen", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: [] }));

      await new AvailabilityClient(makeApiClient()).getPublicAvailability("joes-bistro", {
        date: "2026-06-01",
        partySize: 2,
        time: "19:00",
        windowMinutes: 0,
      });

      const [url] = mockFetch.mock.calls[0]!;
      const parsed = new URL(url as string);
      expect(parsed.searchParams.get("time")).toBe("19:00");
      expect(parsed.searchParams.get("windowMinutes")).toBe("0");
    });
  });

  describe("getOverflowAvailability (public, slug-scoped, #13701)", () => {
    it("requests sister-venue overflow slots and returns the validated siblings list", async () => {
      const body = {
        siblings: [
          {
            name: "Sister Bistro",
            slug: "sister-bistro",
            ianaTimezone: "America/Los_Angeles",
            slots: ["2026-06-01T19:15:00.000Z"],
          },
        ],
      };
      mockFetch.mockResolvedValueOnce(jsonResponse(body));

      const result = await new AvailabilityClient(makeApiClient()).getOverflowAvailability(
        "joes-bistro",
        { date: "2026-06-01", partySize: 4, preferredTime: "19:00" }
      );

      const [url] = mockFetch.mock.calls[0]!;
      const parsed = new URL(url as string);
      expect(parsed.pathname).toBe("/public/v1/venues/joes-bistro/overflow-availability");
      expect(parsed.searchParams.get("date")).toBe("2026-06-01");
      expect(parsed.searchParams.get("partySize")).toBe("4");
      expect(parsed.searchParams.get("preferredTime")).toBe("19:00");
      expect(result).toEqual(body);
    });
  });

  describe("getPublicTableMap (public, slug-scoped)", () => {
    it("requests the slot's table map and unwraps data", async () => {
      const data = { enabled: true, tables: [] };
      mockFetch.mockResolvedValueOnce(jsonResponse({ data }));

      const result = await new AvailabilityClient(makeApiClient()).getPublicTableMap(
        "joes-bistro",
        {
          date: "2026-06-01",
          time: "2026-06-01T19:00:00Z",
          partySize: 4,
        }
      );

      const [url] = mockFetch.mock.calls[0]!;
      const parsed = new URL(url as string);
      expect(parsed.pathname).toBe("/public/v1/venues/joes-bistro/table-map");
      expect(parsed.searchParams.get("partySize")).toBe("4");
      expect(parsed.searchParams.get("time")).toBe("2026-06-01T19:00:00Z");
      expect(result).toEqual(data);
    });
  });

  describe("getPublicFloorPlanPeek (public, slug-scoped)", () => {
    it("requests the layout-only peek and unwraps data", async () => {
      const data = {
        enabled: true,
        tables: [{ shape: "square", x: 1, y: 2, width: 3, height: 4, rotation: 0 }],
      };
      mockFetch.mockResolvedValueOnce(jsonResponse({ data }));

      const result = await new AvailabilityClient(makeApiClient()).getPublicFloorPlanPeek(
        "joes-bistro"
      );

      const [url] = mockFetch.mock.calls[0]!;
      expect(new URL(url as string).pathname).toBe("/public/v1/venues/joes-bistro/floor-plan-peek");
      expect(result).toEqual(data);
    });
  });

  describe("getVenueAvailability (signed-in, venue-scoped, full envelope)", () => {
    it("returns the slots plus closure and bookingPaused from the staff route", async () => {
      const body = {
        data: [],
        closure: { message: "Closed for a private event" },
        bookingPaused: { message: "Booking is paused" },
      };
      mockFetch.mockResolvedValueOnce(jsonResponse(body));

      const result = await new AvailabilityClient(makeApiClient()).getVenueAvailability("v1", {
        date: "2026-06-01",
        partySize: 2,
      });

      const [url] = mockFetch.mock.calls[0]!;
      const parsed = new URL(url as string);
      expect(parsed.pathname).toBe("/api/v1/availability/v1");
      expect(parsed.searchParams.get("date")).toBe("2026-06-01");
      expect(parsed.searchParams.get("partySize")).toBe("2");
      expect(result).toEqual(body);
    });
  });

  describe("getClosedDates (public, slug-scoped)", () => {
    it("requests the dates listing for the range and returns the closed dates", async () => {
      const closed = [{ date: "2026-12-24", closure: { message: "Closed" } }];
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: closed }));

      const result = await new AvailabilityClient(makeApiClient()).getClosedDates("joes-bistro", {
        from: "2026-12-01",
        to: "2026-12-31",
      });

      const [url] = mockFetch.mock.calls[0]!;
      const parsed = new URL(url as string);
      expect(parsed.pathname).toBe("/public/v1/venues/joes-bistro/availability/dates");
      expect(parsed.searchParams.get("from")).toBe("2026-12-01");
      expect(parsed.searchParams.get("to")).toBe("2026-12-31");
      expect(result).toEqual(closed);
    });
  });

  describe("getOpenHours (public, slug-scoped)", () => {
    it("requests the open hours for the range", async () => {
      const days = [{ date: "2026-12-24", windows: [{ from: 1020, to: 1200 }] }];
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: days }));

      const result = await new AvailabilityClient(makeApiClient()).getOpenHours("joes-bistro", {
        from: "2026-12-23",
        to: "2026-12-24",
      });

      const parsed = new URL(mockFetch.mock.calls[0]![0] as string);
      expect(parsed.pathname).toBe("/public/v1/venues/joes-bistro/availability/hours");
      expect(parsed.searchParams.get("from")).toBe("2026-12-23");
      expect(parsed.searchParams.get("to")).toBe("2026-12-24");
      expect(result).toEqual(days);
    });
  });

  describe("getDates", () => {
    it("requests /api/v1/availability/:venueId/dates with params", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: [fakeDateAvailability] }));

      await new AvailabilityClient(makeApiClient()).getDates({
        venueId: "v1",
        startDate: "2026-06-01",
        endDate: "2026-06-30",
        partySize: 4,
      });

      const [url] = mockFetch.mock.calls[0]!;
      const parsed = new URL(url as string);
      expect(parsed.pathname).toBe("/api/v1/availability/v1/dates");
      expect(parsed.searchParams.get("startDate")).toBe("2026-06-01");
      expect(parsed.searchParams.get("endDate")).toBe("2026-06-30");
      expect(parsed.searchParams.get("partySize")).toBe("4");
    });

    it("returns the date availability array", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: [fakeDateAvailability] }));

      const result = await new AvailabilityClient(makeApiClient()).getDates({
        venueId: "v1",
        startDate: "2026-06-01",
        endDate: "2026-06-30",
        partySize: 4,
      });
      expect(result).toEqual([fakeDateAvailability]);
    });
  });
});

describe("HoldsClient", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  describe("setSessionId / getSessionId", () => {
    it("stores and retrieves session ID", () => {
      const holdsClient = new HoldsClient(makeApiClient());
      expect(holdsClient.getSessionId()).toBeNull();

      holdsClient.setSessionId("sess-123");
      expect(holdsClient.getSessionId()).toBe("sess-123");
    });
  });

  describe("create", () => {
    it("sends POST /api/v1/holds with x-session-id header", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeHold }));

      const holdsClient = new HoldsClient(makeApiClient());
      holdsClient.setSessionId("sess-abc");

      await holdsClient.create({
        venueId: "v1",
        tableId: "t1",
        date: "2026-06-01",
        time: "19:00",
        partySize: 2,
      });

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/holds");
      expect(options?.method).toBe("POST");
      expect((options?.headers as Record<string, string>)["x-session-id"]).toBe("sess-abc");
    });

    it("generates a sessionId if none is set", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeHold }));

      const holdsClient = new HoldsClient(makeApiClient());
      const result = await holdsClient.create({
        venueId: "v1",
        tableId: "t1",
        date: "2026-06-01",
        time: "19:00",
        partySize: 2,
      });

      expect(result.sessionId).toBeTruthy();
      expect(holdsClient.getSessionId()).toBe(result.sessionId);
    });

    it("returns hold and sessionId", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeHold }));

      const holdsClient = new HoldsClient(makeApiClient());
      holdsClient.setSessionId("sess-xyz");

      const result = await holdsClient.create({
        venueId: "v1",
        tableId: "t1",
        date: "2026-06-01",
        time: "19:00",
        partySize: 2,
      });

      expect(result.hold).toEqual(fakeHold);
      expect(result.sessionId).toBe("sess-xyz");
    });
  });

  describe("get", () => {
    it("requests GET /api/v1/holds/:id and unwraps data", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeHold }));

      const result = await new HoldsClient(makeApiClient()).get("h1");

      const [url] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/holds/h1");
      expect(result).toEqual(fakeHold);
    });
  });

  describe("release", () => {
    it("sends DELETE /api/v1/holds/:id with x-session-id header", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ success: true }));

      const holdsClient = new HoldsClient(makeApiClient());
      holdsClient.setSessionId("sess-abc");
      await holdsClient.release("h1");

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/holds/h1");
      expect(options?.method).toBe("DELETE");
      expect((options?.headers as Record<string, string>)["x-session-id"]).toBe("sess-abc");
    });

    it("throws when no session ID is set", async () => {
      const holdsClient = new HoldsClient(makeApiClient());

      await expect(holdsClient.release("h1")).rejects.toThrow("Session ID required");
    });
  });

  describe("confirm", () => {
    it("sends POST /api/v1/holds/:id/confirm with x-session-id header", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeReservation }));

      const holdsClient = new HoldsClient(makeApiClient());
      holdsClient.setSessionId("sess-abc");

      await holdsClient.confirm("h1", {
        guestId: "g1",
        notes: "Window seat please",
      });

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/holds/h1/confirm");
      expect(options?.method).toBe("POST");
      expect((options?.headers as Record<string, string>)["x-session-id"]).toBe("sess-abc");
    });

    it("throws when no session ID is set", async () => {
      const holdsClient = new HoldsClient(makeApiClient());

      await expect(holdsClient.confirm("h1", { guestId: "g1" })).rejects.toThrow(
        "Session ID required"
      );
    });

    it("returns the confirmed reservation", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeReservation }));

      const holdsClient = new HoldsClient(makeApiClient());
      holdsClient.setSessionId("sess-abc");

      const result = await holdsClient.confirm("h1", { guestId: "g1" });
      expect(result.reservation).toEqual(fakeReservation);
    });

    it("returns the manage token alongside the reservation", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ data: fakeReservation, manageToken: "tok_abc123" })
      );

      const holdsClient = new HoldsClient(makeApiClient());
      holdsClient.setSessionId("sess-abc");

      const result = await holdsClient.confirm("h1", { guestId: "g1" });
      expect(result.manageToken).toBe("tok_abc123");
    });
  });

  describe("error handling", () => {
    it("propagates 404 errors on get", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ error: "Not Found", message: "Hold not found", statusCode: 404 }, 404)
      );

      await expect(new HoldsClient(makeApiClient()).get("bad")).rejects.toThrow();
    });
  });
});
// #4487: the slug-scoped public surface. The `/api/v1/holds` methods above are
// the authenticated staff path; anonymous callers (the embeddable booking
// widget) must use these, which resolve the venue server-side from the slug.
describe("HoldsClient — public, slug-scoped (#4487)", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  describe("createForVenue", () => {
    it("sends POST /public/v1/venues/:slug/holds", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: { ...fakeHold, sessionId: "sess-1" } }));

      await new HoldsClient(makeApiClient()).createForVenue("the-oak-table", {
        date: "2026-06-01",
        startTime: "19:00",
        partySize: 2,
      });

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/public/v1/venues/the-oak-table/holds");
      expect(options?.method).toBe("POST");
      expect(JSON.parse(String(options?.body))).toEqual({
        date: "2026-06-01",
        startTime: "19:00",
        partySize: 2,
      });
    });

    it("sends sectionId in the body when specified (#10485)", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({
          data: { ...fakeHold, sessionId: "sess-1", preferredSectionId: "sec-patio" },
        })
      );

      const { hold } = await new HoldsClient(makeApiClient()).createForVenue("the-oak-table", {
        date: "2026-06-01",
        startTime: "19:00",
        partySize: 2,
        sectionId: "sec-patio",
      });

      const [, options] = mockFetch.mock.calls[0]!;
      expect(JSON.parse(String(options?.body))).toEqual({
        date: "2026-06-01",
        startTime: "19:00",
        partySize: 2,
        sectionId: "sec-patio",
      });
      expect(hold.preferredSectionId).toBe("sec-patio");
    });

    // The public create route mints the session id server-side and returns it
    // on the hold, unlike the staff route which accepts a client-generated one.
    it("adopts the server-minted sessionId so release/confirm can prove ownership", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ data: { ...fakeHold, sessionId: "sess-from-server" } })
      );

      const holdsClient = new HoldsClient(makeApiClient());
      const result = await holdsClient.createForVenue("the-oak-table", {
        date: "2026-06-01",
        startTime: "19:00",
        partySize: 2,
      });

      expect(result.sessionId).toBe("sess-from-server");
      expect(holdsClient.getSessionId()).toBe("sess-from-server");
    });
  });

  describe("getForVenue", () => {
    it("sends GET /public/v1/venues/:slug/holds/:holdId with x-session-id", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeHold }));

      const holdsClient = new HoldsClient(makeApiClient());
      holdsClient.setSessionId("sess-abc");

      const hold = await holdsClient.getForVenue("the-oak-table", "h1");

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/public/v1/venues/the-oak-table/holds/h1");
      expect((options?.headers as Record<string, string>)["x-session-id"]).toBe("sess-abc");
      expect(hold).toEqual(fakeHold);
    });

    it("sends the checkout guest token only while one is set (#13902)", async () => {
      mockFetch.mockImplementation(async () => jsonResponse({ data: fakeHold }));
      const holdsClient = new HoldsClient(makeApiClient());
      holdsClient.setSessionId("sess-abc");
      const sent = (call: number) =>
        (mockFetch.mock.calls[call]![1]?.headers as Record<string, string>)["x-guest-token"];

      holdsClient.setGuestToken("gc1.p.s");
      await holdsClient.getForVenue("the-oak-table", "h1");
      holdsClient.setGuestToken(null);
      await holdsClient.getForVenue("the-oak-table", "h1");

      expect(sent(0)).toBe("gc1.p.s");
      expect(sent(1)).toBeUndefined();
    });

    it("throws when no session ID is set", async () => {
      await expect(
        new HoldsClient(makeApiClient()).getForVenue("the-oak-table", "h1")
      ).rejects.toThrow("Session ID required");
    });
  });

  describe("releaseForVenue", () => {
    it("sends DELETE /public/v1/venues/:slug/holds/:holdId with x-session-id", async () => {
      mockFetch.mockResolvedValueOnce(new Response(null, { status: 204 }));

      const holdsClient = new HoldsClient(makeApiClient());
      holdsClient.setSessionId("sess-abc");

      await holdsClient.releaseForVenue("the-oak-table", "h1");

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/public/v1/venues/the-oak-table/holds/h1");
      expect(options?.method).toBe("DELETE");
      expect((options?.headers as Record<string, string>)["x-session-id"]).toBe("sess-abc");
    });

    it("throws when no session ID is set", async () => {
      await expect(
        new HoldsClient(makeApiClient()).releaseForVenue("the-oak-table", "h1")
      ).rejects.toThrow("Session ID required");
    });
  });

  describe("confirmForVenue", () => {
    it("sends POST /public/v1/venues/:slug/holds/:holdId/confirm with x-session-id", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ data: fakeReservation, manageToken: "tok_abc123" })
      );

      const holdsClient = new HoldsClient(makeApiClient());
      holdsClient.setSessionId("sess-abc");

      const result = await holdsClient.confirmForVenue("the-oak-table", "h1", {
        guestName: "Ada Lovelace",
        guestEmail: "ada@example.com",
      });

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/public/v1/venues/the-oak-table/holds/h1/confirm");
      expect(options?.method).toBe("POST");
      expect((options?.headers as Record<string, string>)["x-session-id"]).toBe("sess-abc");
      expect(result.reservation).toEqual(fakeReservation);
      expect(result.manageToken).toBe("tok_abc123");
      expect(result.depositRequired).toBe(false);
    });

    it("surfaces the server's depositRequired verdict for the booking", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ data: fakeReservation, depositRequired: true })
      );

      const holdsClient = new HoldsClient(makeApiClient());
      holdsClient.setSessionId("sess-abc");

      const result = await holdsClient.confirmForVenue("the-oak-table", "h1", {
        guestName: "Ada Lovelace",
      });

      expect(result.depositRequired).toBe(true);
    });

    it("throws when no session ID is set", async () => {
      await expect(
        new HoldsClient(makeApiClient()).confirmForVenue("the-oak-table", "h1", {
          guestName: "Ada Lovelace",
        })
      ).rejects.toThrow("Session ID required");
    });
  });
});

describe("AvailabilityClient public sections (#10485)", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it("getPublicSections requests GET /public/v1/venues/:slug/sections", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        data: [{ id: "sec-patio", name: "Patio", color: "#2d8659", sortOrder: 0 }],
      })
    );

    const sections = await new AvailabilityClient(makeApiClient()).getPublicSections("the-oak");

    const [url] = mockFetch.mock.calls[0]!;
    expect(new URL(url as string).pathname).toBe("/public/v1/venues/the-oak/sections");
    expect(sections).toEqual([{ id: "sec-patio", name: "Patio", color: "#2d8659", sortOrder: 0 }]);
  });

  it("getPublicAvailability forwards sectionId query parameter when set", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: [] }));

    await new AvailabilityClient(makeApiClient()).getPublicAvailability("the-oak", {
      date: "2026-06-01",
      partySize: 2,
      sectionId: "sec-patio",
    });

    const [url] = mockFetch.mock.calls[0]!;
    const parsed = new URL(url as string);
    expect(parsed.pathname).toBe("/public/v1/venues/the-oak/availability");
    expect(parsed.searchParams.get("sectionId")).toBe("sec-patio");
  });
});
