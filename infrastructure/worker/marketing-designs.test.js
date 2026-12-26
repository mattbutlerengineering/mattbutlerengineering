import { describe, it, expect, vi } from "vitest";
import { isKnownMarketingPath } from "./marketing-routes.js";

// No design is published yet, so the generated list is replaced with a fixture.
vi.mock("./design-slugs.generated.js", () => ({ DESIGN_SLUGS: ["fixture-design"] }));

describe("isKnownMarketingPath for /designs", () => {
  it.each(["/designs", "/designs/", "/Designs", "/designs/fixture-design"])("knows %s", (path) => {
    expect(isKnownMarketingPath(path)).toBe(true);
  });

  it.each(["/designs/nope", "/designs/Fixture-Design", "/designs/fixture-design/x"])(
    "answers %s as unknown",
    (path) => {
      expect(isKnownMarketingPath(path)).toBe(false);
    }
  );
});
