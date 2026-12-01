/**
 * The viewport widths the hospitality app switches layout at (ADR-050). CSS `@media` rules cannot
 * read a token, so each module writes these literals; `style-scales.test.ts` fails on any other
 * width. Keep the two lists in step.
 */
export const BREAKPOINTS = {
  smallPhone: { max: 639, min: 640 },
  phone: { max: 767, min: 768 },
  tablet: { max: 1024, min: 1025 },
} as const;

export const PHONE_QUERY = `(max-width: ${BREAKPOINTS.phone.max}px)`;
export const TABLET_QUERY = `(max-width: ${BREAKPOINTS.tablet.max}px)`;
