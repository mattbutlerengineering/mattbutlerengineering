import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const APPS_DIR = resolve(ROOT, "apps");

const START = "<!-- shared-fonts:start -->";
const END = "<!-- shared-fonts:end -->";

/**
 * Every app HTML entry point must carry the shared web-font block so cross-app
 * chrome (GlobalNav, Footer) renders in the same web fonts on every route
 * (#4330, #12884). Apps are discovered, not listed, as in
 * app-html-inline-handlers.test.mjs.
 */
function appHtmlEntries() {
  return readdirSync(APPS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({ app: entry.name, path: resolve(APPS_DIR, entry.name, "index.html") }))
    .filter((entry) => existsSync(entry.path))
    .map((entry) => ({ ...entry, html: readFileSync(entry.path, "utf8") }));
}

function block(html) {
  const start = html.indexOf(START);
  const end = html.indexOf(END);
  if (start === -1 || end === -1 || end < start) return null;
  return html.slice(start + START.length, end);
}

describe("shared web-font block in app index.html files", () => {
  const entries = appHtmlEntries();

  it("discovers every app HTML entry including gen", () => {
    expect(entries.length).toBeGreaterThanOrEqual(4);
    expect(entries.map((e) => e.app)).toContain("gen");
  });

  it.each(entries.map((e) => [e.app, e]))("%s wraps the block in both markers", (_app, entry) => {
    expect(entry.html, `${entry.path} is missing ${START}`).toContain(START);
    expect(entry.html, `${entry.path} is missing ${END}`).toContain(END);
  });

  it("has identical text between the markers in every app", () => {
    const blocks = entries.map((e) => ({ app: e.app, text: block(e.html) }));
    const [first, ...rest] = blocks;
    for (const other of rest) {
      expect(
        other.text,
        `apps/${other.app}/index.html font block differs from apps/${first.app}/index.html`
      ).toBe(first.text);
    }
  });

  it.each(entries.map((e) => [e.app, e]))(
    "%s preload href equals its noscript stylesheet href",
    (_app, entry) => {
      const text = block(entry.html) ?? "";
      const preload = /rel="preload"[\s\S]*?href="([^"]+)"/.exec(text)?.[1];
      const noscript = /<noscript>[\s\S]*?href="([^"]+)"[\s\S]*?<\/noscript>/.exec(text)?.[1];
      expect(preload, `${entry.path} has no preload href`).toBeTruthy();
      expect(noscript, `${entry.path} has no noscript href`).toBe(preload);
    }
  );
});
