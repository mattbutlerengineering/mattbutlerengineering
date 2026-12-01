/**
 * `FloorPlanStep` picks a template through the shared `TemplatePicker` (see
 * `TemplatePicker.module.css`'s own `.card`), so it never renders a
 * `.pickerGroup`/`.pickerCard`/`.pickerCardSelected`/`.pickerPreview`. Those four
 * rules have no `styles.pickerX` reference anywhere in `FloorPlanStep.tsx` and
 * ship dead to every bundle that imports this module.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const css = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "FloorPlanStep.module.css"),
  "utf-8"
);
const tsx = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "FloorPlanStep.tsx"),
  "utf-8"
);

describe("FloorPlanStep.module.css", () => {
  it.each(["pickerGroup", "pickerCard", "pickerCardSelected", "pickerPreview"])(
    "has no dead .%s rule",
    (className) => {
      expect(css).not.toMatch(new RegExp(`\\.${className}\\s*\\{`));
      expect(tsx).not.toContain(`styles.${className}`);
    }
  );
});
