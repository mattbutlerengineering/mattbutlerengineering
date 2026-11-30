/**
 * Pins #10718: the card is a rialto Button, which sets `white-space: nowrap`.
 * Without an override on `.card`, descriptions run past the card edge and
 * overprint the neighbouring card. jsdom has no layout, so the source is read
 * directly.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const css = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "TemplatePicker.module.css"),
  "utf-8"
);

function ruleBody(selector: string): string {
  const match = new RegExp(`(^|\\n)${selector}\\s*\\{([^}]*)\\}`).exec(css);
  if (!match) throw new Error(`no ${selector} rule in TemplatePicker.module.css`);
  return match[2]!;
}

describe("TemplatePicker card text", () => {
  it("lets the card text wrap despite the Button's nowrap", () => {
    expect(ruleBody("\\.card")).toMatch(/white-space:\s*normal/);
  });

  it("lets the card shrink to its grid track so wrapped text stays inside", () => {
    expect(ruleBody("\\.card")).toMatch(/min-width:\s*0/);
  });
});
