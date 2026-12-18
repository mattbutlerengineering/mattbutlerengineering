import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SHORTCUTS } from "./shortcuts.js";

/**
 * `shortcutKeys(id)` (shortcuts.ts) throws at render time if `id` is not a
 * key in the SHORTCUTS table — the table is the source of truth, but nothing
 * checked every `shortcutKeys("...")` call site against it. A typo or a
 * renamed/removed SHORTCUTS entry would not be caught by `pnpm typecheck`
 * (the parameter is a plain `string`) and would only surface as a crash
 * rendering AppShell, TemplateGallery or the command palette.
 */
const CALL_RE = /shortcutKeys\(\s*["']([^"']+)["']/g;

const srcDir = join(dirname(fileURLToPath(import.meta.url)), "..");

function listSourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listSourceFiles(full));
    } else if (
      entry.isFile() &&
      /\.tsx?$/.test(entry.name) &&
      !entry.name.endsWith(".test.ts") &&
      !entry.name.endsWith(".test.tsx") &&
      full !== fileURLToPath(import.meta.url)
    ) {
      files.push(full);
    }
  }
  return files;
}

describe("shortcutKeys call sites stay in the SHORTCUTS table", () => {
  it("found at least one call site to scan", () => {
    const hits = listSourceFiles(srcDir).flatMap((file) => {
      const source = readFileSync(file, "utf-8");
      return [...source.matchAll(CALL_RE)];
    });
    expect(hits.length).toBeGreaterThan(0);
  });

  it("has no call site naming an id outside the table", () => {
    const ids = new Set(SHORTCUTS.map((s) => s.id));
    const offenders: string[] = [];
    for (const file of listSourceFiles(srcDir)) {
      const source = readFileSync(file, "utf-8");
      for (const match of source.matchAll(CALL_RE)) {
        const id = match[1];
        if (id !== undefined && !ids.has(id)) {
          offenders.push(`${file}: shortcutKeys("${id}")`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
