import { afterEach, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import type * as TimeWaitlistModule from "./services/time-waitlist.js";

/** The app hands an exact-time offer to the notifier in the guest's own language (#14763). */
vi.mock("./services/database.js", async () => {
  const { createMockDatabaseModule } = await import("@mbe/database/testing");
  return createMockDatabaseModule();
});

vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));

vi.mock("./services/time-waitlist.js", async (importOriginal) => {
  const actual = await importOriginal<typeof TimeWaitlistModule>();
  return {
    ...actual,
    createDefaultTimeWaitlistService: vi.fn(actual.createDefaultTimeWaitlistService),
  };
});

const { createDefaultTimeWaitlistService } = await import("./services/time-waitlist.js");
const { buildApp } = await import("./app.js");

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
});

it("sends the offer with the language stored on the entry", async () => {
  const notifyTimeWaitlistOffer = vi.fn().mockResolvedValue(true);
  app = await buildApp({ logger: false, waitlistNotifier: { notifyTimeWaitlistOffer } as never });
  const { notifyOffer } = vi.mocked(createDefaultTimeWaitlistService).mock.calls[0]![0]!;

  await notifyOffer!({ id: "tw-1", venueId: "venue-1", locale: "fr-CA" } as never);

  expect(notifyTimeWaitlistOffer).toHaveBeenCalledWith(
    expect.objectContaining({ id: "tw-1", locale: "fr-CA" })
  );
});
