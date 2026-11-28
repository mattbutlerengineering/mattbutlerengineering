import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// CSS modules are not applied in jsdom, so the rules are pinned on the source (#10422).
const CSS = readFileSync(
  resolve(process.cwd(), "src/components/availability/phone-targets.module.css"),
  "utf-8"
)
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/@media[^{]*\{/g, "");

/** The selector list of the rule whose body declares `declaration`. */
function selectorsDeclaring(declaration: string): string {
  const rule = [...CSS.matchAll(/([^{}]+)\{([^}]*)\}/g)].find(([, , body]) =>
    (body ?? "").includes(declaration)
  );
  return rule?.[1]?.trim() ?? "";
}

describe("phoneTargets sizing", () => {
  it("gives the rialto Select trigger (a button, role=combobox) the 44px height", () => {
    expect(selectorsDeclaring("min-height: 2.75rem")).toContain('.phoneTargets [role="combobox"]');
  });

  it("does not apply the 2.75rem min-width to the Select trigger, so its own 200px floor holds", () => {
    const selector = selectorsDeclaring("min-width: 2.75rem");
    expect(selector).toContain(".phoneTargets button:not(");
    expect(selector).toMatch(/:not\([^)]*\[role="combobox"\]/);
  });

  it("still gives other buttons the 2.75rem min-width, calendar day cells excepted", () => {
    const selector = selectorsDeclaring("min-width: 2.75rem");
    expect(selector).toContain('[role="gridcell"]');
    expect(selector).not.toContain("select");
  });
});
