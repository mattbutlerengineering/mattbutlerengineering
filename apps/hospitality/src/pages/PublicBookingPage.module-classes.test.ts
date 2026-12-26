import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * PublicBookingPage.module.css is shared with the deposit checkout page. A class one page drops
 * can still be used by the other, and CSS Modules turn a missing class into `undefined` with no
 * error, so the layout silently loses its width cap (#13955 review).
 */
const dir = join(process.cwd(), "src/pages");
const css = readFileSync(join(dir, "PublicBookingPage.module.css"), "utf8");
const defined = new Set([...css.matchAll(/\.([A-Za-z][\w-]*)/g)].map((m) => m[1]));

describe("PublicBookingPage.module.css", () => {
  it.each(["PublicBookingPage.tsx", "PublicBookingCheckoutPage.tsx"])(
    "defines every class %s uses",
    (file) => {
      const source = readFileSync(join(dir, file), "utf8");
      const used = [...new Set([...source.matchAll(/\bstyles\.(\w+)/g)].map((m) => m[1]))];
      expect(used.filter((name) => !defined.has(name))).toEqual([]);
    }
  );
});
