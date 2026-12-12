import { describe, it, expect, vi, beforeEach } from "vitest";
import { ApiClient, ApiClientError, ApiValidationError } from "./client.js";
import { VenuesClient, VenueGroupsClient } from "./venues.js";

const mockFetch = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", mockFetch);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText: status === 200 ? "OK" : "Error",
    headers: { "Content-Type": "application/json" },
  });
}

function makeVenuesClient() {
  const apiClient = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });
  return new VenuesClient(apiClient);
}

function makeGroupsClient() {
  const apiClient = new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 });
  return new VenueGroupsClient(apiClient);
}

const fakePagination = {
  page: 1,
  limit: 10,
  total: 1,
  totalPages: 1,
  hasNext: false,
  hasPrev: false,
};

const fakeVenue = {
  id: "v1",
  name: "The Grand",
  slug: "the-grand",
  venueGroupId: "vg1",
  ianaTimezone: "America/New_York",
  currencyCode: "USD",
  operatingHours: null,
  settings: null,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

const fakeVenueGroup = {
  id: "vg1",
  name: "Grand Group",
  slug: "grand-group",
  settings: null,
  createdAt: "2026-01-01T00:00:00Z",
};

describe("VenuesClient", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  describe("list", () => {
    it("requests /api/v1/venues with no query when called with defaults", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ data: [fakeVenue], pagination: fakePagination })
      );

      await makeVenuesClient().list();

      const [url] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/venues");
    });

    it("appends filter params when provided", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ data: [], pagination: { ...fakePagination, total: 0, totalPages: 0 } })
      );

      await makeVenuesClient().list({ page: 2, limit: 5, venueGroupId: "vg1" });

      const [url] = mockFetch.mock.calls[0]!;
      const parsed = new URL(url as string);
      expect(parsed.searchParams.get("page")).toBe("2");
      expect(parsed.searchParams.get("limit")).toBe("5");
      expect(parsed.searchParams.get("venueGroupId")).toBe("vg1");
    });

    it("returns the paginated response", async () => {
      const body = { data: [fakeVenue], pagination: fakePagination };
      mockFetch.mockResolvedValueOnce(jsonResponse(body));

      const result = await makeVenuesClient().list();
      expect(result).toEqual(body);
    });
  });

  describe("get", () => {
    it("requests GET /api/v1/venues/:id", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeVenue }));

      await makeVenuesClient().get("v1");

      const [url] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/venues/v1");
    });

    it("unwraps data", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeVenue }));

      const result = await makeVenuesClient().get("v1");
      expect(result).toEqual(fakeVenue);
    });
  });

  describe("getBySlug", () => {
    it("requests GET /api/v1/venues/by-slug/:slug", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeVenue }));

      await makeVenuesClient().getBySlug("the-grand");

      const [url] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/venues/by-slug/the-grand");
    });
  });

  describe("create", () => {
    it("sends POST /api/v1/venues with body", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeVenue }));

      await makeVenuesClient().create({
        name: "The Grand",
        venueGroupId: "vg1",
        slug: "the-grand",
        ianaTimezone: "America/New_York",
      });

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/venues");
      expect(options?.method).toBe("POST");
    });

    it("returns the created venue", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeVenue }));

      const result = await makeVenuesClient().create({
        name: "The Grand",
        venueGroupId: "vg1",
        slug: "the-grand",
        ianaTimezone: "America/New_York",
      });
      expect(result).toEqual(fakeVenue);
    });
  });

  describe("update", () => {
    it("sends PATCH /api/v1/venues/:id", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeVenue }));

      await makeVenuesClient().update("v1", { name: "The Grand Updated" });

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/venues/v1");
      expect(options?.method).toBe("PATCH");
    });
  });

  describe("delete", () => {
    it("sends DELETE /api/v1/venues/:id", async () => {
      mockFetch.mockResolvedValueOnce(new Response(null, { status: 204 }));

      await makeVenuesClient().delete("v1");

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/venues/v1");
      expect(options?.method).toBe("DELETE");
    });
  });

  describe("error handling", () => {
    it("propagates 4xx errors", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ error: "Not Found", message: "Venue not found", statusCode: 404 }, 404)
      );

      await expect(makeVenuesClient().get("bad")).rejects.toThrow();
    });
  });

  describe("schema validation", () => {
    it("throws ApiValidationError when get() receives a malformed venue", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: { id: "v1" } }));

      await expect(makeVenuesClient().get("v1")).rejects.toBeInstanceOf(ApiValidationError);
    });

    it("throws ApiValidationError when create() receives a malformed venue", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: { id: "v1" } }));

      await expect(
        makeVenuesClient().create({
          name: "The Grand",
          venueGroupId: "vg1",
          slug: "the-grand",
          ianaTimezone: "America/New_York",
        })
      ).rejects.toBeInstanceOf(ApiValidationError);
    });
  });
});

describe("VenuesClient.getPublicConfig", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  const fakePublicConfig = {
    name: "The Oak Table",
    slug: "the-oak-table",
    ianaTimezone: "America/New_York",
    currencyCode: "USD",
    operatingHours: null,
    settings: {
      defaultReservationDuration: 90,
      maxPartySize: 8,
      maxAdvanceBooking: 60,
      slotIntervalMinutes: 15,
    },
    deposit: {
      enabled: true,
      depositType: "flat",
      amountCents: 5000,
      freeCancellationHours: 24,
      lateCancellationFeePercent: 50,
      noShowFeePercent: 100,
    },
  };

  it("requests GET /public/v1/venues/:slug", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakePublicConfig }));

    await makeVenuesClient().getPublicConfig("the-oak-table");

    const [url] = mockFetch.mock.calls[0]!;
    expect(url).toBe("https://api.test.com/public/v1/venues/the-oak-table");
  });

  it("unwraps and returns the validated public venue config", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakePublicConfig }));

    const result = await makeVenuesClient().getPublicConfig("the-oak-table");
    expect(result).toEqual(fakePublicConfig);
  });

  it("throws ApiValidationError when the response is malformed", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: { name: "The Oak Table" } }));

    await expect(makeVenuesClient().getPublicConfig("the-oak-table")).rejects.toBeInstanceOf(
      ApiValidationError
    );
  });

  it("propagates 404 errors", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ error: "Not Found", message: "Venue not found", statusCode: 404 }, 404)
    );

    await expect(makeVenuesClient().getPublicConfig("missing")).rejects.toThrow();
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

    const error = await makeVenuesClient()
      .getPublicConfig("missing")
      .catch((err: unknown) => err as ApiClientError);

    expect(error).toBeInstanceOf(ApiClientError);
    expect((error as ApiClientError).problemDetails.detail).toBe(
      "No venue found with slug 'missing'."
    );
  });
});

describe("VenueGroupsClient", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  describe("list", () => {
    it("requests /api/v1/venues/groups with default pagination", async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ data: [fakeVenueGroup], pagination: fakePagination })
      );

      await makeGroupsClient().list();

      const [url] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/venues/groups?page=1&limit=10");
    });
  });

  describe("get", () => {
    it("requests GET /api/v1/venues/groups/:id and unwraps data", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeVenueGroup }));

      const result = await makeGroupsClient().get("vg1");

      const [url] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/venues/groups/vg1");
      expect(result).toEqual(fakeVenueGroup);
    });
  });

  describe("create", () => {
    it("sends POST /api/v1/venues/groups with body", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeVenueGroup }));

      await makeGroupsClient().create({ name: "Grand Group", slug: "grand-group" });

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/venues/groups");
      expect(options?.method).toBe("POST");
    });
  });

  describe("update", () => {
    it("sends PATCH /api/v1/venues/groups/:id", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeVenueGroup }));

      await makeGroupsClient().update("vg1", { name: "Updated Group" });

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/venues/groups/vg1");
      expect(options?.method).toBe("PATCH");
    });
  });

  describe("path encoding", () => {
    it("encodes the id, since `client.call` interpolates it into the endpoint path", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: fakeVenueGroup }));

      await makeGroupsClient().get("vg/1 x");

      const [url] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/venues/groups/vg%2F1%20x");
    });
  });

  describe("delete", () => {
    it("sends DELETE /api/v1/venues/groups/:id", async () => {
      mockFetch.mockResolvedValueOnce(new Response(null, { status: 204 }));

      await makeGroupsClient().delete("vg1");

      const [url, options] = mockFetch.mock.calls[0]!;
      expect(url).toBe("https://api.test.com/api/v1/venues/groups/vg1");
      expect(options?.method).toBe("DELETE");
    });
  });
});

describe("VenuesClient.extractTheme", () => {
  beforeEach(() => mockFetch.mockReset());

  it("POSTs the site URL and returns the candidates", async () => {
    const candidates = {
      colors: [{ hex: "#0a7f5a", source: "theme-color" }],
      fonts: ["Lato"],
      logos: [],
    };
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: candidates }));

    const out = await makeVenuesClient().extractTheme("v1", "https://example.com");

    expect(out).toEqual(candidates);
    const [url, init] = mockFetch.mock.calls[0]!;
    expect(String(url)).toBe("https://api.test.com/api/v1/venues/v1/theme/extract");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ url: "https://example.com" });
  });
});
