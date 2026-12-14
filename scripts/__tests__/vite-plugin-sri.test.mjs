import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addIntegrity, sriPlugin } from "../vite-plugin-sri.mjs";

const sha384 = (data) => `sha384-${createHash("sha384").update(data).digest("base64")}`;

const files = {
  "assets/index-abc.js": "console.log(1)",
  "assets/vendor-def.js": "var v=2",
  "assets/index-ghi.css": "a{color:red}",
};
const bundle = (name) => files[name];

describe("addIntegrity", () => {
  it("adds integrity and crossorigin to same-origin script, modulepreload and stylesheet tags", () => {
    const html = [
      '<script type="module" crossorigin src="/hospitality/assets/index-abc.js"></script>',
      '<link rel="modulepreload" crossorigin href="/hospitality/assets/vendor-def.js">',
      '<link rel="stylesheet" crossorigin href="/hospitality/assets/index-ghi.css">',
    ].join("\n");
    const out = addIntegrity(html, bundle, "/hospitality/");
    expect(out).toContain(`integrity="${sha384("console.log(1)")}"`);
    expect(out).toContain(`integrity="${sha384("var v=2")}"`);
    expect(out).toContain(`integrity="${sha384("a{color:red}")}"`);
    expect((out.match(/crossorigin/g) ?? []).length).toBe(3);
  });

  it("adds crossorigin when missing and does not duplicate it", () => {
    const out = addIntegrity('<script src="/assets/index-abc.js"></script>', bundle, "/");
    expect(out).toMatch(/crossorigin/);
    expect((out.match(/crossorigin/g) ?? []).length).toBe(1);
  });

  it("leaves external, inline and unknown-asset tags alone", () => {
    const html = [
      '<script src="https://cdn.example.com/x.js"></script>',
      "<script>var a=1</script>",
      '<link rel="stylesheet" href="https://fonts.googleapis.com/css?family=X">',
      '<script src="/assets/unknown.js"></script>',
      '<link rel="icon" href="/assets/index-ghi.css">',
    ].join("\n");
    expect(addIntegrity(html, bundle, "/")).toBe(html);
  });

  it("is idempotent", () => {
    const once = addIntegrity('<script src="/assets/index-abc.js"></script>', bundle, "/");
    expect(addIntegrity(once, bundle, "/")).toBe(once);
  });
});

describe("sriPlugin", () => {
  it("rewrites built HTML on disk after the bundle is written", () => {
    const root = mkdtempSync(join(tmpdir(), "sri-"));
    const out = join(root, "dist");
    mkdirSync(join(out, "assets"), { recursive: true });
    for (const [name, data] of Object.entries(files)) writeFileSync(join(out, name), data);
    writeFileSync(
      join(out, "index.html"),
      '<script type="module" src="/app/assets/index-abc.js"></script>'
    );
    const p = sriPlugin();
    expect(p.apply).toBe("build");
    p.configResolved({ base: "/app/", root, build: { outDir: "dist" } });
    p.closeBundle.handler();
    expect(readFileSync(join(out, "index.html"), "utf8")).toContain(
      `integrity="${sha384("console.log(1)")}"`
    );
  });
});
