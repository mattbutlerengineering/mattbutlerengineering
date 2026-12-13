import { describe, expect, it } from "vitest";
import { isSafeSourceHref } from "./safe-href";

describe("isSafeSourceHref", () => {
  it.each([
    "/reservations/42",
    "/reservations/42?tab=notes#history",
    "/guests/Avery%20Chen",
    "https://example.com/menu",
    "https://example.com:8443/a?b=c",
  ])("accepts %s", (href) => {
    expect(isSafeSourceHref(href)).toBe(true);
  });

  it.each([
    ["undefined", undefined],
    ["empty", ""],
    ["javascript:", "javascript:alert(1)"],
    ["data:", "data:text/html,hi"],
    ["http:", "http://example.com"],
    ["protocol-relative", "//evil.test/x"],
    ["backslash after slash", "/\\evil.test"],
    ["bare backslash", "\\\\evil.test"],
    ["tab after slash (browsers strip it, leaving //)", "/\t/evil.test"],
    ["newline after slash", "/\n/evil.test"],
    ["carriage return after slash", "/\r/evil.test"],
    ["leading space", " /reservations/42"],
    ["trailing newline", "/reservations/42\n"],
    ["tab inside an https URL", "https://exa\tmple.com"],
    ["NUL byte", "/a\u0000b"],
    ["credentials in an https URL", "https://user:pass@evil.test/"],
    ["username only", "https://user@evil.test/"],
    ["vbscript scheme", "vbscript:msgbox(1)"],
    ["mixed-case javascript", "JaVaScRiPt:alert(1)"],
  ])("rejects %s", (_name, href) => {
    expect(isSafeSourceHref(href as string | undefined)).toBe(false);
  });

  it("never lets a relative path leave the page's origin", () => {
    // Whatever survives the check must resolve to the same origin it was resolved against.
    const base = "https://app.example";
    for (const href of ["/a", "/a/../b", "/%2F/x", "/.//x"]) {
      if (isSafeSourceHref(href)) expect(new URL(href, base).origin).toBe(base);
    }
  });
});
