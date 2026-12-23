import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

// The header "Back to ..." links went when the breadcrumb became the way back (#10781); what
// styled and worded them must not linger.
describe("availability pages: no leftovers of the removed Back links", () => {
  it.each(["en-US", "es-MX", "fr-CA"])("%s has no seasonalEditor.back string", (locale) => {
    const catalog = JSON.parse(read(`../i18n/catalogs/${locale}.json`)) as {
      availabilityHub: { seasonalEditor: Record<string, string> };
    };
    expect(catalog.availabilityHub.seasonalEditor).not.toHaveProperty("back");
  });
});
