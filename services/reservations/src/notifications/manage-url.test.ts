import { describe, expect, it } from "vitest";
import {
  buildFeedbackUrl,
  buildManageUrl,
  buildSlotAlertClaimUrl,
  buildTimeWaitlistClaimUrl,
  MANAGE_PATH,
} from "./manage-url.js";

describe("buildManageUrl", () => {
  it("appends the manage path and token to the web origin", () => {
    expect(buildManageUrl("https://example.com", "tok_1")).toBe(
      "https://example.com/hospitality/reservations/manage?token=tok_1"
    );
  });

  it("tolerates trailing slashes on the base", () => {
    expect(buildManageUrl("https://example.com//", "tok_1")).toBe(
      `https://example.com${MANAGE_PATH}?token=tok_1`
    );
  });

  it("URL-encodes the token", () => {
    expect(buildManageUrl("https://example.com", "a b&c=d")).toContain("?token=a%20b%26c%3Dd");
  });

  it("adds an encoded rebook param when given", () => {
    expect(buildManageUrl("https://example.com", "t", "2026-12-23T19:00")).toBe(
      "https://example.com/hospitality/reservations/manage?token=t&rebook=2026-12-23T19%3A00"
    );
  });

  // #7892: eat-sheet.com is served at the root (no /hospitality basename) —
  // mirrors apps/hospitality/src/lib/host-brand.ts's basename split.
  it("drops the /hospitality basename for an eat-sheet.com base", () => {
    expect(buildManageUrl("https://eat-sheet.com", "tok_1")).toBe(
      "https://eat-sheet.com/reservations/manage?token=tok_1"
    );
  });

  it("drops the /hospitality basename for www.eat-sheet.com too", () => {
    expect(buildManageUrl("https://www.eat-sheet.com", "tok_1")).toBe(
      "https://www.eat-sheet.com/reservations/manage?token=tok_1"
    );
  });
});

describe("buildTimeWaitlistClaimUrl", () => {
  it("includes /hospitality basename on mattbutlerengineering.com origins", () => {
    expect(buildTimeWaitlistClaimUrl("https://mattbutlerengineering.com", "the-oak", "tok_1")).toBe(
      "https://mattbutlerengineering.com/hospitality/book/the-oak?waitlistClaim=tok_1"
    );
  });

  it("drops /hospitality basename on eat-sheet.com origins", () => {
    expect(buildTimeWaitlistClaimUrl("https://eat-sheet.com/", "the-oak", "tok_1")).toBe(
      "https://eat-sheet.com/book/the-oak?waitlistClaim=tok_1"
    );
  });
});

describe("buildFeedbackUrl", () => {
  it("builds /hospitality/feedback/:token on mattbutlerengineering.com origins", () => {
    expect(buildFeedbackUrl("https://mattbutlerengineering.com/", "res_1.exp.sig")).toBe(
      "https://mattbutlerengineering.com/hospitality/feedback/res_1.exp.sig"
    );
  });

  it("builds /feedback/:token on eat-sheet.com origins", () => {
    expect(buildFeedbackUrl("https://eat-sheet.com", "res_1.exp.sig")).toBe(
      "https://eat-sheet.com/feedback/res_1.exp.sig"
    );
  });
});

describe("buildSlotAlertClaimUrl", () => {
  it("builds /hospitality/v/:slug?claim=:token on mattbutlerengineering.com origins", () => {
    expect(buildSlotAlertClaimUrl("https://mattbutlerengineering.com", "the-oak", "tok_1")).toBe(
      "https://mattbutlerengineering.com/hospitality/v/the-oak?claim=tok_1"
    );
  });

  it("builds /v/:slug?claim=:token on eat-sheet.com origins", () => {
    expect(buildSlotAlertClaimUrl("https://eat-sheet.com/", "the-oak", "tok_1")).toBe(
      "https://eat-sheet.com/v/the-oak?claim=tok_1"
    );
  });
});
