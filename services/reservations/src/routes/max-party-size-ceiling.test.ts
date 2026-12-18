import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Closes the class behind #4979/#10510/#12657/the public-table-map fix: a
 * `MAX_PARTY_SIZE` constant hardcoded below the venue-configurable online
 * booking ceiling (100 — `largestParty.max` in
 * apps/hospitality/src/components/availability/booking-rules.ts) silently
 * 400s a party size the venue itself allows. Each prior fix pinned only its
 * own field; this scans every `MAX_PARTY_SIZE` declaration under this
 * service's `src/` so a new or edited route can't reintroduce a stale cap.
 * Deliberately exact on the identifier name: `DEFAULT_MAX_PARTY_SIZE`
 * (public-event-requests.ts) is an overridable default a venue setting
 * replaces, not a hard ceiling, so it is not matched.
 */
const VENUE_PARTY_SIZE_CEILING = 100;
const MAX_PARTY_SIZE_RE = /(?<!DEFAULT_)\bMAX_PARTY_SIZE\s*=\s*(\d+)/g;

const srcDir = join(dirname(fileURLToPath(import.meta.url)), "..");

function listTsFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) {
      files.push(full);
    }
  }
  return files;
}

describe("MAX_PARTY_SIZE constants stay at or above the venue's online-booking ceiling", () => {
  it("found at least one declaration to scan", () => {
    const hits = listTsFiles(srcDir).flatMap((file) => {
      const source = readFileSync(file, "utf-8");
      return [...source.matchAll(MAX_PARTY_SIZE_RE)];
    });
    expect(hits.length).toBeGreaterThan(0);
  });

  it("has no MAX_PARTY_SIZE declaration below the ceiling", () => {
    const offenders: string[] = [];
    for (const file of listTsFiles(srcDir)) {
      const source = readFileSync(file, "utf-8");
      for (const match of source.matchAll(MAX_PARTY_SIZE_RE)) {
        const value = Number(match[1]);
        if (value < VENUE_PARTY_SIZE_CEILING) {
          offenders.push(`${file}: MAX_PARTY_SIZE = ${value}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
