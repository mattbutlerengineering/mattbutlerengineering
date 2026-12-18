import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (name: string) => readFileSync(join(__dirname, "..", name), "utf8");

/**
 * #12714: `mockedPage` loads the dashboard before every test. The timeline phone-dialog
 * spec navigates straight to `timeline` in each test, so that first load is a wasted cold
 * start (~140 requests) per test. `directEntryPage` mocks the API and hands over the page
 * without navigating; the spec uses it, and every test there still navigates itself.
 */
describe("direct-entry fixture (#12714)", () => {
  const fixtures = read("fixtures.ts");
  const body = fixtures.slice(fixtures.indexOf("directEntryPage: async"));

  it("declares directEntryPage that mocks the API without navigating", () => {
    expect(fixtures).toContain("directEntryPage: Page");
    const fixtureBody = body.slice(0, body.indexOf("\n  },"));
    expect(fixtureBody).toContain("mockApi(page)");
    expect(fixtureBody).not.toContain("page.goto");
    expect(fixtureBody).toContain("unrouteAll");
  });

  it("is used by the timeline phone-dialog spec instead of mockedPage", () => {
    const spec = read("timeline-phone-dialogs.spec.ts");
    expect(spec).not.toContain("mockedPage");
    expect(spec).toContain("directEntryPage");
  });

  it("every directEntryPage test in that spec navigates itself", () => {
    const spec = read("timeline-phone-dialogs.spec.ts");
    // Helpers that open the timeline: openDetailsDrawer, loadTimeline, and inline goto calls.
    expect(spec).toContain('page.goto("timeline")');
  });
});

/**
 * #12723: `timeline.spec.ts` also loaded the dashboard before every test via `mockedPage`,
 * even though every test there navigates straight to `timeline`. Its slow-tables test also
 * paid a fixed 5 s `setTimeout` instead of releasing the mocked response once the assertions
 * it exists to make had already run.
 */
describe("direct-entry fixture (#12723)", () => {
  it("is used by the timeline spec instead of mockedPage", () => {
    const spec = read("timeline.spec.ts");
    expect(spec).not.toContain("mockedPage");
    expect(spec).toContain("directEntryPage");
  });

  it("every directEntryPage test in that spec navigates itself", () => {
    const spec = read("timeline.spec.ts");
    expect(spec).toContain('directEntryPage.goto("timeline")');
  });

  it("the slow-tables test gates the response on its own assertions, not a fixed timer", () => {
    const spec = read("timeline.spec.ts");
    expect(spec).not.toMatch(/TABLES_DELAY_MS/);
    expect(spec).not.toContain("setTimeout(resolve,");
  });
});
