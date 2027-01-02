#!/usr/bin/env node
/**
 * generate-sitemap.mjs — derives apps/marketing/public/sitemap.xml from the
 * route inventory (scripts/ui-quality/routes.mjs) instead of a hand-edited file.
 *
 *   marketing  → every public `page` route of apps/marketing/src/App.tsx
 *   rialto-web → "/", PAGE_REGISTRY routes, and /privacy, served under /rialto/
 *   hospitality, gen, /rialto/demos/ → fixed entries
 *
 * Left out: redirects, auth-gated hospitality routes, noindex visual-test
 * harnesses, and rialto demo leaves (full-page samples linked from /demos/).
 * /rialto/privacy is included: it is public, indexable, and linked from the
 * cookie banner and signup form.
 *
 * lastmod is the calendar day of the last commit that touched the page's
 * content files. Uncommitted edits use today's UTC date so a same-day commit
 * matches CI. Shipped stories use lastMergedAt from the snapshot.
 * CI's Test job checks out a shallow clone, so lastmod there is read back
 * from the committed sitemap instead of truncated git history.
 *
 * Usage: node scripts/generate-sitemap.mjs [generate|check]
 */

import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRepoIo as createDesignIo, publishedDesignSlugs } from "./design-docs.mjs";
import { RIALTO_WEB_REGISTRY, createRepoIo, extractApp } from "./ui-quality/routes.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const SITEMAP_PATH = "apps/marketing/public/sitemap.xml";
export const SHIPPED_FEATURES_PATH = "apps/marketing/src/data/shipped-features.json";
const DESIGNS_DIR = "apps/marketing/src/content/designs";
const ORIGIN = "https://mattbutlerengineering.com";
const ROUTER_FILES = new Set([
  "apps/marketing/src/App.tsx",
  "apps/rialto-web/src/routes.tsx",
  RIALTO_WEB_REGISTRY,
]);
const RIALTO_NOINDEX = new Set(["visual-test", "demos/visual-test"]);
const CONTENT_EXTRAS = {
  "/": ["apps/marketing/index.html"],
  "/shipped": [SHIPPED_FEATURES_PATH],
  "/work/chat-fills-forms": ["apps/marketing/src/data/case-studies/chat-fills-forms.ts"],
};

const isStaticPage = (row) => row.kind === "page" && !/[:*]/.test(row.route);
const toPath = (route) => (route === "/" ? "/" : `/${route}`);
const utcToday = () => new Date().toISOString().slice(0, 10);
/** Calendar day of a W3C timestamp, keeping the timestamp's own offset. */
const calendarDay = (iso) => iso.slice(0, 10);

function isRialtoSitemapPage(row) {
  if (!isStaticPage(row) || RIALTO_NOINDEX.has(row.route) || row.route.startsWith("demos/")) {
    return false;
  }
  return (
    row.route === "/" || row.route === "privacy" || row.source_files.includes(RIALTO_WEB_REGISTRY)
  );
}

function contentFiles(sourceFiles = []) {
  return sourceFiles.filter((file) => !ROUTER_FILES.has(file));
}

/** Absolute site paths (sorted, unique) with their priority and source files. */
export function collectEntries(marketingRows, rialtoRows, storySlugs = [], designSlugs = []) {
  const marketing = marketingRows.filter(isStaticPage).map((r) => ({
    path: toPath(r.route),
    priority: r.route === "/" ? "1.0" : "0.6",
    sourceFiles: [...contentFiles(r.source_files), ...(CONTENT_EXTRAS[toPath(r.route)] ?? [])],
  }));
  const rialto = rialtoRows.filter(isRialtoSitemapPage).map((r) => ({
    path: r.route === "/" ? "/rialto/" : `/rialto${toPath(r.route)}`,
    priority: r.route === "/" ? "0.8" : "0.6",
    sourceFiles: contentFiles(r.source_files),
  }));
  // Separate apps / demo index: not derivable from the route inventory.
  const fixed = [
    {
      path: "/gen/",
      priority: "0.8",
      sourceFiles: ["apps/gen/src/pages/PlaygroundPage.tsx"],
    },
    {
      path: "/hospitality",
      priority: "0.8",
      sourceFiles: ["apps/hospitality/index.html"],
    },
    {
      path: "/rialto/demos/",
      priority: "0.6",
      sourceFiles: ["apps/rialto-web/src/pages/DemosIndexPage.tsx"],
    },
  ];
  // `/shipped/:slug` is dynamic, so the route inventory skips it: one URL per story.
  const stories = storySlugs.map((slug) => ({
    path: `/shipped/${slug}`,
    priority: "0.5",
    sourceFiles: [SHIPPED_FEATURES_PATH],
  }));
  // `/designs/:slug` too: one URL per published design (#13964).
  const designs = designSlugs.map((slug) => ({
    path: `/designs/${slug}`,
    priority: "0.5",
    sourceFiles: [`${DESIGNS_DIR}/${slug}.md`],
  }));
  const all = [...marketing, ...rialto, ...fixed, ...stories, ...designs];
  return [...new Map(all.map((e) => [e.path, e])).values()].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0
  );
}

export function renderSitemap(entries) {
  const urls = entries.map((e) => {
    if (!e.lastmod) throw new Error(`sitemap entry ${e.path} is missing lastmod`);
    return `  <url>\n    <loc>${ORIGIN}${e.path}</loc>\n    <lastmod>${e.lastmod}</lastmod>\n    <priority>${e.priority}</priority>\n  </url>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    "</urlset>",
    "",
  ].join("\n");
}

function readSnapshot() {
  return JSON.parse(readFileSync(resolve(ROOT, SHIPPED_FEATURES_PATH), "utf8"));
}

function git(args) {
  return spawnSync("git", args, {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
}

let shallowClone;
function isShallowClone() {
  shallowClone ??= git(["rev-parse", "--is-shallow-repository"]).stdout.trim() === "true";
  return shallowClone;
}

function committedLastmods() {
  const xml = readFileSync(resolve(ROOT, SITEMAP_PATH), "utf8");
  return new Map(
    [...xml.matchAll(/<loc>([^<]+)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>/g)].map((match) => [
      new URL(match[1]).pathname,
      match[2],
    ])
  );
}

let gitDatesCache;
function gitDates() {
  if (gitDatesCache) return gitDatesCache;
  // --name-only --no-renames reads trees only, so a blobless CI clone stays blob-free.
  const result = git([
    "log",
    "--format=%cI",
    "--name-only",
    "--no-renames",
    "--diff-filter=ACDMRT",
  ]);
  if (result.status !== 0) {
    throw new Error(`git log failed: ${result.stderr || result.stdout}`);
  }
  const dates = new Map();
  let current = null;
  for (const line of result.stdout.split("\n")) {
    if (!line) continue;
    if (/^\d{4}-\d{2}-\d{2}T/.test(line)) {
      current = calendarDay(line);
      continue;
    }
    if (current && !dates.has(line)) dates.set(line, current);
  }
  gitDatesCache = dates;
  return dates;
}

function filesAreDirty(files) {
  if (files.length === 0) return false;
  const result = git(["status", "--porcelain", "--", ...files]);
  return Boolean(result.stdout.trim());
}

function lastmodForFiles(files, path, committed) {
  if (isShallowClone()) return committed.get(path) ?? utcToday();
  const unique = [...new Set(files)];
  if (unique.length === 0) return utcToday();
  if (filesAreDirty(unique)) return utcToday();
  const dates = unique.map((file) => gitDates().get(file)).filter(Boolean);
  if (dates.length === 0) {
    throw new Error(`no git history for sitemap sources: ${unique.join(", ")}`);
  }
  return dates.sort().at(-1);
}

function storyLastmodBySlug(snapshot) {
  return new Map(
    snapshot.features.map((feature) => [
      feature.slug,
      calendarDay(feature.lastMergedAt ?? snapshot.generatedAt),
    ])
  );
}

export function buildSitemap(io) {
  const snapshot = readSnapshot();
  const storyLastmod = storyLastmodBySlug(snapshot);
  const committed = committedLastmods();
  const entries = collectEntries(
    extractApp("marketing", io),
    extractApp("rialto-web", io),
    snapshot.features.map((feature) => feature.slug),
    publishedDesignSlugs(createDesignIo(ROOT))
  ).map((entry) => {
    const story = /^\/shipped\/(.+)$/.exec(entry.path);
    const lastmod = story
      ? storyLastmod.get(story[1])
      : lastmodForFiles(entry.sourceFiles, entry.path, committed);
    return { path: entry.path, priority: entry.priority, lastmod };
  });
  return renderSitemap(entries);
}

function main(argv) {
  const mode = argv[0] ?? "generate";
  const out = resolve(ROOT, SITEMAP_PATH);
  const next = buildSitemap(createRepoIo(ROOT));
  if (mode === "check") {
    if (readFileSync(out, "utf8") !== next) {
      console.error(`${SITEMAP_PATH} is stale — run: node scripts/generate-sitemap.mjs`);
      return 1;
    }
    return 0;
  }
  if (mode !== "generate") {
    console.error("usage: generate-sitemap.mjs [generate|check]");
    return 2;
  }
  writeFileSync(out, next);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
