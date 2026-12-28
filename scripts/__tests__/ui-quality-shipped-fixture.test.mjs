import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const readJson = (path) => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url)));

// A slug missing from either snapshot renders the 404 page, so the audit would
// judge that instead of a story (#14210).
describe("ui-quality marketing shipped/:slug fixture", () => {
  const { marketing } = readJson("scripts/ui-quality/route-fixtures.json");
  const slug = marketing["shipped/:slug"].replace("/shipped/", "");

  it.each([
    ["live", "apps/marketing/src/data/shipped-features.json"],
    ["visual", "apps/marketing/e2e/fixtures/visual/shipped-features.json"],
  ])("names a story in the %s snapshot", (_name, path) => {
    expect(readJson(path).features.map((f) => f.slug)).toContain(slug);
  });
});
