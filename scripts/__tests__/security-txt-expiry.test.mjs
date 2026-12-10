import { describe, it, expect } from "vitest";
import {
  parseExpires,
  checkSecurityTxtExpiry,
  buildExpiryFinding,
  EXPIRY_WARN_DAYS,
  EXPIRY_DEDUPE_KEY,
} from "../security-txt-expiry.mjs";

const DAY = 24 * 60 * 60 * 1000;
const BODY =
  "Contact: https://example.test\nExpires: 2027-12-01T00:00:00Z\nPreferred-Languages: en\n";
const EXPIRES = Date.parse("2027-12-01T00:00:00Z");

describe("parseExpires", () => {
  it("reads the Expires line of a security.txt body", () => {
    expect(parseExpires(BODY)).toBe(EXPIRES);
  });

  it("returns null when there is no valid Expires line", () => {
    expect(parseExpires("Contact: x\n")).toBeNull();
    expect(parseExpires("Expires: not-a-date\n")).toBeNull();
  });
});

describe("checkSecurityTxtExpiry", () => {
  it("is ok when more than 30 days remain", () => {
    const result = checkSecurityTxtExpiry(BODY, new Date(EXPIRES - 31 * DAY));
    expect(result.status).toBe("ok");
    expect(result.daysLeft).toBe(31);
  });

  it("warns at exactly 30 days", () => {
    const result = checkSecurityTxtExpiry(BODY, new Date(EXPIRES - EXPIRY_WARN_DAYS * DAY));
    expect(result.status).toBe("expiring");
    expect(result.daysLeft).toBe(30);
  });

  it("reports an already past date as expired", () => {
    const result = checkSecurityTxtExpiry(BODY, new Date(EXPIRES + 3 * DAY));
    expect(result.status).toBe("expired");
    expect(result.daysLeft).toBeLessThan(0);
  });

  it("reports a missing Expires line as invalid", () => {
    expect(checkSecurityTxtExpiry("Contact: x\n", new Date()).status).toBe("invalid");
  });
});

describe("buildExpiryFinding", () => {
  it("carries a stable dedupe key and names the file to renew", () => {
    const finding = buildExpiryFinding(checkSecurityTxtExpiry(BODY, new Date(EXPIRES - 10 * DAY)));
    expect(finding.dedupeKey).toBe(EXPIRY_DEDUPE_KEY);
    expect(finding.title).toMatch(/security\.txt/);
    expect(finding.body).toContain("infrastructure/worker/security-txt.js");
    expect(finding.body).toContain("2027-12-01");
  });
});
