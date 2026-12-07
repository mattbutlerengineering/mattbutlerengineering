import { describe, it, expect } from "vitest";
import { createGuestFormSchema, DIETARY_RESTRICTION_OPTIONS } from "./guest-form-schema.js";

const t = ((key: string) => key) as never;
const valid = { name: "Ana Garcia", email: "ana@example.com", phone: "555 0142", notes: "" };

describe("createGuestFormSchema", () => {
  it("accepts the drawer's current valid values", () => {
    expect(createGuestFormSchema(t).safeParse(valid).success).toBe(true);
  });

  it("accepts an empty email and phone", () => {
    expect(createGuestFormSchema(t).safeParse({ ...valid, email: "", phone: "" }).success).toBe(
      true
    );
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
});

describe("DIETARY_RESTRICTION_OPTIONS", () => {
  it("lists the eight options the drawer offers", () => {
    expect(DIETARY_RESTRICTION_OPTIONS).toHaveLength(8);
    expect(DIETARY_RESTRICTION_OPTIONS).toContain("vegetarian");
  });
});
