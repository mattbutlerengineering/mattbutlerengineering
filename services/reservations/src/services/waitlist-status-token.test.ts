import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  generateWaitlistStatusToken,
  verifyWaitlistStatusToken,
  WAITLIST_STATUS_TOKEN_TTL_MS,
  generateTimeWaitlistStatusToken,
  verifyTimeWaitlistStatusToken,
  TIME_WAITLIST_STATUS_TOKEN_TTL_MS,
  generateSlotAlertManageToken,
  verifySlotAlertManageToken,
  hashSlotAlertManageToken,
} from "./waitlist-status-token.js";

const NOW = new Date("2026-06-01T18:00:00Z").getTime();

describe("waitlist status token", () => {
  it("round-trips the entry id for the venue it was minted for", () => {
    const token = generateWaitlistStatusToken("entry-1", "venue-1", NOW);
    expect(verifyWaitlistStatusToken(token, "venue-1", NOW + 1000)).toEqual({
      valid: true,
      entryId: "entry-1",
    });
  });

  it("rejects the token under a different venue", () => {
    const token = generateWaitlistStatusToken("entry-1", "venue-1", NOW);
    expect(verifyWaitlistStatusToken(token, "venue-2", NOW).valid).toBe(false);
  });

  it("rejects an expired token", () => {
    const token = generateWaitlistStatusToken("entry-1", "venue-1", NOW);
    const later = NOW + WAITLIST_STATUS_TOKEN_TTL_MS + 1;
    expect(verifyWaitlistStatusToken(token, "venue-1", later).valid).toBe(false);
  });

  it("rejects a tampered entry id", () => {
    const token = generateWaitlistStatusToken("entry-1", "venue-1", NOW);
    const [, expiry, signature] = Buffer.from(token, "base64url").toString().split(":");
    const forged = Buffer.from(`entry-2:${expiry}:${signature}`).toString("base64url");
    expect(verifyWaitlistStatusToken(forged, "venue-1", NOW).valid).toBe(false);
  });

  it("rejects garbage without throwing", () => {
    expect(verifyWaitlistStatusToken("not-a-token", "venue-1", NOW).valid).toBe(false);
    expect(verifyWaitlistStatusToken("", "venue-1", NOW).valid).toBe(false);
  });

  it("rejects a time-waitlist token presented to the walk-in verifier (domain separation)", () => {
    const timeToken = generateTimeWaitlistStatusToken("entry-1", "venue-1", NOW);
    expect(verifyWaitlistStatusToken(timeToken, "venue-1", NOW).valid).toBe(false);
  });
});

describe("time-waitlist status token", () => {
  it("round-trips the entry id for the venue it was minted for", () => {
    const token = generateTimeWaitlistStatusToken("entry-1", "venue-1", NOW);
    expect(verifyTimeWaitlistStatusToken(token, "venue-1", NOW + 1000)).toEqual({
      valid: true,
      entryId: "entry-1",
    });
  });

  it("rejects the token under a different venue", () => {
    const token = generateTimeWaitlistStatusToken("entry-1", "venue-1", NOW);
    expect(verifyTimeWaitlistStatusToken(token, "venue-2", NOW).valid).toBe(false);
  });

  it("rejects an expired token", () => {
    const token = generateTimeWaitlistStatusToken("entry-1", "venue-1", NOW);
    const later = NOW + TIME_WAITLIST_STATUS_TOKEN_TTL_MS + 1;
    expect(verifyTimeWaitlistStatusToken(token, "venue-1", later).valid).toBe(false);
  });

  it("rejects a tampered entry id", () => {
    const token = generateTimeWaitlistStatusToken("entry-1", "venue-1", NOW);
    const [, expiry, signature] = Buffer.from(token, "base64url").toString().split(":");
    const forged = Buffer.from(`entry-2:${expiry}:${signature}`).toString("base64url");
    expect(verifyTimeWaitlistStatusToken(forged, "venue-1", NOW).valid).toBe(false);
  });

  it("rejects garbage without throwing", () => {
    expect(verifyTimeWaitlistStatusToken("not-a-token", "venue-1", NOW).valid).toBe(false);
    expect(verifyTimeWaitlistStatusToken("", "venue-1", NOW).valid).toBe(false);
  });

  it("rejects a walk-in waitlist token presented to the time-waitlist verifier (domain separation)", () => {
    const walkInToken = generateWaitlistStatusToken("entry-1", "venue-1", NOW);
    expect(verifyTimeWaitlistStatusToken(walkInToken, "venue-1", NOW).valid).toBe(false);
  });
});

describe("slot-alert manage token", () => {
  it("round-trips the alert id for the venue it was minted for", () => {
    const token = generateSlotAlertManageToken("alert-1", "venue-1", NOW);
    expect(verifySlotAlertManageToken(token, "venue-1", NOW + 1000)).toEqual({
      valid: true,
      alertId: "alert-1",
    });
  });

  it("rejects the token under a different venue", () => {
    const token = generateSlotAlertManageToken("alert-1", "venue-1", NOW);
    expect(verifySlotAlertManageToken(token, "venue-2", NOW).valid).toBe(false);
  });

  it("rejects an expired token", () => {
    const token = generateSlotAlertManageToken("alert-1", "venue-1", NOW);
    const later = NOW + 65 * 24 * 60 * 60 * 1000 + 1;
    expect(verifySlotAlertManageToken(token, "venue-1", later).valid).toBe(false);
  });

  it("rejects a tampered alert id", () => {
    const token = generateSlotAlertManageToken("alert-1", "venue-1", NOW);
    const [, expiry, signature] = Buffer.from(token, "base64url").toString().split(":");
    const forged = Buffer.from(`alert-2:${expiry}:${signature}`).toString("base64url");
    expect(verifySlotAlertManageToken(forged, "venue-1", NOW).valid).toBe(false);
  });

  it("rejects garbage without throwing", () => {
    expect(verifySlotAlertManageToken("not-a-token", "venue-1", NOW).valid).toBe(false);
    expect(verifySlotAlertManageToken("", "venue-1", NOW).valid).toBe(false);
  });

  it("rejects a walk-in waitlist token presented to the slot-alert verifier (domain separation)", () => {
    const walkInToken = generateWaitlistStatusToken("entry-1", "venue-1", NOW);
    expect(verifySlotAlertManageToken(walkInToken, "venue-1", NOW).valid).toBe(false);
  });
});

describe("hashSlotAlertManageToken", () => {
  it("is deterministic for the same input", () => {
    const token = generateSlotAlertManageToken("alert-1", "venue-1", NOW);
    expect(hashSlotAlertManageToken(token)).toBe(hashSlotAlertManageToken(token));
  });

  it("differs for different input", () => {
    const tokenA = generateSlotAlertManageToken("alert-1", "venue-1", NOW);
    const tokenB = generateSlotAlertManageToken("alert-2", "venue-1", NOW);
    expect(hashSlotAlertManageToken(tokenA)).not.toBe(hashSlotAlertManageToken(tokenB));
  });
});

/**
 * A new capability-token family (e.g. the time-waitlist/slot-alert ones added after the
 * original walk-in token) is easy to add to this module and forget to add here: each one
 * mirrors an existing, tested shape, so it "looks" covered by inspection. This fails the
 * build the moment a new exported function in `waitlist-status-token.ts` has no call (not
 * just an import) in this file, closing that class for this module.
 */
describe("every exported token function is exercised by this test file", () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const source = readFileSync(join(dir, "waitlist-status-token.ts"), "utf8");
  const thisFile = readFileSync(fileURLToPath(import.meta.url), "utf8");
  const EXPORT_PREFIX = "export function ";
  const exportedFunctions = source
    .split("\n")
    .filter((line) => line.startsWith(EXPORT_PREFIX))
    .map((line) => line.slice(EXPORT_PREFIX.length).split("(")[0]!.trim());

  it("found at least the three known token families (sanity check for the parsing above)", () => {
    expect(exportedFunctions.length).toBeGreaterThanOrEqual(7);
  });

  it.each(exportedFunctions)("%s is called in this test file", (name) => {
    expect(thisFile).toContain(`${name}(`);
  });
});
