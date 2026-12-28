import { describe, expect, it } from "vitest";
import { emailedManageToken, generateManageToken, verifyManageToken } from "./manage-token.js";

describe("emailedManageToken", () => {
  const plain = generateManageToken("res_1", "ada:tag@example.com");

  it("marks the same booking's link as delivered by email", () => {
    const { emailed, ...booking } = verifyManageToken(emailedManageToken(plain));
    const { emailed: plainEmailed, ...plainBooking } = verifyManageToken(plain);

    expect([emailed, plainEmailed]).toEqual([true, false]);
    expect(booking).toEqual(plainBooking);
  });

  it("cannot be claimed by editing a link", () => {
    const [id, ...rest] = Buffer.from(plain, "base64url").toString().split(":");
    rest[rest.length - 2] += "e";
    const forged = Buffer.from([id, ...rest].join(":")).toString("base64url");

    expect(verifyManageToken(forged).valid).toBe(false);
  });

  it("leaves a link it did not sign, or has already marked, alone", () => {
    const marked = emailedManageToken(plain);
    expect(emailedManageToken("not-ours")).toBe("not-ours");
    expect(emailedManageToken(marked)).toBe(marked);
  });
});
