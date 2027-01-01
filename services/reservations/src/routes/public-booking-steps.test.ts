import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import type { DomainServices } from "../services/domain-services.js";

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});
vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn(async (_kind: string, slug: string) =>
    slug === "unknown-venue" ? null : "venue-1"
  ),
}));

const countStep = vi.fn();
const bookingStepsService = { countStep } as unknown as DomainServices["bookingStepsService"];

describe("POST /public/v1/venues/:slug/booking-steps (ADR-103)", () => {
  let app: FastifyInstance;
  const post = (slug: string, payload: object) =>
    app.inject({ method: "POST", url: `/public/v1/venues/${slug}/booking-steps`, payload });

  beforeAll(async () => {
    app = await buildApp({ services: { bookingStepsService } });
  });
  beforeEach(() => vi.clearAllMocks());
  afterAll(() => app.close());

  it("counts a step for the venue the slug names, without signing in", async () => {
    const response = await post("the-oak-table", { step: "guest-details" });
    expect(response.statusCode).toBe(204);
    expect(countStep).toHaveBeenCalledWith("venue-1", "guest-details");
  });

  it.each([
    ["an unknown step", { step: "anything" }],
    ["no step", {}],
  ])("refuses %s", async (_what, payload) => {
    expect((await post("the-oak-table", payload)).statusCode).toBe(400);
    expect(countStep).not.toHaveBeenCalled();
  });

  it("answers 404 for an unknown venue", async () => {
    expect((await post("unknown-venue", { step: "payment" })).statusCode).toBe(404);
    expect(countStep).not.toHaveBeenCalled();
  });
});
