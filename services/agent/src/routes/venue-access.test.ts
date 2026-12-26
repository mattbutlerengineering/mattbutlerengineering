import { describe, expect, it, vi, beforeEach } from "vitest";

const venuesGet = vi.fn();

vi.mock("@mbe/api-client", () => ({
  createApiClient: () => ({ venues: { get: venuesGet } }),
}));

const { readsVenue } = await import("./venue-access.js");

describe("readsVenue", () => {
  beforeEach(() => {
    venuesGet.mockReset();
  });

  it("fails closed with no token, without reading the venue", async () => {
    expect(await readsVenue(null, "venue-1")).toBe(false);
    expect(venuesGet).not.toHaveBeenCalled();
  });

  it("is true when the caller's token can read the venue", async () => {
    venuesGet.mockResolvedValueOnce({ id: "venue-1" });
    expect(await readsVenue("a-token", "venue-1")).toBe(true);
    expect(venuesGet).toHaveBeenCalledWith("venue-1");
  });

  it("fails closed when the venue read rejects (e.g. 403/404 from a revoked member)", async () => {
    venuesGet.mockRejectedValueOnce(new Error("403"));
    expect(await readsVenue("a-token", "venue-1")).toBe(false);
  });
});
