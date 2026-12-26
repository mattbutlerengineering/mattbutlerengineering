import { fileURLToPath } from "node:url";
import { getFileInfo } from "prettier";
import { describe, it, expect } from "vitest";
import {
  DESIGNS_DIR,
  DESIGN_SLUGS_PATH,
  SITEMAP_PATH,
  checkDesignDocs,
  hashSource,
  renderDesignSlugs,
} from "../design-docs.mjs";

const SOURCE = "docs/features/x/architecture.md";
const SOURCE_TEXT = "# Architecture\n\nTables.\n";

const BODY = ["Problem", "Approach", "Decisions", "Acceptance criteria"]
  .map((heading) => `## ${heading}\n\nText.\n`)
  .join("\n");
const doc = (front, body = BODY) => `---\ntitle: T\nsummary: S\n${front}\n---\n\n${body}`;
const sitemapFor = (slugs) =>
  slugs.map((s) => `<loc>https://mattbutlerengineering.com/designs/${s}</loc>`).join("\n");

/** In-memory repo: `designs` maps file name to content. */
function repo(designs, overrides = {}) {
  const slugs = Object.keys(designs)
    .filter((name) => name !== "README.md")
    .map((name) => name.replace(/\.md$/, ""));
  const files = {
    [SOURCE]: SOURCE_TEXT,
    [DESIGN_SLUGS_PATH]: renderDesignSlugs(slugs),
    [SITEMAP_PATH]: sitemapFor(slugs),
    ...Object.fromEntries(Object.entries(designs).map(([k, v]) => [`${DESIGNS_DIR}/${k}`, v])),
    ...overrides,
  };
  return {
    listDesigns: () => Object.keys(designs),
    readFile: (path) => files[path] ?? null,
  };
}

const fresh = doc(`source: ${SOURCE}\nsource-sha256: ${hashSource(SOURCE_TEXT)}`);

describe("checkDesignDocs", () => {
  it("passes an empty folder holding only its README", () => {
    expect(checkDesignDocs(repo({ "README.md": "# Designs" }))).toEqual([]);
  });

  it("passes a readable design whose source is unchanged", () => {
    expect(checkDesignDocs(repo({ "x.md": fresh }))).toEqual([]);
  });

  it("fails when the source changed and the readable file did not", () => {
    const errors = checkDesignDocs(repo({ "x.md": fresh }, { [SOURCE]: `${SOURCE_TEXT}More.\n` }));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("x.md");
    expect(errors[0]).toContain(SOURCE);
    expect(errors[0]).toContain(hashSource(`${SOURCE_TEXT}More.\n`));
  });

  it("ignores line-ending differences in the source", () => {
    const io = repo({ "x.md": fresh }, { [SOURCE]: SOURCE_TEXT.replace(/\n/g, "\r\n") });
    expect(checkDesignDocs(io)).toEqual([]);
  });

  it("does not check a source outside this repo", () => {
    expect(checkDesignDocs(repo({ "x.md": doc("origin: skills repo") }))).toEqual([]);
  });

  it.each([
    ["a missing source file", doc(`source: docs/gone/architecture.md\nsource-sha256: a`), /gone/],
    ["a source without a hash", doc(`source: ${SOURCE}`), /source-sha256/],
    ["a source that leaves the repo", doc("source: ../architecture.md\nsource-sha256: a"), /repo/],
    ["a source that is not architecture.md", doc("source: README.md\nsource-sha256: a"), /arch/],
    ["neither source nor origin", doc("other: 1"), /origin/],
    ["both source and origin", doc(`origin: o\nsource: ${SOURCE}`), /origin/],
    ["no frontmatter", BODY, /frontmatter/],
    ["a missing section", doc("origin: o", "## Problem\n\nx\n"), /Approach/],
  ])("fails a design with %s", (_name, content, message) => {
    expect(checkDesignDocs(repo({ "x.md": content })).join("\n")).toMatch(message);
  });

  it("fails a file name that is not a URL slug", () => {
    expect(checkDesignDocs(repo({ "My Design.md": doc("origin: o") })).join("\n")).toMatch(/name/);
  });

  it("fails when the edge router slug list or the sitemap was not regenerated", () => {
    const io = repo(
      { "x.md": doc("origin: o") },
      { [DESIGN_SLUGS_PATH]: renderDesignSlugs([]), [SITEMAP_PATH]: "" }
    );
    const errors = checkDesignDocs(io).join("\n");
    expect(errors).toContain(DESIGN_SLUGS_PATH);
    expect(errors).toContain(SITEMAP_PATH);
  });

  it("fails a sitemap that still lists a removed design", () => {
    const io = repo({}, { [SITEMAP_PATH]: sitemapFor(["removed"]) });
    expect(checkDesignDocs(io).join("\n")).toContain("removed");
  });
});

describe("the generated slug list", () => {
  // Prettier would collapse a short list onto one line, and `check` compares exact bytes.
  it("is left alone by the pre-commit formatter", async () => {
    const root = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
    const info = await getFileInfo(root(DESIGN_SLUGS_PATH), {
      ignorePath: root(".prettierignore"),
    });
    expect(info.ignored).toBe(true);
  });
});
