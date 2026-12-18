import { describe, it, expect } from "vitest";

// Closes the class behind #4979/#10510/this fire's staff-hold-party-size fix: a party size
// field's `.max()` drifting below the venue-configurable ceiling (booking-rules.ts
// LIMITS.largestParty.max, currently 100) silently 400s a party size the venue itself allows.
// Each prior fix added its own one-off pinning test; this scans every `partySize` field in the
// source so a new or edited field can't reintroduce a stale cap.
const VENUE_PARTY_SIZE_CEILING = 100;

// Vite resolves the glob at build time, same pattern as client-safe-imports.test.ts.
const SOURCES: Record<string, string> = import.meta.glob("./reservation-requests.ts", {
  query: "?raw",
  import: "default",
  eager: true,
});
const SOURCE = Object.values(SOURCES)[0] ?? "";

describe("partySize field caps stay in sync with the venue-configurable ceiling", () => {
  it("found the source file to scan", () => {
    expect(SOURCE.length).toBeGreaterThan(0);
  });

  it("has no partySize field whose explicit .max() is below the ceiling", () => {
    const offenders: string[] = [];
    SOURCE.split("\n").forEach((line, i) => {
      if (!/partySize\s*:/.test(line)) return;
      const cap = line.match(/\.max\((\d+)\)/);
      if (cap && Number(cap[1]) < VENUE_PARTY_SIZE_CEILING) {
        offenders.push(`line ${i + 1}: ${line.trim()}`);
      }
    });
    expect(offenders).toEqual([]);
  });
});
