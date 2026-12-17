import type { ReactElement } from "react";
import styles from "./UtilityIcon.module.css";

/**
 * The line glyph of a control (ADR-072): sign out, the theme toggle, the language switcher, the
 * palette trigger, chevrons, back, the hamburger and "Send feedback". A control does something; a
 * concept names a thing and wears a sticker (`ResourceChip`), never this.
 *
 * One source, one style: every glyph is drawn here on a 24 grid, stroked in `currentColor` (the
 * label's colour) at one pixel width that does not scale with the size, and sized by context.
 */
const GLYPHS = {
  signout: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",
  theme: "M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M12 3v18",
  language:
    "M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M2 12h20M12 2a15.300 15.300 0 0 1 4 10 15.300 15.300 0 0 1-4 10 15.300 15.300 0 0 1-4-10A15.300 15.300 0 0 1 12 2z",
  search: "M3 11a8 8 0 1 0 16 0 8 8 0 1 0-16 0M21 21l-4.300-4.300",
  chevron: "m9 18 6-6-6-6",
  back: "m15 18-6-6 6-6",
  menu: "M4 6h16M4 12h16M4 18h16",
  feedback: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z",
} as const;

export type ControlGlyph = keyof typeof GLYPHS;

export const CONTROL_GLYPHS = Object.keys(GLYPHS) as readonly ControlGlyph[];

/** One stroke width for every control, in px (the sticker outline's width, ADR-045). */
export const CONTROL_STROKE = 1.5;

/** One size per context: an item's mark (nav, palette, toolbar), a footer button, a disclosure. */
export const CONTROL_SIZES = { mark: 20, inline: 16, disclosure: 12 } as const;

export type ControlContext = keyof typeof CONTROL_SIZES;

const CONTROL_GLYPH_BY_NAV_ID: Readonly<Record<string, ControlGlyph>> = {
  signout: "signout",
  "action-toggle-theme": "theme",
};

/** The control glyph a nav or palette item wears, or null: a concept never has one. */
export function controlGlyphForNavId(navId: string): ControlGlyph | null {
  return Object.hasOwn(CONTROL_GLYPH_BY_NAV_ID, navId)
    ? (CONTROL_GLYPH_BY_NAV_ID[navId] ?? null)
    : null;
}

export function UtilityIcon({
  glyph,
  context = "mark",
}: {
  readonly glyph: ControlGlyph;
  readonly context?: ControlContext;
}): ReactElement {
  const size = CONTROL_SIZES[context];
  return (
    <svg
      className={styles["icon"]}
      data-utility-icon={glyph}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={CONTROL_STROKE}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={GLYPHS[glyph]} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
