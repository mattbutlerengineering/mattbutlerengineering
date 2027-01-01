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

/** A reservation status answered with a rialto tone: an entry, a `case`, or a ternary. */
const TONE_LITERAL =
  /\b(?:PENDING|CONFIRMED|CANCELLED|COMPLETED|NO_SHOW)\b"?\)?\s*[:?]\s*(?:return\s+)?"(?:default|neutral|accent|success|warning|error|danger|off)"/;

/** A selector named after a status: `.badgeConfirmed`, `[data-status="CONFIRMED"]`. */
const STATUS_SELECTOR =
  /(?:\.[\w-]*(?:confirmed|cancelled|no-?show)|status="?(?:confirmed|cancelled|no_?show))\b/i;

const TINT: Record<
  (typeof STATUS_BADGE_VARIANT)[ReservationStatus],
  { edge: string; fill: string }
> = {
  success: { edge: "var(--rialto-success)", fill: "var(--rialto-success-muted)" },
  warning: { edge: "var(--rialto-warning)", fill: "var(--rialto-warning-muted)" },
  error: { edge: "var(--rialto-error)", fill: "var(--rialto-error-muted)" },
  neutral: { edge: "var(--rialto-border-strong)", fill: "var(--rialto-surface-recessed)" },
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
    const painted = sources.filter(
      ({ file, text }) => file.endsWith(".css") && STATUS_SELECTOR.test(text)
    );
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
      const rules = [...css.matchAll(new RegExp(`\\.${className}\\b[^{]*\\{([^}]*)\\}`, "g"))];
      const { edge, fill } = TINT[STATUS_BADGE_VARIANT[status]];
      expect(rules).toHaveLength(1);
      expect(rules[0]?.[1]).toContain(`border-inline-start-color: ${edge};`);
      expect(rules[0]?.[1]).toContain(`background: ${fill};`);
    }
  );
});
