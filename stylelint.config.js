/**
 * ADR-090: every stylesheet takes its scales from `--rialto-*` tokens, uses logical properties and
 * switches layout at the ADR-050 widths. Existing debt is counted per file and rule in
 * `stylelint-suppressions.json`; counts only shrink. Cases: `scripts/__tests__/stylelint-config.test.mjs`.
 */

/** A whole `var()` reference, with up to two levels of nested parentheses in its fallback. */
const VAR = String.raw`var\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)`;
/** A token scaled or offset by plain numbers, such as `calc(var(--rialto-space-2xs) * 1.5)`. */
const CALC = String.raw`calc\(\s*${VAR}(?:\s*[-+*/]\s*[\d.]+)+\s*\)`;

/** Matches the value only when every space-separated part is one of `parts`. */
const each = (...parts) => {
  const part = `(?:${parts.join("|")})`;
  return new RegExp(`^${part}(?:(?:\\s*/\\s*|\\s+)${part})*$`);
};
/** Matches the value only when all of it is one of `parts`. */
const only = (...parts) => new RegExp(`^(?:${parts.join("|")})$`);

/** Skips a match that sits inside a `var()` fallback. */
const OUTSIDE_VAR = String.raw`(?<!var\([^()]*)(?<![\w.-])`;
/** `1px` is a hairline and `-1px` is the visually-hidden clip-rect margin; neither is a step. */
const RAW_LENGTH = new RegExp(String.raw`${OUTSIDE_VAR}(?!-?1px\b)-?\d*\.?\d+(?:px|rem|em)\b`);
const RAW_TIME = new RegExp(String.raw`${OUTSIDE_VAR}\d*\.?\d+m?s\b`);
const TRANSITION_ALL = /(?:^|,\s*)all(?=\s|,|$)/;

/** Token family to name in the message for a property. */
const family = (prop) => {
  if (prop.endsWith("radius")) return "--rialto-radius-*";
  if (prop.startsWith("transition")) return "--rialto-duration-* and name each property";
  if (prop === "z-index") return "--rialto-z-*";
  if (prop === "font-weight") return "--rialto-weight-*";
  if (prop === "font-family") return "--rialto-font-*";
  if (prop === "font-size") return "--rialto-text-*";
  if (prop === "letter-spacing") return "--rialto-tracking-*";
  return "--rialto-space-*";
};
const tokenMessage = (prop, value) => `Use ${family(prop)} for "${prop}: ${value}" (ADR-090)`;

const COLOR_MESSAGE = "Use a --rialto-* color token (ADR-090)";

export default {
  reportNeedlessDisables: true,
  reportDescriptionlessDisables: true,
  // The token sheets define the raw values; tests and fixtures are not shipped styles.
  ignoreFiles: [
    "packages/rialto/src/tokens/**",
    "**/test/**",
    "**/__fixtures__/**",
    "**/generated/**",
  ],
  rules: {
    "color-no-hex": [true, { message: COLOR_MESSAGE }],
    "color-named": ["never", { message: COLOR_MESSAGE }],
    "function-disallowed-list": [
      ["rgb", "rgba", "hsl", "hsla", "oklch", "cubic-bezier"],
      {
        message: (name) =>
          name === "cubic-bezier"
            ? "Use --rialto-ease-precision or --rialto-ease-smooth (ADR-090)"
            : COLOR_MESSAGE,
      },
    ],
    "declaration-property-value-disallowed-list": [
      {
        "/^(?:padding|margin|gap|row-gap|column-gap)(?:-[a-z-]+)?$/": [RAW_LENGTH],
        "/^transition(?:-duration|-delay)?$/": [RAW_TIME, TRANSITION_ALL],
      },
      { message: tokenMessage },
    ],
    "declaration-property-value-allowed-list": [
      {
        "z-index": [only(VAR, "auto", "0", String.raw`calc\(\s*${VAR} [+-] \d+\s*\)`)],
        "font-weight": [only(VAR, "inherit")],
        "letter-spacing": [only(VAR, "0", "normal", "inherit")],
        "font-family": [only(VAR, "inherit")],
        "font-size": [only(VAR, CALC, "inherit")],
        "/radius$/": [each(VAR, CALC, "0", "50%", "100%", "inherit")],
      },
      { message: tokenMessage },
    ],
    // Only left and right flip under RTL; `width`, `top` and the block axis are left alone.
    "property-layout-mappings": [
      "flow-relative",
      { ignoreProperties: ["/^(?!.*(?:left|right))/"] },
    ],
    "value-keyword-layout-mappings": [
      "flow-relative",
      { ignoreProperties: ["transform-origin", "resize"], ignoreKeywords: ["top", "bottom"] },
    ],
    "media-feature-name-value-allowed-list": [
      {
        "max-width": ["639px", "767px", "1024px"],
        "min-width": ["640px", "768px", "1025px"],
      },
      { message: "Use a breakpoint width from ADR-050: 639, 767 or 1024px (min: 640, 768, 1025)" },
    ],
  },
};
