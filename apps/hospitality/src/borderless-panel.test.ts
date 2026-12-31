import { describe, it, expect } from "vitest";
import allowlist from "./design-consistency-allowlist.json" with { type: "json" };
import { borderlessPanels, scanSurfaces } from "./surface-scan.js";

const SHADOW = "box-shadow: var(--rialto-shadow-md);";
const flagged = (css: string) => borderlessPanels("x.css", css).length > 0;

/** ADR-091 rule 2, against the shapes a stylesheet can take. */
describe("borderlessPanels", () => {
  it.each([
    ["a shadow with no border", `.a { ${SHADOW} }`],
    ["a selector list that includes a resting class", `.a, .a:hover { ${SHADOW} }`],
    ["a token with a fallback", ".a { box-shadow: var(--rialto-shadow-md, none); }"],
    ["a zero-width border", `.a { border: 0px; ${SHADOW} }`],
    ["a transparent border", `.a { border: 1px solid transparent; ${SHADOW} }`],
  ])("flags %s", (_, css) => {
    expect(flagged(css)).toBe(true);
  });

  it.each([
    ["an outlined surface", `.a { border: 1px solid var(--rialto-border); ${SHADOW} }`],
    ["a sheet ruled on its open edge", `.a { border-block-start: 1px solid red; ${SHADOW} }`],
    ["a composed panel", `.a { composes: panel from "./panel.module.css"; ${SHADOW} }`],
    ["a state-only rule", `.a:hover, .a:focus-visible { ${SHADOW} }`],
    ["a focus ring", ".a { box-shadow: var(--rialto-shadow-focus); }"],
  ])("passes %s", (_, css) => {
    expect(flagged(css)).toBe(false);
  });
});

/** Debt is listed with its reason; an entry that no longer offends must go. */
describe("the app's stylesheets", () => {
  const allowed: Record<string, string> = allowlist["borderless-panel"];
  const offenders = scanSurfaces();

  it("cast no resting shadow without an outline", () => {
    const fresh = offenders.filter((o) => !(o.file in allowed)).map((o) => `${o.file}:${o.line}`);
    expect(fresh).toEqual([]);
  });

  it("still offend wherever the allowlist says they do", () => {
    const stale = Object.keys(allowed).filter((file) => !offenders.some((o) => o.file === file));
    expect(stale).toEqual([]);
  });
});
