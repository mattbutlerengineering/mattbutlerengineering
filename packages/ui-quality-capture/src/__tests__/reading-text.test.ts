// @vitest-environment jsdom
import type { Page } from "@playwright/test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readingTextProblems } from "../reading-text.js";

const LONG = "A sentence a guest would read. ".repeat(4);
// The probe runs inside the page, so here the test's own document stands in for it.
const page = {
  evaluate: async (probe: (ignored: string) => unknown, ignored: string) => probe(ignored),
} as unknown as Page;

/** Ten pixels to a character, so 650px is 65 characters. */
const draw = (html: string) => {
  document.body.innerHTML = `<main>${html}</main>`;
};

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 20));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    measureText: () => ({ width: 10 }),
  } as unknown as CanvasRenderingContext2D);
});

describe("readingTextProblems", () => {
  it("finds nothing wrong with 16px text in 65-character lines under a larger title", async () => {
    draw(
      `<h1 style="font-size: 32px">Title</h1><h2 style="font-size: 24px">Part</h2>
       <p style="font-size: 16px; width: 650px">${LONG}<a style="text-decoration-line: underline">more</a></p>`
    );
    expect(await readingTextProblems(page)).toEqual({
      measured: 1,
      small: [],
      wide: [],
      links: [],
      headings: [],
    });
  });

  it("reports small text, wide lines, unmarked links and a heading as large as the title", async () => {
    draw(
      `<h1 style="font-size: 24px">Title</h1><h2 style="font-size: 24px">Part</h2>
       <p style="font-size: 13px; width: 900px">${LONG}<a style="text-decoration-line: none">more</a></p>`
    );
    const found = await readingTextProblems(page);
    expect(found.small).toEqual([expect.stringMatching(/^13px: A sentence/)]);
    expect(found.wide).toEqual([expect.stringMatching(/^90ch: A sentence/)]);
    expect(found.links).toEqual(["more"]);
    expect(found.headings).toEqual(["24px against 24px: Part"]);
  });

  it("leaves out labels, data and ignored parts, and says it measured nothing", async () => {
    const wrong = `<p style="font-size: 12px; width: 900px">${LONG}</p>`;
    draw(
      `<p style="font-size: 12px; width: 900px">Short label</p><p><a>A link by itself</a></p>
       <figure>${wrong}</figure><div role="listitem">${wrong}</div><div class="demo">${wrong}</div>`
    );
    expect(await readingTextProblems(page, ".demo")).toEqual({
      measured: 0,
      small: [],
      wide: [],
      links: [],
      headings: [],
    });
  });
});
