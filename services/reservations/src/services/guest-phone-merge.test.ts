import { describe, expect, it } from "vitest";
import { planPhoneMerge, type MergeableGuest } from "./guest-phone-merge.js";

const guest = (over: Partial<MergeableGuest> & { id: string }): MergeableGuest => ({
  email: null,
  phone: "+15551234567",
  name: "Ana Ruiz",
  notes: null,
  visitCount: 0,
  noShowCount: 0,
  lastNoShowAt: null,
  lifetimeSpendCents: null,
  lastVisit: null,
  tags: null,
  dietaryRestrictions: null,
  staffNotes: null,
  communicationPreference: "both",
  stripeCustomerId: null,
  unsubscribed: false,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  hasMembership: false,
  hasLiveAgentToken: false,
  ...over,
});

const merged = (guests: MergeableGuest[]) => {
  const plan = planPhoneMerge(guests, null);
  if (plan.kind !== "merge") throw new Error(`expected a merge, got ${plan.kind}`);
  return plan;
};

describe("planPhoneMerge", () => {
  it("only rewrites the phone when one profile holds the number", () => {
    const plan = merged([guest({ id: "a", phone: "+1 (555) 123-4567" })]);
    expect(plan.survivorId).toBe("a");
    expect(plan.absorbedIds).toEqual([]);
    expect(plan.data.phone).toBe("+15551234567");
  });

  it("keeps the profile with an email, whose emailed links carry its id", () => {
    const { survivorId } = merged([
      guest({ id: "regular", visitCount: 9 }),
      guest({ id: "mailed", email: "ana@example.com" }),
    ]);
    expect(survivorId).toBe("mailed");
  });

  it("otherwise keeps the profile with the most visits, then the oldest", () => {
    const old = guest({ id: "old", createdAt: new Date("2025-01-01T00:00:00Z") });
    const regular = guest({ id: "regular", visitCount: 4 });
    expect(merged([old, regular]).survivorId).toBe("regular");
    expect(merged([guest({ id: "new" }), old]).survivorId).toBe("old");
  });

  it("adds up history and keeps the latest dates", () => {
    const { data } = merged([
      guest({ id: "a", visitCount: 3, noShowCount: 1, lifetimeSpendCents: 1010 }),
      guest({
        id: "b",
        visitCount: 2,
        noShowCount: 1,
        lifetimeSpendCents: 2020,
        lastVisit: new Date("2026-05-01T00:00:00Z"),
        lastNoShowAt: new Date("2026-04-01T00:00:00Z"),
      }),
    ]);
    expect(data).toMatchObject({
      visitCount: 5,
      noShowCount: 2,
      lifetimeSpendCents: 3030,
      lastVisit: new Date("2026-05-01T00:00:00Z"),
      lastNoShowAt: new Date("2026-04-01T00:00:00Z"),
    });
  });

  it("never drops an allergy, tag or note", () => {
    const early = { text: "early", createdBy: "x", createdAt: "2026-01-01T00:00:00Z" };
    const late = { text: "late", createdBy: "x", createdAt: "2026-02-01T00:00:00Z" };
    const { data } = merged([
      guest({
        id: "a",
        visitCount: 1,
        dietaryRestrictions: ["Peanuts"],
        tags: ["vip"],
        notes: "Window seat",
        staffNotes: [late],
      }),
      guest({
        id: "b",
        dietaryRestrictions: ["peanuts", "Shellfish"],
        tags: ["vip", "wine"],
        notes: "Uses a wheelchair",
        staffNotes: [early],
      }),
    ]);
    expect(data.dietaryRestrictions).toEqual(["Peanuts", "Shellfish"]);
    expect(data.tags).toEqual(["vip", "wine"]);
    expect(data.notes).toBe("Window seat\nUses a wheelchair");
    expect(data.staffNotes).toEqual([early, late]);
  });

  it("fills a missing Stripe customer from the absorbed profile", () => {
    const { data } = merged([
      guest({ id: "a", visitCount: 1 }),
      guest({ id: "b", stripeCustomerId: "cus_1" }),
    ]);
    expect(data.stripeCustomerId).toBe("cus_1");
  });

  it("honours an opt-out on any of the profiles", () => {
    const { data } = merged([
      guest({ id: "a", visitCount: 1 }),
      guest({ id: "b", unsubscribed: true, communicationPreference: "email_only" }),
    ]);
    expect(data.unsubscribed).toBe(true);
    expect(data.communicationPreference).toBe("email_only");
  });

  it("falls back to transactional messages when two profiles allow different channels", () => {
    const { data } = merged([
      guest({ id: "a", communicationPreference: "sms_only" }),
      guest({ id: "b", communicationPreference: "email_only" }),
    ]);
    expect(data.communicationPreference).toBe("transactional_only");
  });

  it.each([
    ["email", { email: "ana@example.com" }, { email: "ben@example.com" }],
    ["email", { email: "Ana@example.com" }, { email: "ana@example.com" }],
    ["name", { name: "Ana Ruiz" }, { name: "Ben Ruiz" }],
    ["stripe_customer", { stripeCustomerId: "cus_1" }, { stripeCustomerId: "cus_2" }],
    ["membership", { hasMembership: true }, { hasMembership: true }],
    ["agent_token", { hasLiveAgentToken: true }, {}],
  ] as const)("leaves the profiles alone for a person when they clash on %s", (reason, a, b) => {
    const plan = planPhoneMerge([guest({ id: "a", ...a }), guest({ id: "b", ...b })], null);
    expect(plan).toEqual({ kind: "review", reasons: [reason], guestIds: ["a", "b"] });
  });

  it.each([
    ["Ana", "Ana Ruiz"],
    ["ANA  RUIZ", "Ana Ruiz"],
    ["José Ruiz", "Jose Ruiz"],
  ])("takes %s and %s for one person", (a, b) => {
    const plan = planPhoneMerge([guest({ id: "a", name: a }), guest({ id: "b", name: b })], null);
    expect(plan.kind).toBe("merge");
  });

  it("takes names that differ by a vowel sign for two people: it is a letter, not an accent", () => {
    const plan = planPhoneMerge(
      [guest({ id: "a", name: "রনি" }), guest({ id: "b", name: "রানা" })],
      null
    );
    expect(plan).toMatchObject({ kind: "review", reasons: ["name"] });
  });

  it.each(["000-000-0000", "call 1", "123456"])(
    "does not merge on %s, which is no real number",
    (phone) => {
      expect(planPhoneMerge([guest({ id: "a", phone }), guest({ id: "b", phone })], null)).toEqual({
        kind: "review",
        reasons: ["number"],
        guestIds: ["a", "b"],
      });
    }
  );

  it("does not hold back a lone profile that has a live agent token", () => {
    expect(planPhoneMerge([guest({ id: "a", hasLiveAgentToken: true })], null).kind).toBe("merge");
  });

  it("stores the kept profile's number with the venue's country code (#14400)", () => {
    const plan = planPhoneMerge(
      [
        guest({ id: "a", phone: "5551234567", visitCount: 9 }),
        guest({ id: "b", phone: "+15551234567", visitCount: 1 }),
      ],
      "US"
    );
    expect(plan).toMatchObject({ kind: "merge", survivorId: "a", data: { phone: "+15551234567" } });
  });
});
