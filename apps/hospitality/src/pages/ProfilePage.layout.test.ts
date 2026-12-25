import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it, expect } from "vitest";

/**
 * In CSS Overflow Level 3, `overflow: hidden` creates a programmatic scroll container.
 * When a `grid-template-rows: 0fr -> 1fr` panel wraps a direct child with `overflow: hidden`,
 * `scrollIntoViewIfNeeded()` scrolls that child internally mid-transition; as the panel grows,
 * the browser clamps its `scrollTop` downward and shifts controls (such as "Save Changes")
 * out from under an in-flight click (#13861). Using `overflow: clip` with `min-block-size: 0`
 * keeps the collapse/reveal animation without creating a scroll container.
 */
const SRC_DIR = resolve(import.meta.dirname, "..");
const PROFILE_CSS_PATH = resolve(import.meta.dirname, "ProfilePage.module.css");

function listCssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) return listCssFiles(fullPath);
    return entry.name.endsWith(".css") ? [fullPath] : [];
  });
}

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function extractRules(css: string): Array<{ selector: string; body: string }> {
  const cleaned = stripCssComments(css);
  const rules: Array<{ selector: string; body: string }> = [];
  const rulePattern = /([^{}]+)\{([^{}]*)\}/g;
  for (const match of cleaned.matchAll(rulePattern)) {
    const selector = match[1]?.trim() ?? "";
    const body = match[2]?.trim() ?? "";
    if (selector && !selector.startsWith("@")) {
      rules.push({ selector, body });
    }
  }
  return rules;
}

describe("ProfilePage edit panel reveal", () => {
  const css = readFileSync(PROFILE_CSS_PATH, "utf8");
  const rules = extractRules(css);
  const childRule = rules.find((rule) => rule.selector === ".editPanel > *");

  it("clips .editPanel > * without creating a programmatic scroll container", () => {
    expect(childRule, "expected a `.editPanel > *` rule in ProfilePage.module.css").toBeDefined();
    expect(childRule!.body).toMatch(/\boverflow\s*:\s*clip\b/);
    expect(childRule!.body).not.toMatch(/\boverflow(?:-[xy]|-block|-inline)?\s*:\s*hidden\b/);
  });

  it("resets min-block-size (or min-height) to 0 so the 0fr track collapses", () => {
    expect(childRule, "expected a `.editPanel > *` rule in ProfilePage.module.css").toBeDefined();
    expect(childRule!.body).toMatch(
      /\bmin-(?:block-size|height)\s*:\s*0(?:px|rem|em|%)?\s*(?:;|$)/
    );
  });

  // #13878: `clip`, unlike `hidden`, keeps the automatic minimum on both axes, so a
  // long translated button label would widen the card past its panel.
  it("resets min-inline-size to 0 so translated content cannot widen the panel", () => {
    expect(childRule!.body).toMatch(/\bmin-(?:inline-size|width)\s*:\s*0\s*(?:;|$)/);
  });
});

describe("collapsing 0fr grid panels across apps/hospitality/src", () => {
  const cssFiles = listCssFiles(SRC_DIR);

  it("finds hospitality CSS files to check", () => {
    expect(cssFiles.length).toBeGreaterThan(0);
  });

  it("never pairs grid-template-rows: 0fr with overflow: hidden on a direct child", () => {
    const violations: string[] = [];

    for (const file of cssFiles) {
      const rules = extractRules(readFileSync(file, "utf8"));
      const collapsingSelectors = new Set<string>();

      for (const rule of rules) {
        if (/\bgrid-template-rows\s*:\s*0fr\b/.test(rule.body)) {
          for (const sel of rule.selector.split(",")) {
            const trimmed = sel.trim();
            if (trimmed) collapsingSelectors.add(trimmed);
          }
        }
      }

      if (collapsingSelectors.size === 0) continue;

      for (const rule of rules) {
        for (const sel of rule.selector.split(",")) {
          const trimmed = sel.trim();
          const match = /^(.+?)\s*>\s*\*$/.exec(trimmed);
          if (!match) continue;
          const parentSelector = match[1]?.trim() ?? "";
          if (!collapsingSelectors.has(parentSelector)) continue;

          if (/\boverflow(?:-[xy]|-block|-inline)?\s*:\s*hidden\b/.test(rule.body)) {
            violations.push(`${relative(SRC_DIR, file)}: ${trimmed} uses overflow: hidden`);
          }
          if (!/\boverflow\s*:\s*clip\b/.test(rule.body)) {
            violations.push(`${relative(SRC_DIR, file)}: ${trimmed} must use overflow: clip`);
          }
          if (!/\bmin-(?:block-size|height)\s*:\s*0(?:px|rem|em|%)?\s*(?:;|$)/.test(rule.body)) {
            violations.push(
              `${relative(SRC_DIR, file)}: ${trimmed} must set min-block-size: 0 or min-height: 0`
            );
          }
          // #13878: `clip` keeps the automatic minimum on both axes, not just the
          // block axis, so a collapsing panel also needs its inline-axis minimum
          // reset or translated content can widen it past the panel.
          if (!/\bmin-(?:inline-size|width)\s*:\s*0(?:px|rem|em|%)?\s*(?:;|$)/.test(rule.body)) {
            violations.push(
              `${relative(SRC_DIR, file)}: ${trimmed} must set min-inline-size: 0 or min-width: 0`
            );
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
