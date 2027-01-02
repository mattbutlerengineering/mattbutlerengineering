import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { RIALTO_WEB_REGISTRY, createRepoIo, extractApp } from "../ui-quality/routes.mjs";
import {
  SHIPPED_FEATURES_PATH,
  SITEMAP_PATH,
  buildSitemap,
  collectEntries,
  renderSitemap,
} from "../generate-sitemap.mjs";
import { FAMILIES } from "../regen-manifest.mjs";
import { withTurboProbeLock } from "../lib/turbo-probe-lock.mjs";
import { publishedDesignSlugs, createRepoIo as createDesignIo } from "../design-docs.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const LASTMOD = /^\d{4}-\d{2}-\d{2}$/;
const RIALTO_NOINDEX = new Set(["visual-test", "demos/visual-test"]);

const page = (route, extra = []) => ({ route, kind: "page", source_files: extra });

function sitemapEntries(xml) {
  return [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map(([, block]) => {
    const loc = /<loc>([^<]+)<\/loc>/.exec(block)?.[1];
    const lastmod = /<lastmod>([^<]+)<\/lastmod>/.exec(block)?.[1];
    return { loc, lastmod, path: loc ? new URL(loc).pathname : "" };
  });
}

function isStaticPublicPage(row) {
  return row.kind === "page" && row.auth === "public" && !/[:*]/.test(row.route);
}

/** Public, indexable URLs the sitemap must list (#15759). */
function publicIndexablePaths(io) {
  const marketing = extractApp("marketing", io)
    .filter(isStaticPublicPage)
    .map((row) => (row.route === "/" ? "/" : `/${row.route}`));
  const rialto = extractApp("rialto-web", io)
    .filter(isStaticPublicPage)
    .filter((row) => !RIALTO_NOINDEX.has(row.route))
    .filter((row) => !row.route.startsWith("demos/"))
    .map((row) => {
      if (row.route === "/") return "/rialto/";
      if (row.route === "demos") return "/rialto/demos/";
      return `/rialto/${row.route}`;
    });
  const stories = JSON.parse(
    readFileSync(resolve(ROOT, SHIPPED_FEATURES_PATH), "utf8")
  ).features.map((feature) => `/shipped/${feature.slug}`);
  const designs = publishedDesignSlugs(createDesignIo(ROOT)).map((slug) => `/designs/${slug}`);
  return [
    ...new Set([...marketing, ...rialto, "/gen/", "/hospitality", ...stories, ...designs]),
  ].sort();
}

describe("collectEntries", () => {
  it("keeps static pages only, sorts, and prefixes rialto routes", () => {
    const entries = collectEntries(
      [page("weekly"), page("/"), page("x/:id"), { route: "rialto/*", kind: "redirect" }],
      [
        page("/"),
        page("components/b", [RIALTO_WEB_REGISTRY]),
        page("demos/login", ["x.tsx"]),
        page("privacy", ["apps/rialto-web/src/pages/PrivacyPage.tsx"]),
        page("visual-test", ["apps/rialto-web/src/pages/visual-test/VisualTest.tsx"]),
      ]
    );
    expect(entries.map((e) => e.path)).toEqual([
      "/",
      "/gen/",
      "/hospitality",
      "/rialto/",
      "/rialto/components/b",
      "/rialto/demos/",
      "/rialto/privacy",
      "/weekly",
    ]);
  });
});

describe("collectEntries shipped stories", () => {
  it("adds one /shipped/<slug> url per story slug, deterministically ordered", () => {
    const entries = collectEntries(
      [page("shipped"), page("shipped/:slug")],
      [],
      ["b-story", "a-story"]
    );
    const paths = entries.map((e) => e.path);
    expect(paths).toContain("/shipped/a-story");
    expect(paths).toContain("/shipped/b-story");
    expect(paths.indexOf("/shipped/a-story")).toBeLessThan(paths.indexOf("/shipped/b-story"));
    expect(paths).not.toContain("/shipped/:slug");
  });
});

describe("collectEntries published designs", () => {
  it("adds one /designs/<name> url per published design", () => {
    const entries = collectEntries([page("designs/:slug")], [], [], ["fixture-design"]);
    const paths = entries.map((e) => e.path);
    expect(paths).toContain("/designs/fixture-design");
    expect(paths).not.toContain("/designs/:slug");
  });

  it("regenerates the sitemap and the edge list when a design is added", () => {
    const added = "apps/marketing/src/content/designs/fixture-design.md";
    for (const id of ["marketing-sitemap", "design-edge-slugs"]) {
      expect(FAMILIES.find((f) => f.id === id)?.changedBy(added), id).not.toBeNull();
    }
  });
});

describe("renderSitemap", () => {
  it("is deterministic and writes lastmod on every URL", () => {
    const entries = [{ path: "/", priority: "1.0", lastmod: "2026-12-24" }];
    const xml = renderSitemap(entries);
    expect(xml).toBe(renderSitemap(entries));
    expect(xml).toContain("<lastmod>2026-12-24</lastmod>");
  });
});

describe("committed sitemap", () => {
  it("matches the generator output", () => {
    const { actual, expected } = withTurboProbeLock(() => ({
      actual: readFileSync(resolve(ROOT, SITEMAP_PATH), "utf8"),
      expected: buildSitemap(createRepoIo(ROOT)),
    }));
    expect(actual).toBe(expected);
  });

  it("includes marketing routes that were previously missing", () => {
    const xml = withTurboProbeLock(() => readFileSync(resolve(ROOT, SITEMAP_PATH), "utf8"));
    for (const p of ["/status", "/acmm", "/ai-health", "/work/chat-fills-forms"]) {
      expect(xml).toContain(`<loc>https://mattbutlerengineering.com${p}</loc>`);
    }
  });

  it("lists every public indexable route and gives each URL a lastmod (#15759)", () => {
    const xml = withTurboProbeLock(() => readFileSync(resolve(ROOT, SITEMAP_PATH), "utf8"));
    const listed = sitemapEntries(xml);
    const listedPaths = listed.map((entry) => entry.path).sort();
    const expected = publicIndexablePaths(createRepoIo(ROOT));

    expect(listedPaths).toEqual(expected);
    expect(listedPaths).toContain("/status");
    expect(listedPaths).toContain("/work/chat-fills-forms");
    expect(listedPaths).toContain("/rialto/privacy");
    const lastmodByPath = Object.fromEntries(listed.map((entry) => [entry.path, entry.lastmod]));
    const shallow =
      execFileSync("git", ["rev-parse", "--is-shallow-repository"], {
        cwd: ROOT,
        encoding: "utf8",
      }).trim() === "true";
    if (!shallow) {
      const gitDay = (file) =>
        execFileSync("git", ["log", "-1", "--format=%cs", "--", file], {
          cwd: ROOT,
          encoding: "utf8",
        }).trim();
      expect(lastmodByPath["/status"]).toBe(gitDay("apps/marketing/src/pages/StatusPage.tsx"));
      expect(lastmodByPath["/work/chat-fills-forms"]).toBe(
        [
          gitDay("apps/marketing/src/pages/WorkChatFillsFormsPage.tsx"),
          gitDay("apps/marketing/src/data/case-studies/chat-fills-forms.ts"),
        ]
          .sort()
          .at(-1)
      );
      expect(lastmodByPath["/rialto/privacy"]).toBe(
        gitDay("apps/rialto-web/src/pages/PrivacyPage.tsx")
      );
    }
    expect(listedPaths).not.toContain("/weekly");
    expect(listedPaths).not.toContain("/rialto/visual-test");
    expect(listedPaths).not.toContain("/rialto/demos/login");
    expect(listedPaths).not.toContain("/hospitality/dashboard");

    const today = new Date().toISOString().slice(0, 10);
    for (const entry of listed) {
      expect(entry.lastmod, entry.path).toMatch(LASTMOD);
      expect(entry.lastmod <= today, entry.path).toBe(true);
    }
  });

  it("lists no noindex visual-test URLs (#15759)", () => {
    const xml = withTurboProbeLock(() => readFileSync(resolve(ROOT, SITEMAP_PATH), "utf8"));
    const paths = sitemapEntries(xml).map((entry) => entry.path);
    expect(paths).not.toContain("/rialto/visual-test");
    expect(paths).not.toContain("/rialto/demos/visual-test");
  });

  it("lists every shipped story from the committed snapshot", () => {
    const xml = withTurboProbeLock(() => readFileSync(resolve(ROOT, SITEMAP_PATH), "utf8"));
    const snapshot = JSON.parse(readFileSync(resolve(ROOT, SHIPPED_FEATURES_PATH), "utf8"));
    expect(snapshot.features.length).toBeGreaterThan(0);
    for (const f of snapshot.features) {
      expect(xml).toContain(`<loc>https://mattbutlerengineering.com/shipped/${f.slug}</loc>`);
    }
  });

  it("is registered as a regen family", () => {
    expect(FAMILIES.find((f) => f.id === "marketing-sitemap")?.outputs).toEqual([SITEMAP_PATH]);
  });

  it("regenerates when the shipped-features snapshot changes", () => {
    const hit = FAMILIES.find((f) => f.id === "marketing-sitemap")?.changedBy(
      SHIPPED_FEATURES_PATH
    );
    expect(hit?.outputs).toEqual([SITEMAP_PATH]);
  });
});
