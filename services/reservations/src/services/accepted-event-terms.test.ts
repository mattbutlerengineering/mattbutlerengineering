import { describe, expect, it, vi } from "vitest";
import type { Reservation } from "@mbe/types";

const { findReservation, findProposal } = vi.hoisted(() => ({
  findReservation: vi.fn(),
  findProposal: vi.fn(),
}));
vi.mock("./database.js", () => ({
  prisma: {
    reservation: { findUnique: findReservation },
    eventProposal: { findFirst: findProposal },
  },
}));

import {
  acceptedTermsForReservation,
  acceptedTermsOf,
  readAcceptedTerms,
  withAcceptedTerms,
} from "./accepted-event-terms.js";
import type { VenuePolicy } from "./venue.js";

const reservation = { id: "res_1", venueId: "venue_1" } as Reservation;
const terms = { freeCancellationHours: 24, lateCancellationFeePercent: 50, noShowFeePercent: 100 };

describe("accepted event terms (#15534)", () => {
  it("reads the terms stored on the event's accepted proposal", async () => {
    findReservation.mockResolvedValueOnce({ eventId: "evt_1" });
    findProposal.mockResolvedValueOnce({ acceptedTerms: terms });
    await expect(acceptedTermsForReservation(reservation)).resolves.toEqual(terms);
    expect(findProposal).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { venueId: "venue_1", eventId: "evt_1", status: "ACCEPTED" },
      })
    );
  });

  it("returns null for an ordinary booking and for an event accepted before terms were kept", async () => {
    findReservation.mockResolvedValueOnce({ eventId: null });
    await expect(acceptedTermsForReservation(reservation)).resolves.toBeNull();
    findReservation.mockResolvedValueOnce({ eventId: "evt_1" });
    findProposal.mockResolvedValueOnce({ acceptedTerms: null });
    await expect(acceptedTermsForReservation(reservation)).resolves.toBeNull();
  });

  it("overlays accepted terms on the venue policy and leaves it alone without them", () => {
    const policy = { id: "venue_1", freeCancellationHours: 1 } as VenuePolicy;
    expect(withAcceptedTerms(policy, terms)?.freeCancellationHours).toBe(24);
    expect(withAcceptedTerms(policy, null)).toBe(policy);
  });

  it("keeps only numbers from stored JSON", () => {
    expect(readAcceptedTerms({ freeCancellationHours: "24", extra: 1 })).toEqual({
      freeCancellationHours: null,
      lateCancellationFeePercent: null,
      noShowFeePercent: null,
    });
    expect(acceptedTermsOf(null).freeCancellationHours).toBeNull();
  });
});
