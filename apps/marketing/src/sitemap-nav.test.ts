// @vitest-environment node
import { readFileSync } from "node:fs";
import { siteFooterColumns } from "@mbe/site-nav";
import { describe, expect, it } from "vitest";

const SITE_ORIGIN = "https://mattbutlerengineering.com";

/** Pages under `/rialto/`, `/shipped/` and `/designs/` are reached from their index pages. */
const SECTION_DETAIL = /^\/(rialto|shipped|designs)\/./;

/** Reached from the header or from page content rather than the footer. */
const LINKED_ELSEWHERE = new Set(["/", "/work/chat-fills-forms"]);

const withoutTrailingSlash = (path: string) => path.replace(/(.)\/$/, "$1");

describe("sitemap pages are reachable from site navigation (#14124)", () => {
  it("gives every top-level sitemap page a footer link", () => {
    const sitemap = readFileSync(new URL("../public/sitemap.xml", import.meta.url), "utf8");
    const pages = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)]
      .map(([, loc]) => withoutTrailingSlash(loc!.slice(SITE_ORIGIN.length)))
      .filter((path) => !SECTION_DETAIL.test(path) && !LINKED_ELSEWHERE.has(path));
    const linked = new Set(
      siteFooterColumns().flatMap((column) =>
        column.links.map((link) => withoutTrailingSlash(link.href))
      )
    );

    expect(pages).toContain("/designs");
    expect(pages.filter((path) => !linked.has(path))).toEqual([]);
  });
});
