import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { formatConfirmSummary } from "./gen-confirm-summary.js";
import { describeReadResult } from "./gen-read-cards.js";

/** ADR-092: a table state has one name, the floor plan's, in the assistant too. */
const LOCALES = ["en-US", "es-MX", "fr-CA"] as const;
const STATUSES = ["AVAILABLE", "OCCUPIED", "DIRTY", "READY"] as const;

function floorPlanWord(locale: (typeof LOCALES)[number], status: (typeof STATUSES)[number]) {
  const catalog: { floorPlan: { tableStatus: Record<string, string> } } = JSON.parse(
    readFileSync(
      new URL(`../../../../apps/hospitality/src/i18n/catalogs/${locale}.json`, import.meta.url),
      "utf8"
    )
  );
  return catalog.floorPlan.tableStatus[status.toLowerCase()] ?? "";
}

describe("table status words", () => {
  it.each(LOCALES.flatMap((locale) => STATUSES.map((status) => [locale, status] as const)))(
    "confirm a change in the floor plan's word (%s, %s)",
    (locale, status) => {
      const word = floorPlanWord(locale, status).toLocaleLowerCase(locale);
      expect(word).not.toBe("");
      expect(
        formatConfirmSummary({
          toolName: "update_table_status",
          locale,
          toolInput: { table: "T4", status },
          result: {},
        })
      ).toContain(word);
    }
  );

  it.each(STATUSES)("list %s in the floor plan's word", (status) => {
    const card = describeReadResult("get_table_status", { tables: [{ name: "T4", status }] });
    expect(JSON.stringify(card)).toContain(`"${floorPlanWord("en-US", status)}"`);
  });
});
