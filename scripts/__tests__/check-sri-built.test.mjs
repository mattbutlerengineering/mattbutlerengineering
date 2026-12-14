import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addIntegrity } from "../vite-plugin-sri.mjs";
import { findSriProblems, checkBuiltApp, SRI_APPS } from "../check-sri-built.mjs";

const sha384 = (data) => `sha384-${createHash("sha384").update(data).digest("base64")}`;
const files = { "assets/index-abc.js": "console.log(1)", "assets/index-ghi.css": "a{color:red}" };
const lookup = (name) => files[name];
const html =
  '<script type="module" crossorigin src="/app/assets/index-abc.js"></script>\n' +
  '<link rel="stylesheet" crossorigin href="/app/assets/index-ghi.css">';

describe("findSriProblems", () => {
  it("passes when the plugin has rewritten the HTML", () => {
    expect(findSriProblems(addIntegrity(html, lookup, "/app/"), lookup, "/app/")).toEqual([]);
  });

  it("flags every eligible asset when the plugin never ran", () => {
    const problems = findSriProblems(html, lookup, "/app/");
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/missing integrity.*assets\/index-abc\.js/);
  });

  it("flags a hash that does not match the bytes on disk", () => {
    const wrong = html.replace("<script", `<script integrity="${sha384("other")}"`);
    const problems = findSriProblems(wrong, lookup, "/app/");
    expect(problems.some((p) => /wrong hash.*assets\/index-abc\.js/.test(p))).toBe(true);
  });

  it("ignores external URLs, inline scripts and files the bundle did not emit", () => {
    const other =
      '<script src="https://cdn.example.com/x.js"></script><script>1</script>' +
      '<script src="/app/public-copy.js"></script>';
    expect(findSriProblems(other, lookup, "/app/")).toEqual([]);
  });
});

describe("checkBuiltApp", () => {
  const make = (body) => {
    const dir = mkdtempSync(join(tmpdir(), "sri-"));
    mkdirSync(join(dir, "assets"));
    writeFileSync(join(dir, "assets/index-abc.js"), "console.log(1)");
    writeFileSync(join(dir, "index.html"), body);
    return dir;
  };

  it("reports problems per HTML file in the dist dir", () => {
    const dir = make('<script src="/app/assets/index-abc.js"></script>');
    expect(checkBuiltApp(dir, "/app/")).toHaveLength(1);
  });

  it("is clean for a hashed build", () => {
    const body = addIntegrity('<script src="/app/assets/index-abc.js"></script>', lookup, "/app/");
    expect(checkBuiltApp(make(body), "/app/")).toEqual([]);
  });
});

describe("SRI_APPS", () => {
  it("covers every app whose vite config uses sriPlugin", () => {
    expect(SRI_APPS.map((a) => a.app).sort()).toEqual([
      "gen",
      "hospitality",
      "marketing",
      "rialto-web",
    ]);
  });
});
