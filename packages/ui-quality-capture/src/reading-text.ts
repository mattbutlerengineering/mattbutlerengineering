/// <reference lib="dom" />
import type { Page } from "@playwright/test";

export interface ReadingTextProblems {
  /** How many paragraphs were measured. Zero means the page had not drawn, so nothing was checked. */
  readonly measured: number;
  /** Paragraphs under 16px (ADR-106). */
  readonly small: readonly string[];
  /** Paragraphs wider than about 65 characters (ADR-106). */
  readonly wide: readonly string[];
  /** Links in a sentence with no underline (ADR-104). */
  readonly links: readonly string[];
  /** An h2 as large as the page's h1 (ADR-105). */
  readonly headings: readonly string[];
}

/**
 * Measures the reading text of the page that is open. A paragraph counts from 90 characters, so
 * labels and captions do not; tables, figures and list rows hold data, not prose. `ignore` is a
 * selector for what else is not the page's own text, e.g. a component shown as a demo.
 */
export async function readingTextProblems(page: Page, ignore = ""): Promise<ReadingTextProblems> {
  return page.evaluate((ignored) => {
    const LONG = 90;
    // 65ch, with room for rounding and a font's own width of "0".
    const WIDEST = 68;
    const notProse = ["table", "figure", '[role="listitem"]', ignored].filter(Boolean).join(", ");
    const shown = (el: Element) => {
      const box = el.getBoundingClientRect();
      return box.width > 1 && box.height > 1 && getComputedStyle(el).visibility !== "hidden";
    };
    const own = (selector: string) =>
      Array.from(document.querySelectorAll(selector)).filter(
        (el) => shown(el) && !el.closest(notProse)
      );
    const label = (el: Element) => (el.textContent ?? "").trim().slice(0, 50);
    const size = (el: Element) => parseFloat(getComputedStyle(el).fontSize);
    const pen = document.createElement("canvas").getContext("2d");
    const characters = (el: Element) => {
      const style = getComputedStyle(el);
      if (pen) pen.font = style.font;
      return parseFloat(style.width) / (pen?.measureText("0").width ?? 1);
    };

    const paragraphs = own("main p");
    const long = paragraphs.filter((el) => (el.textContent ?? "").trim().length >= LONG);
    const title = Math.max(0, ...own("h1").map(size));
    return {
      measured: long.length,
      small: long.filter((el) => size(el) < 16).map((el) => `${size(el)}px: ${label(el)}`),
      wide: long
        .filter((el) => characters(el) > WIDEST)
        .map((el) => `${Math.round(characters(el))}ch: ${label(el)}`),
      links: paragraphs.flatMap((el) => {
        const text = Array.from(el.childNodes).filter((node) => node.nodeType === Node.TEXT_NODE);
        if (!text.some((node) => (node.textContent ?? "").trim().length > 3)) return [];
        return Array.from(el.querySelectorAll("a"))
          .filter((a) => shown(a) && !getComputedStyle(a).textDecorationLine.includes("underline"))
          .map(label);
      }),
      headings: title
        ? own("h2")
            .filter((el) => size(el) >= title)
            .map((el) => `${size(el)}px against ${title}px: ${label(el)}`)
        : [],
    };
  }, ignore);
}
