import { describe, expect, it } from "vitest";
import { WALK_REASON_CODES } from "@mbe/types";
import enUS from "../../i18n/catalogs/en-US.json";
import esMX from "../../i18n/catalogs/es-MX.json";
import frCA from "../../i18n/catalogs/fr-CA.json";
import { BLOCKED_WALK } from "./walk-test-fixtures.js";

/**
 * The gate panel prints the gate's "checked" sentence above the reason code, and a stopped gate
 * prints both (#10588). A "checked" sentence that asserts the passing outcome ("No closure covers
 * this time.") then contradicts the reason ("a closure covers this time"). It must name the
 * question the gate asks, so it reads true whatever the gate decided.
 */
const QUESTION_PREFIX = { "en-US": "Whether ", "es-MX": "Si ", "fr-CA": "Si " } as const;
const CATALOGS = { "en-US": enUS, "es-MX": esMX, "fr-CA": frCA } as const;

describe("walk gate 'checked' copy", () => {
  for (const [tag, catalog] of Object.entries(CATALOGS)) {
    const gates = catalog.availabilityWalk.gate as Record<string, { checked: string }>;
    for (const [gate, { checked }] of Object.entries(gates)) {
      it(`${tag}: ${gate} states the question, not a passing result`, () => {
        expect(checked.startsWith(QUESTION_PREFIX[tag as keyof typeof QUESTION_PREFIX])).toBe(true);
      });
    }
  }

  it("covers the gate a blocked stop names", () => {
    const stopped = BLOCKED_WALK.steps[(BLOCKED_WALK.stoppedAt ?? 1) - 1];
    expect(stopped?.code).toBe("blocked");
    expect(enUS.availabilityWalk.gate.blocks.checked).toBe("Whether a closure covers this time.");
  });

  it("has a reason sentence for every code a stop can carry", () => {
    for (const code of WALK_REASON_CODES) {
      expect(enUS.availabilityWalk.code).toHaveProperty(code);
    }
  });
});
