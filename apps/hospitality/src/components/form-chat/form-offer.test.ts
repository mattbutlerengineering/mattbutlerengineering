import { afterEach, describe, expect, it, vi } from "vitest";
import { FORM_OFFER_TTL_MS, openFormOffer, takeFormOffer } from "./form-offer.js";

afterEach(() => {
  // Drain whatever a test left behind so the next one starts clean.
  takeFormOffer("newReservation");
  takeFormOffer("walkIn");
});

describe("openFormOffer", () => {
  it("navigates to the form's route and hands the patch to that form once", () => {
    const navigate = vi.fn();
    const opened = openFormOffer({ id: "newReservation", data: { guestName: "Lee" } }, navigate);
    expect(opened).toBe(true);
    expect(navigate).toHaveBeenCalledWith("/reservations?new=true");
    expect(takeFormOffer("newReservation")).toEqual({ guestName: "Lee" });
    expect(takeFormOffer("newReservation")).toBeNull();
  });

  it("opens the walk-in form on the timeline", () => {
    const navigate = vi.fn();
    openFormOffer({ id: "walkIn", data: { partySize: "2" } }, navigate);
    expect(navigate).toHaveBeenCalledWith("/timeline?walkin=true");
  });

  it("does nothing for a form that is not registered or not a form at all", () => {
    const navigate = vi.fn();
    expect(openFormOffer({ id: "guest", data: { name: "Lee" } }, navigate)).toBe(false);
    expect(openFormOffer({ id: "nope", data: {} }, navigate)).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe("takeFormOffer", () => {
  it("drops a patch meant for a different form", () => {
    openFormOffer({ id: "newReservation", data: { guestName: "Lee" } }, vi.fn());
    expect(takeFormOffer("walkIn")).toBeNull();
  });

  it("drops a patch nobody opened a form for in time", () => {
    const now = 1_000_000;
    openFormOffer({ id: "walkIn", data: { partySize: "2" } }, vi.fn(), now);
    expect(takeFormOffer("walkIn", now + FORM_OFFER_TTL_MS + 1)).toBeNull();
  });
});
