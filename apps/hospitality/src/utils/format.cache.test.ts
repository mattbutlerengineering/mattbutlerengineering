import { describe, it, expect, vi, afterEach } from "vitest";
import { formatCalendarDate, formatInstant } from "./format.js";

describe("formatter reuse", () => {
  afterEach(() => vi.restoreAllMocks());

  it("constructs no Intl.DateTimeFormat for a repeated calendar label", () => {
    const opts = { weekday: "short", month: "short", day: "numeric" } as const;
    const first = formatCalendarDate("2026-12-18", opts, "en-US");
    const spy = vi.spyOn(Intl, "DateTimeFormat");
    const second = formatCalendarDate("2026-12-19", opts, "en-US");
    formatCalendarDate("2026-12-20", opts, "en-US");
    expect(spy).not.toHaveBeenCalled();
    expect(first).toBe("Fri, Dec 18");
    expect(second).toBe("Sat, Dec 19");
  });

  it("keeps formatters distinct per locale, zone and options", () => {
    const d = "2026-12-18T03:30:00Z";
    const o = { hour: "numeric", minute: "2-digit" } as const;
    expect(formatInstant(d, o, "en-US", "America/New_York")).toBe("10:30 PM");
    expect(formatInstant(d, o, "en-US", "UTC")).toBe("3:30 AM");
    expect(formatInstant(d, o, "fr-CA", "UTC")).not.toBe("3:30 AM");
  });
});
