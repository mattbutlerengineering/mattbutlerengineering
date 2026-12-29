import { describe, it, expect } from "vitest";
import { ApiClientError } from "@mbe/api-client";
import { defaultT } from "../../i18n/default-t.js";
import { describeOfferRefusal, describeWaitlistJoinRefusal } from "./time-waitlist-refusal.js";

function refusal(status: number, extra: Record<string, unknown> = {}) {
  return new ApiClientError({
    type: "about:blank",
    title: "Refused",
    status,
    detail: "This time is not eligible for the waitlist (available).",
    ...extra,
  } as ConstructorParameters<typeof ApiClientError>[0]);
}

describe("describeWaitlistJoinRefusal (#14642)", () => {
  it("tells a guest whose time has just opened to book it", () => {
    expect(describeWaitlistJoinRefusal(refusal(409, { code: "available" }), defaultT)).toMatch(
      /a table is free at this time/
    );
  });

  it("never shows the internal reason", () => {
    const text = describeWaitlistJoinRefusal(refusal(409, { code: "waitlist_closed" }), defaultT);
    expect(text).toMatch(/can’t join the waitlist for this time any more/);
  });

  it("leaves other failures to the usual wording", () => {
    expect(describeWaitlistJoinRefusal(new TypeError("Failed to fetch"), defaultT)).toBe(
      defaultT("guestApiError.network")
    );
  });
});

describe("describeOfferRefusal (#14642)", () => {
  it.each([
    ["an offer past its 30 minutes", refusal(410), /offer has run out/],
    ["a table that has gone", refusal(409, { code: "blocked" }), /no longer available/],
    [
      "a table the guest claimed before",
      refusal(409, { code: "already_claimed" }),
      /already claimed/,
    ],
    ["a link that finds nothing", refusal(404), /no longer available/],
    [
      "a table that has gone, with the place kept",
      refusal(409, { code: "no_table", keptPlace: true }),
      /still on the waitlist/,
    ],
  ])("explains %s", (_name, error, text) => {
    expect(describeOfferRefusal(error, defaultT)).toMatch(text);
  });

  it("leaves other failures to the usual wording", () => {
    expect(describeOfferRefusal(refusal(500), defaultT)).toBe(
      defaultT("guestApiError.serverError")
    );
  });
});
