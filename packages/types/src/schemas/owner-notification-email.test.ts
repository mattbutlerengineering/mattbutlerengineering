import { describe, expect, it } from "vitest";
import { OwnerNotificationEmailSchema } from "./venue.js";
import { UpdateVenueBodySchema } from "./reservation-requests.js";

describe("ownerNotificationEmail", () => {
  it("accepts an address", () => {
    expect(OwnerNotificationEmailSchema.parse("events@example.com")).toBe("events@example.com");
  });

  it.each(["", "nope", "a@b", "a@example.com, b@example.com", `${"a".repeat(250)}@example.com`])(
    "rejects %j",
    (bad) => {
      expect(OwnerNotificationEmailSchema.safeParse(bad).success).toBe(false);
    }
  );

  it("is validated in a venue update, and null clears it", () => {
    const patch = (ownerNotificationEmail: unknown) =>
      UpdateVenueBodySchema.safeParse({ settingsPatch: { ownerNotificationEmail } }).success;
    expect(patch("events@example.com")).toBe(true);
    expect(patch(null)).toBe(true);
    expect(patch("nope")).toBe(false);
    expect(
      UpdateVenueBodySchema.safeParse({ settings: { ownerNotificationEmail: "nope" } }).success
    ).toBe(false);
  });
});
