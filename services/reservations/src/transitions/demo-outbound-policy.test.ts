import { describe, expect, it } from "vitest";
import { demoAwareOutboundPolicy } from "./venue-policy.js";
import { isDemoVenueId } from "../services/demo-venue.js";

describe("demo outbound policy", () => {
  it("suppresses messages for demo venues and leaves real venues live", async () => {
    const policy = demoAwareOutboundPolicy(async (venueId) => isDemoVenueId(venueId));
    await expect(policy("demo-venue-bistro")).resolves.toEqual({ outbound: "suppressed" });
    await expect(policy("demo-session-abc")).resolves.toEqual({ outbound: "suppressed" });
    await expect(policy("venue-real")).resolves.toEqual({ outbound: "live" });
  });
});
