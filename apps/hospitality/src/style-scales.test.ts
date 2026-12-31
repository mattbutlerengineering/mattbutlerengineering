import { describe, it, expect } from "vitest";
import allowlist from "./design-consistency-allowlist.json" with { type: "json" };
import { scanCss } from "./style-scan.js";

/**
 * ADR-050: every scale in the app's CSS comes from a `--rialto-*` token, and `@media` widths come
 * from the fixed breakpoint set. `design-consistency-allowlist.json` lists today's debt, one file
 * per rule with its reason. An entry may only shrink: a new offender fails, and an entry whose file
 * no longer offends fails too, so the list cannot go stale.
 */
const RULES = [
  "z-index",
  "font-weight",
  "letter-spacing",
  "font-family",
  "font-size",
  "radius",
  "spacing",
  "motion-timing",
  "raw-color",
  "borderless-panel",
  "breakpoint",
] as const;

const allowed = allowlist as Record<string, Record<string, string>>;
const offenders = scanCss();

describe("ADR-050 style scales", () => {
  it.each(RULES)("%s: no file outside the allowlist breaks the rule", (rule) => {
    const fresh = offenders
      .filter((o) => o.rule === rule && !(o.file in (allowed[rule] ?? {})))
      .map((o) => `${o.file}:${o.line}`);
    expect(fresh).toEqual([]);
  });

  it.each(RULES)("%s: every allowlist entry still offends", (rule) => {
    const stale = Object.keys(allowed[rule] ?? {}).filter(
      (file) => !offenders.some((o) => o.rule === rule && o.file === file)
    );
    expect(stale).toEqual([]);
  });
});
