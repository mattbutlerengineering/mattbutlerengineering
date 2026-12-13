import { describe, it, expect } from "vitest";
import { createGuestFormSchema, DIETARY_RESTRICTION_OPTIONS } from "./guest-form-schema.js";

const t = ((key: string) => key) as never;
const valid = { name: "Ana Garcia", email: "ana@example.com", phone: "555 0142", notes: "" };

describe("createGuestFormSchema", () => {
  it("accepts the drawer's current valid values", () => {
    expect(createGuestFormSchema(t).safeParse(valid).success).toBe(true);
  });

  it("accepts an empty email when the phone is given", () => {
    expect(createGuestFormSchema(t).safeParse({ ...valid, email: "" }).success).toBe(true);
  });

  it("accepts an empty phone when the email is given", () => {
    expect(createGuestFormSchema(t).safeParse({ ...valid, phone: "" }).success).toBe(true);
  });

  it("rejects an invalid email with the drawer's message", () => {
    const result = createGuestFormSchema(t).safeParse({ ...valid, email: "not-an-email" });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe("crm.drawer.invalidEmail");
  });

  it("rejects an empty name with the drawer's message", () => {
    const result = createGuestFormSchema(t).safeParse({ ...valid, name: "" });
    expect(result.error?.issues[0]?.message).toBe("crm.drawer.nameRequired");
  });

  it("rejects a punctuation-heavy phone with only one digit", () => {
    const result = createGuestFormSchema(t).safeParse({ ...valid, phone: "-------1" });
    expect(result.success).toBe(false);
  });

  it("rejects clearing both email and phone, same as AddGuestFormSchema", () => {
    const result = createGuestFormSchema(t).safeParse({ ...valid, email: "", phone: "" });
    expect(result.success).toBe(false);
    // No field path: the drawer only shows an issue with no path, as its top banner.
    expect(result.error?.issues[0]?.path).toEqual([]);
    expect(result.error?.issues[0]?.message).toBe("crm.drawer.contactRequired");
  });
});

describe("DIETARY_RESTRICTION_OPTIONS", () => {
  it("lists the eight options the drawer offers", () => {
    expect(DIETARY_RESTRICTION_OPTIONS).toHaveLength(8);
    expect(DIETARY_RESTRICTION_OPTIONS).toContain("vegetarian");
  });
});
