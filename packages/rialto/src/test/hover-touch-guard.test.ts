/// <reference types="node" />
// @vitest-environment node
/**
 * Touch Hover Guard — ADR-074
 *
 * Core interactive primitives (Button, Card, Table, DataTable) must gate
 * pointer-hover rules behind `@media (hover: hover) and (pointer: fine)` so
 * touch devices (FOH tablets and guest phones) do not get sticky `:hover`
 * styles after a tap, while fine-pointer mouse hover and keyboard focus remain
 * intact.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const COMPONENTS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "components");

const GATED_COMPONENTS = [
  "Button/Button.module.css",
  "Card/Card.module.css",
  "Table/Table.module.css",
  "DataTable/DataTable.module.css",
] as const;

/** Selectors that intentionally reset/suppress hover chrome rather than adding hover effects. */
const ALLOWED_UNGATED_HOVER: Readonly<Record<string, true>> = {
  ".selectCell .selectionControl:hover": true,
};

/** Strip balanced `@media (hover: hover) and (pointer: fine) { ... }` blocks and comments. */
function stripHoverMediaBlocks(css: string): string {
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let out = "";
  let i = 0;
  const marker = /@media\s*\(\s*hover:\s*hover\s*\)\s*and\s*\(\s*pointer:\s*fine\s*\)\s*\{/g;
  while (i < noComments.length) {
    marker.lastIndex = i;
    const match = marker.exec(noComments);
    if (!match) {
      out += noComments.slice(i);
      break;
    }
    out += noComments.slice(i, match.index);
    let depth = 1;
    let pos = match.index + match[0].length;
    while (pos < noComments.length && depth > 0) {
      if (noComments[pos] === "{") depth++;
      else if (noComments[pos] === "}") depth--;
      pos++;
    }
    i = pos;
  }
  return out;
}

/** Also strip `@media (prefers-reduced-motion: reduce) { ... }` override blocks (e.g. disabling hover transform). */
function stripReducedMotionBlocks(css: string): string {
  let out = "";
  let i = 0;
  const marker = /@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)\s*\{/g;
  while (i < css.length) {
    marker.lastIndex = i;
    const match = marker.exec(css);
    if (!match) {
      out += css.slice(i);
      break;
    }
    out += css.slice(i, match.index);
    let depth = 1;
    let pos = match.index + match[0].length;
    while (pos < css.length && depth > 0) {
      if (css[pos] === "{") depth++;
      else if (css[pos] === "}") depth--;
      pos++;
    }
    i = pos;
  }
  return out;
}

function findUngatedHoverSelectors(css: string): string[] {
  const remaining = stripReducedMotionBlocks(stripHoverMediaBlocks(css));
  const offenders: string[] = [];
  for (const match of remaining.matchAll(/([^{};@]+)\{/g)) {
    const selectorList = (match[1] ?? "").trim();
    for (const selector of selectorList.split(",").map((s) => s.replace(/\s+/g, " ").trim())) {
      if (/:hover\b/.test(selector) && !(selector in ALLOWED_UNGATED_HOVER)) {
        offenders.push(selector);
      }
    }
  }
  return offenders;
}

describe("ADR-074 touch hover media guards", () => {
  for (const relPath of GATED_COMPONENTS) {
    it(`${relPath} gates all :hover effects behind @media (hover: hover) and (pointer: fine)`, () => {
      const css = readFileSync(join(COMPONENTS_DIR, relPath), "utf-8");
      expect(css).toMatch(/@media\s*\(hover:\s*hover\)\s*and\s*\(pointer:\s*fine\)/);
      expect(findUngatedHoverSelectors(css)).toEqual([]);
    });
  }
});
