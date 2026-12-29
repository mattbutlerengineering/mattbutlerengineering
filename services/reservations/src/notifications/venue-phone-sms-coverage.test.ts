import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Fitness guard (mechanism for #14729/#14721, fix-protocol §4b): every `SmsPort`
 * method whose input carries a `guestPhone` or `to` field must be wrapped by
 * `withVenuePhoneCountry` (venue-phone-sms.ts), or a guest text sent through that
 * method skips the venue's country code silently. TypeScript does not catch this:
 * `SmsPort`'s optional methods (`sendTimeUpgradeNotice`, `sendTimeWaitlistOffer`)
 * can be left out of the wrapper's returned object with no type error.
 */
const dir = dirname(fileURLToPath(import.meta.url));
const portSource = readFileSync(join(dir, "sms-port.ts"), "utf8");
const wrapperSource = readFileSync(join(dir, "venue-phone-sms.ts"), "utf8");

function interfaceBody(source: string, name: string): string {
  const marker = `interface ${name} {`;
  const start = source.indexOf(marker);
  if (start === -1) throw new Error(`interface ${name} not found in sms-port.ts`);
  const bodyStart = start + marker.length;
  const end = source.indexOf("\n}", bodyStart);
  if (end === -1) throw new Error(`interface ${name} has no closing brace`);
  return source.slice(bodyStart, end);
}

const METHOD_RE = /^\s*(\w+)\??\(input:\s*(\w+)\):/gm;

function isWordChar(c: string | undefined): boolean {
  return !!c && /\w/.test(c);
}

/** Whether `word` appears in `haystack` with no identifier character touching either side. */
function containsWord(haystack: string, word: string): boolean {
  for (let from = 0; ;) {
    const idx = haystack.indexOf(word, from);
    if (idx === -1) return false;
    if (!isWordChar(haystack[idx - 1]) && !isWordChar(haystack[idx + word.length])) return true;
    from = idx + 1;
  }
}

function phoneCarryingMethods(): string[] {
  const portBody = interfaceBody(portSource, "SmsPort");
  const methods: string[] = [];
  for (const [, methodName, inputType] of portBody.matchAll(METHOD_RE)) {
    if (!methodName || !inputType) throw new Error("malformed SmsPort method signature");
    const inputBody = interfaceBody(portSource, inputType);
    if (/^\s*(guestPhone|to):/m.test(inputBody)) {
      methods.push(methodName);
    }
  }
  return methods;
}

describe("venue-phone-sms wraps every phone-carrying SmsPort method", () => {
  const methods = phoneCarryingMethods();

  it("found every known phone-carrying method in sms-port.ts", () => {
    expect(methods).toEqual(
      expect.arrayContaining([
        "sendClosureNotice",
        "sendTimeUpgradeNotice",
        "sendBookingReminder",
        "sendWaitlistUpdate",
        "sendWinbackMessage",
        "sendWaitlistAdded",
        "sendWaitlistPositionUpdate",
        "sendWaitlistTableReady",
        "sendTimeWaitlistOffer",
      ])
    );
  });

  it.each(methods)("wraps %s in withVenuePhoneCountry's returned port", (method) => {
    expect(containsWord(wrapperSource, method)).toBe(true);
  });
});
