/// <reference types="node" />
// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { EMPTY_ILLUSTRATION_IDS } from "./empty-illustration-ids";
import { EMPTY_STATE_ROUTES } from "./empty-state-routes";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "../../../../../");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path);
    return /\.tsx$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}

const consumerFiles = [
  ...walk(join(repoRoot, "apps/hospitality/src")),
  ...walk(join(repoRoot, "apps/gen/src")),
  ...walk(join(repoRoot, "apps/rialto-web/src")),
  ...walk(join(repoRoot, "packages/rialto/src/components")),
];

function openingTagEnd(src: string, start: number): number {
  let i = start;
  let brace = 0;
  let quote: string | null = null;
  while (i < src.length) {
    const ch = src[i] ?? "";
    if (quote) {
      if (ch === quote && src[i - 1] !== "\\") quote = null;
    } else if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
    } else if (ch === "{") {
      brace += 1;
    } else if (ch === "}") {
      brace -= 1;
    } else if (ch === ">" && brace === 0) {
      return i;
    }
    i += 1;
  }
  return -1;
}

function emptyStateBlocks(src: string): string[] {
  const blocks: string[] = [];
  let from = 0;
  while (from < src.length) {
    const start = src.indexOf("<EmptyState", from);
    if (start === -1) break;
    const end = openingTagEnd(src, start);
    if (end === -1) break;
    blocks.push(src.slice(start, end + 1));
    from = end + 1;
  }
  return blocks;
}

function usedIllustrationIds(src: string): string[] {
  const ids: string[] = [];
  for (const block of emptyStateBlocks(src)) {
    const literal = block.match(/\billustration="([^"]+)"/);
    if (literal?.[1]) ids.push(literal[1]);
    const expression = block.match(/\billustration=\{([\s\S]*?)\}/);
    if (expression?.[1]) {
      for (const match of expression[1].matchAll(/"([^"]+)"/g)) {
        if (match[1]) ids.push(match[1]);
      }
    }
  }
  return ids;
}

describe("empty-state inventory (ADR-109)", () => {
  it("maps every empty-capable route to a registered illustration", () => {
    const registered = new Set<string>(EMPTY_ILLUSTRATION_IDS);
    for (const row of EMPTY_STATE_ROUTES) {
      expect(registered.has(row.illustration), `${row.app} ${row.route}`).toBe(true);
    }
  });

  it("uses every registered illustration on at least one route", () => {
    const used = new Set(EMPTY_STATE_ROUTES.map((row) => row.illustration));
    expect([...EMPTY_ILLUSTRATION_IDS].filter((id) => !used.has(id))).toEqual([]);
  });

  it("keeps the rialto-web gallery in sync with the registered ids", () => {
    const gallery = readFileSync(
      join(repoRoot, "apps/rialto-web/src/pages/feedback/empty-illustration-gallery.ts"),
      "utf8"
    );
    for (const id of EMPTY_ILLUSTRATION_IDS) {
      expect(gallery, id).toContain(`"${id}"`);
    }
  });

  it("renders every registered illustration from a consumer EmptyState", () => {
    const used = new Set<string>();
    for (const file of consumerFiles) {
      for (const id of usedIllustrationIds(readFileSync(file, "utf8"))) used.add(id);
    }
    expect([...EMPTY_ILLUSTRATION_IDS].filter((id) => !used.has(id))).toEqual([]);
  });

  it("gives every consumer EmptyState an illustration, heading, and action or description", () => {
    const incomplete: string[] = [];
    for (const file of consumerFiles) {
      const src = readFileSync(file, "utf8");
      if (!src.includes("<EmptyState")) continue;
      for (const block of emptyStateBlocks(src)) {
        const missing: string[] = [];
        if (!/\billustration=/.test(block)) missing.push("illustration");
        if (!/\bheading=/.test(block)) missing.push("heading");
        if (!/\baction=/.test(block) && !/\bdescription=/.test(block))
          missing.push("action-or-description");
        if (missing.length > 0)
          incomplete.push(`${relative(repoRoot, file)}: ${missing.join(", ")}`);
      }
    }
    expect(incomplete).toEqual([]);
  });

  it("blocks ad hoc empty markup on list surfaces that already import EmptyState or show empty copy", () => {
    const banned = [
      /className=\{styles\.empty\}/,
      /className=\{styles\.emptyText\}/,
      /className=\{styles\.emptyState\}/,
    ];
    const leftovers: string[] = [];
    const allow = new Set([
      "packages/rialto/src/components/CommandPalette/CommandPalette.tsx",
      "packages/rialto/src/components/TimeSlots/TimeSlots.tsx",
      "packages/rialto/src/components/ImageUpload/ImageUpload.tsx",
      "packages/rialto/src/components/Autocomplete/Autocomplete.tsx",
      "packages/rialto/src/components/Listbox/Listbox.tsx",
    ]);
    for (const file of consumerFiles) {
      const rel = relative(repoRoot, file);
      if (allow.has(rel)) continue;
      const src = readFileSync(file, "utf8");
      if (banned.some((pattern) => pattern.test(src)) && !src.includes("<EmptyState")) {
        leftovers.push(rel);
      }
    }
    expect(leftovers).toEqual([]);
  });
});
