import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

/**
 * Guards the #14089/#14116/#14171 smsEnabled pattern: a waitlist screen that
 * reads smsEnabled must actually receive it from every BookingWidget call
 * site, or it silently falls back to its own default and makes a promise (a
 * text) the venue cannot keep.
 */
const SOURCE = readFileSync(new URL("./BookingWidget.tsx", import.meta.url), "utf8");

const SMS_AWARE_COMPONENTS = [
  "WaitlistJoinView",
  "LiveWaitlistConfirmation",
  "TimeWaitlistJoinView",
  "TimeWaitlistStatusView",
];

describe("BookingWidget smsEnabled threading", () => {
  it.each(SMS_AWARE_COMPONENTS)("passes smsEnabled to every <%s> call site", (name) => {
    const callSitePattern = new RegExp(`<${name}\\b[\\s\\S]*?(?:/>|</${name}>)`, "g");
    const callSites = SOURCE.match(callSitePattern) ?? [];
    expect(
      callSites.length,
      `expected at least one <${name}> usage in BookingWidget.tsx`
    ).toBeGreaterThan(0);
    for (const callSite of callSites) {
      expect(callSite, `<${name}> call site is missing smsEnabled=`).toMatch(/smsEnabled=/);
    }
  });
});
