import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Read from disk: a `?raw` CSS import resolves to an empty string under vitest.
const css = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "TimelineGrid.module.css"),
  "utf8"
);
const rule = (selector: string) =>
  new RegExp(`\\${selector}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";

describe("timeline header band (#10086)", () => {
  // The header is an hour band plus a strip for the now chip. Every heading
  // cell must reserve the strip, or it centres in the full header and sits
  // lower than its neighbours.
  it.each([".hourHeader", ".tableColumnHeader"])(
    "%s centres in the hour band, above the now strip",
    (selector) => {
      expect(rule(selector)).toContain("align-items: center");
      expect(rule(selector)).toContain("padding-block-end: var(--timeline-now-strip-height)");
    }
  );
});
