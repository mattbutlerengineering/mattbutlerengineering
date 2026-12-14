import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * Subresource Integrity for built HTML (#12105).
 *
 * Adds `integrity="sha384-…"` and `crossorigin` to every same-origin
 * `<script src>`, `<link rel=stylesheet>` and `<link rel=modulepreload>` whose
 * target is an emitted Rollup chunk or asset. External URLs, inline scripts
 * and files the bundle did not emit (public/ copies) are left alone.
 *
 * Known gaps: dynamic `import()` chunks are fetched by JS, not HTML, so they
 * carry no integrity attribute. Cloudflare minify/Rocket Loader rewrite bytes
 * and would break the hash; Workers static assets serve the bytes unchanged.
 */

export const TAG_RE = /<(script|link)\b([^>]*)>/gi;

export const hashOf = (data) => `sha384-${createHash("sha384").update(data).digest("base64")}`;

export const attr = (attrs, name) => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(attrs);
  return m ? (m[1] ?? m[2]) : undefined;
};

export const eligible = (tag, attrs) => {
  if (tag === "script") return true;
  const rel = (attr(attrs, "rel") ?? "").toLowerCase().split(/\s+/);
  return rel.includes("stylesheet") || rel.includes("modulepreload");
};

export function addIntegrity(html, lookup, base = "/") {
  return html.replace(TAG_RE, (whole, tag, attrs) => {
    const t = tag.toLowerCase();
    if (!eligible(t, attrs)) return whole;
    if (/(?:^|\s)integrity\s*=/i.test(attrs)) return whole;
    const url = attr(attrs, t === "script" ? "src" : "href");
    if (url === undefined || !url.startsWith(base)) return whole;
    const data = lookup(url.slice(base.length).split(/[?#]/)[0]);
    if (data === undefined) return whole;
    const cors = /(?:^|\s)crossorigin(?:\s|=|\/|$)/i.test(attrs) ? "" : " crossorigin";
    return whole.replace(/\s*\/?>$/, (end) => `${cors} integrity="${hashOf(data)}"${end}`);
  });
}

export const htmlFiles = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? htmlFiles(join(dir, e.name))
      : e.name.endsWith(".html")
        ? [join(dir, e.name)]
        : []
  );

/**
 * Hashes the bytes on disk after every other plugin (Rollup's sourceMappingURL
 * footer, Sentry debug ids, per-route HTML copies) has finished, so the hash
 * matches what Workers static assets serve.
 */
export function sriPlugin() {
  let base = "/";
  let outDir = "dist";
  return {
    name: "mbe-sri",
    apply: "build",
    enforce: "post",
    configResolved(config) {
      base = config.base ?? "/";
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle: {
      order: "post",
      handler() {
        if (!existsSync(outDir)) return;
        const lookup = (name) => {
          const file = join(outDir, name);
          return existsSync(file) ? readFileSync(file) : undefined;
        };
        for (const file of htmlFiles(outDir)) {
          const html = readFileSync(file, "utf8");
          const next = addIntegrity(html, lookup, base);
          if (next !== html) writeFileSync(file, next);
        }
      },
    },
  };
}
