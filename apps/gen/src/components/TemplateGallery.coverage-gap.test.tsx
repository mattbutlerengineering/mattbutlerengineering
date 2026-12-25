import { describe, it, expect, vi } from "vitest";
import { TEMPLATES } from "./TemplateGallery.js";

vi.mock("@mattbutlerengineering/rialto", () => ({ Badge: () => null, Shortcut: () => null }));

// #12579: the gallery asks for ErrorBoundary, GlobalNav and SplitScreenExit by name,
// each in exactly one template prompt (one phrase, one component).
const NAMED = ["ErrorBoundary", "GlobalNav", "SplitScreenExit"] as const;

describe("TEMPLATES name the three formerly unreached components", () => {
  it.each(NAMED)("%s is named in exactly one template prompt", (component) => {
    const hits = TEMPLATES.filter((t) => t.prompt.includes(component));
    expect(hits.map((t) => t.id)).toHaveLength(1);
  });
});

// #12580: the hospitality-shaped components, again one phrase for one component.
const NAMED_HOSPITALITY = ["GuestCards", "ReservationList", "Navbar"] as const;

describe("TEMPLATES name GuestCards, ReservationList and Navbar", () => {
  it.each(NAMED_HOSPITALITY)("%s is named in exactly one template prompt", (component) => {
    const hits = TEMPLATES.filter((t) => t.prompt.includes(component));
    expect(hits.map((t) => t.id)).toHaveLength(1);
  });

  it("keeps the template count at 47", () => {
    expect(TEMPLATES).toHaveLength(47);
  });
});

// #13794: LoyaltyCard and PaymentCard, again one phrase for one component.
const NAMED_CARDS = ["LoyaltyCard", "PaymentCard"] as const;

describe("TEMPLATES name LoyaltyCard and PaymentCard", () => {
  it.each(NAMED_CARDS)("%s is named in exactly one template prompt", (component) => {
    const hits = TEMPLATES.filter((t) => t.prompt.includes(component));
    expect(hits.map((t) => t.id)).toHaveLength(1);
  });
});
