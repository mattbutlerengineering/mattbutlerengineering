import { describe, it, expect } from "vitest";
import { AddGuestFormSchema } from "@mbe/types";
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

  it("rejects a whitespace-only name, same as AddGuestFormSchema", () => {
    const result = createGuestFormSchema(t).safeParse({ ...valid, name: "   " });
    expect(result.success).toBe(false);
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

describe("createGuestFormSchema / AddGuestFormSchema name-field parity", () => {
  // The drawer edits an existing guest and the Add Guest dialog creates one, but both schemas
  // must draw the same line on what counts as "no name" (the comment at the top of
  // guest-form-schema.ts calls out this file as deliberately matching AddGuestFormSchema's
  // phone/contact rules; name drifted silently until this test). One divergence here means a
  // name the Add dialog would refuse can still be saved through the drawer, or vice versa.
  const names = ["", "   ", "Ana", " Ana ", "\t\n"];

  it.each(names)("agrees with AddGuestFormSchema on name %j", (name) => {
    const drawerResult = createGuestFormSchema(t).safeParse({ ...valid, name });
    const addResult = AddGuestFormSchema.safeParse({ ...valid, name });
    expect(drawerResult.success).toBe(addResult.success);
  });
});

describe("DIETARY_RESTRICTION_OPTIONS", () => {
  it("lists the eight options the drawer offers", () => {
    expect(DIETARY_RESTRICTION_OPTIONS).toHaveLength(8);
    expect(DIETARY_RESTRICTION_OPTIONS).toContain("vegetarian");
  });
});
