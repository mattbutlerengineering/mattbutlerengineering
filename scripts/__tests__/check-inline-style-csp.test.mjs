import { describe, it, expect } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  auditInlineStyles,
  findStyleAttributes,
  findUnnoncedStyleTags,
} from "../check-inline-style-csp.mjs";

describe("findStyleAttributes", () => {
  it("flags a style attribute and ignores a class", () => {
    expect(findStyleAttributes('<div style="padding: 2rem">')).toBe(true);
    expect(findStyleAttributes('<div class="noscript-fallback">')).toBe(false);
  });
});

describe("findUnnoncedStyleTags", () => {
  it("flags a bare <style> and allows a nonce", () => {
    expect(findUnnoncedStyleTags("<style>body{}</style>")).toEqual(["<style>"]);
    expect(findUnnoncedStyleTags('<style nonce="abc">body{}</style>')).toEqual([]);
    expect(findUnnoncedStyleTags('<style nonce="${nonce}">body{}</style>')).toEqual([]);
  });
});

describe("auditInlineStyles", () => {
  it("fails when an app shell still has a style attribute", () => {
    const root = mkdtempSync(join(tmpdir(), "inline-style-csp-"));
    mkdirSync(join(root, "apps/demo"), { recursive: true });
    mkdirSync(join(root, "infrastructure/worker"), { recursive: true });
    writeFileSync(join(root, "apps/demo/index.html"), '<div style="color:red"></div>');
    writeFileSync(
      join(root, "infrastructure/worker/csp.js"),
      `"style-src": \`'nonce-\${nonce}' 'self'\``
    );
    writeFileSync(
      join(root, "infrastructure/worker/error-page.js"),
      '<style nonce="${nonce}">body{}</style>'
    );
    const findings = auditInlineStyles(root);
    expect(findings.some((f) => f.includes("style="))).toBe(true);
  });

  it("passes a clean tree", () => {
    const root = mkdtempSync(join(tmpdir(), "inline-style-csp-"));
    mkdirSync(join(root, "apps/demo"), { recursive: true });
    mkdirSync(join(root, "infrastructure/worker"), { recursive: true });
    writeFileSync(join(root, "apps/demo/index.html"), '<div class="noscript-fallback"></div>');
    writeFileSync(
      join(root, "infrastructure/worker/csp.js"),
      `"style-src": \`'nonce-\${nonce}' 'self' https://fonts.googleapis.com\``
    );
    writeFileSync(
      join(root, "infrastructure/worker/error-page.js"),
      '<style nonce="${nonce}">body{}</style>'
    );
    expect(auditInlineStyles(root)).toEqual([]);
  });
});
