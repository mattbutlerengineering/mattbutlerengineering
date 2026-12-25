import { describe, it, expect, vi } from "vitest";
import { bookingChannelEndpoints, BOOKING_CHANNELS } from "@mbe/types";
import { ApiClient } from "./client.js";
import { ReservationsClient } from "./reservations.js";

const mockFetch = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", mockFetch);

describe("ReservationsClient.getBookingChannels", () => {
  it("asks for the venue's own service date and unwraps the envelope", async () => {
    const data = {
      date: "2026-12-25",
      venueId: "v1",
      reservations: { pending: 0, confirmed: 0, cancelled: 0, completed: 0, noShow: 0 },
      deposits: { held: 0, applied: 0, refunded: 0, forfeited: 0 },
      events: { byKind: {}, rejectedTransitions: 0 },
      bySource: Object.fromEntries(BOOKING_CHANNELS.map((channel) => [channel, 0])),
    };
    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ data }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
    const client = new ReservationsClient(
      new ApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 })
    );

    const result = await client.getBookingChannels({ venueId: "v1" });

    expect(result).toEqual(data);
    const sent = new URL(mockFetch.mock.calls[0]![0] as string);
    expect(sent.pathname).toBe(bookingChannelEndpoints.daily.path);
    expect(Object.fromEntries(sent.searchParams)).toEqual({ venueId: "v1" });
  });
});
