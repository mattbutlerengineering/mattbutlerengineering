import { describe, it, expect } from "vitest";
import { borderlessPanels } from "./style-scan.js";

const SHADOW = "box-shadow: var(--rialto-shadow-md);";
const flagged = (css: string) => borderlessPanels("x.css", css).length > 0;

/** ADR-090 rule 2, against the shapes a stylesheet can take. */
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
