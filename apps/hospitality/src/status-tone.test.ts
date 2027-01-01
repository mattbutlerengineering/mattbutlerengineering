import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { ReservationStatus } from "@mbe/types";
import { STATUS_BADGE_VARIANT } from "./utils/reservation-display.js";

/** ADR-092: one reservation status has one tone on every surface, and gold never marks a status. */
const SRC = dirname(fileURLToPath(import.meta.url));

const sources = readdirSync(SRC, { recursive: true, encoding: "utf8" })
  .filter((file) => /\.(?:tsx?|css)$/.test(file) && !file.includes(".test."))
  .map((file) => ({
    file: relative(SRC, join(SRC, file)),
    text: readFileSync(join(SRC, file), "utf8"),
  }));

/** A literal that gives a reservation status a rialto variant: `CONFIRMED: "success"`, or a case that returns one. */
const TONE_LITERAL =
  /\b(?:CONFIRMED|CANCELLED|NO_SHOW)\b"?:\s*(?:return\s+)?"(?:default|neutral|accent|success|warning|error)"/;

const TINT: Record<(typeof STATUS_BADGE_VARIANT)[ReservationStatus], string> = {
  success: "var(--rialto-success)",
  warning: "var(--rialto-warning)",
  error: "var(--rialto-error)",
  neutral: "var(--rialto-border-strong)",
};

const BLOCK_CLASS: Record<ReservationStatus, string> = {
  PENDING: "statusPending",
  CONFIRMED: "statusConfirmed",
  CANCELLED: "statusCancelled",
  COMPLETED: "statusCompleted",
  NO_SHOW: "statusNoShow",
};

describe("reservation status tones (ADR-092)", () => {
  it("are mapped in one place", () => {
    expect(sources.filter(({ text }) => TONE_LITERAL.test(text)).map(({ file }) => file)).toEqual([
      "utils/reservation-display.ts",
    ]);
    const painted = sources.filter(({ text }) => /^\.status(?:Confirmed|Cancelled)\b/m.test(text));
    expect(painted.map(({ file }) => file)).toEqual([
      "components/timeline/ReservationBlock.module.css",
    ]);
  });

  it.each(Object.entries(BLOCK_CLASS) as [ReservationStatus, string][])(
    "paint a %s timeline block in the same tone as its badge",
    (status, className) => {
      const css = readFileSync(
        join(SRC, "components/timeline/ReservationBlock.module.css"),
        "utf8"
      );
      const rule = new RegExp(`\\.${className} \\{([^}]*)\\}`).exec(css)?.[1];
      expect(rule).toContain(`border-inline-start-color: ${TINT[STATUS_BADGE_VARIANT[status]]}`);
    }
  );
});
