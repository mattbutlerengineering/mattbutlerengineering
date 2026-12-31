import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { BREAKPOINTS } from "./breakpoints.js";
import enUS from "./i18n/catalogs/en-US.json" with { type: "json" };
import { pageSourceRules, pageStyleRules } from "./page-rules.js";

/**
 * File scanner behind `style-scales.test.ts` and `pages/page-anatomy.test.ts` (ADR-049, ADR-050).
 * It reads source text only; nothing here runs in the app.
 */
export const SRC = dirname(fileURLToPath(import.meta.url));

/**
 * Page styles for routes rendered outside `DashboardLayout` (guest surfaces, the sign-out
 * screen). With no `<main>` above them, these pages own their padding.
 */
const OUTSIDE_DASHBOARD_LAYOUT = new Set([
  "pages/InvitePage.module.css",
  "pages/ManageReservationPage.module.css",
  "pages/ManageSlotAlertPage.module.css",
  "pages/ProposalPage.module.css",
  "pages/PublicBookingPage.module.css",
  "pages/PublicFeedbackPage.module.css",
  "pages/PublicMenu.module.css",
  "pages/SignOutPage.module.css",
]);

export type Offender = { readonly rule: string; readonly file: string; readonly line: number };

/** Allowed `@media` widths in px (ADR-050), derived from `src/breakpoints.ts` so the lists cannot drift. */
const ALLOWED_MAX_WIDTHS: readonly number[] = Object.values(BREAKPOINTS).map((b) => b.max);
const ALLOWED_MIN_WIDTHS: readonly number[] = Object.values(BREAKPOINTS).map((b) => b.min);

export function walk(dir: string, extensions: readonly string[]): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : walk(path, extensions);
    return extensions.some((ext) => name.endsWith(ext)) ? [path] : [];
  });
}

export function rel(path: string): string {
  return relative(SRC, path).split("\\").join("/");
}

/** Blank out block comments but keep every newline so line numbers stay right. */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
}

type Declaration = { readonly prop: string; readonly value: string; readonly line: number };

function declarations(css: string): Declaration[] {
  const clean = stripComments(css);
  const out: Declaration[] = [];
  const re = /([a-z-]+)\s*:\s*([^;{}]+?)\s*(?=;|\})/gi;
  for (const m of clean.matchAll(re)) {
    const line = clean.slice(0, m.index ?? 0).split("\n").length;
    out.push({ prop: (m[1] ?? "").toLowerCase(), value: m[2] ?? "", line });
  }
  return out;
}

const stripVars = (value: string): string => {
  let out = value;
  let prev = "";
  while (out !== prev) {
    prev = out;
    out = out.replace(/var\([^()]*\)/g, "VAR");
  }
  return out;
};

// 1px is a hairline and `-1px` is the visually-hidden clip-rect margin; neither is a spacing step.
const RAW_LENGTH = /(?<![\w.-])(?!-?1px\b)-?\d*\.?\d+(?:px|rem|em)\b/;
const RAW_TIME = /(?<![\w-])\d*\.?\d+m?s\b/;

function cssRules(file: string, css: string): Offender[] {
  const found: Offender[] = [];
  const add = (rule: string, line: number) => found.push({ rule, file, line });
  for (const { prop, value, line } of declarations(css)) {
    const bare = stripVars(value);
    if (prop === "z-index" && !/^(?:VAR|auto|0|calc\(VAR [+-] \d+\))$/.test(bare))
      add("z-index", line);
    if (prop === "font-weight" && !/^(?:VAR|inherit)$/.test(bare)) add("font-weight", line);
    if (prop === "letter-spacing" && !/^(?:VAR|0|normal|inherit)$/.test(bare))
      add("letter-spacing", line);
    if (prop === "font-family" && !/^(?:VAR|inherit)$/.test(bare)) add("font-family", line);
    if (prop === "font-size" && !/^(?:VAR|inherit|calc\(VAR [*+-] [\d.]+\))$/.test(bare))
      add("font-size", line);
    if (
      prop.endsWith("radius") &&
      bare.split(/[\s/]+/).some((t) => !/^(?:VAR|0|50%|100%|inherit)$/.test(t))
    )
      add("radius", line);
    if (
      /^(?:padding|margin|gap|row-gap|column-gap)(?:-[a-z-]+)?$/.test(prop) &&
      RAW_LENGTH.test(bare)
    )
      add("spacing", line);
    if (/^transition(?:-duration|-delay)?$/.test(prop) && RAW_TIME.test(bare))
      add("motion-timing", line);
  }
  const clean = stripComments(css);
  clean.split("\n").forEach((text, index) => {
    if (/#[0-9a-f]{3,8}\b|(?<![\w-])(?:rgba?|hsla?)\(/i.test(text.replace(/&#\d+;/g, "")))
      add("raw-color", index + 1);
    // A container query follows its component's width, not the viewport; ADR-050 covers `@media`.
    if (/^\s*@container\b/.test(text)) return;
    for (const m of text.matchAll(/\(\s*(max|min)-width:\s*([\d.]+)(px|rem|em)\s*\)/g)) {
      const allowed = m[1] === "max" ? ALLOWED_MAX_WIDTHS : ALLOWED_MIN_WIDTHS;
      if (m[3] !== "px" || !allowed.includes(Number(m[2]))) add("breakpoint", index + 1);
    }
  });
  return found;
}

/** A cast shadow tier. Focus, pressed and glow shadows are states, not elevation. */
const PANEL_SHADOW =
  /(?:^|[;\s])box-shadow\s*:[^;]*var\(--rialto-shadow-(?:sm|md|lg|elevated)\s*[,)]/;
/** A border, or one ruled edge of a docked sheet; `none`, zero width and `transparent` draw none. */
const OUTLINE =
  /(?:^|[;\s])(?:border(?:-(?:block|inline)-(?:start|end))?\s*:(?!\s*(?:none|0(?:px)?)\b)(?![^;]*\btransparent\b)|composes\s*:[^;]*panel\.module\.css)/;
const STATE = /:(?:hover|focus|active)/;

/** ADR-090: a surface that casts a resting shadow also has an outline, as rialto `Card` does. */
export function borderlessPanels(file: string, css: string): Offender[] {
  const clean = stripComments(css);
  return [...clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selector = "", body = ""]) => {
      const resting = selector.split(",").some((part) => !STATE.test(part));
      return resting && PANEL_SHADOW.test(body) && !OUTLINE.test(body);
    })
    .map((m) => ({
      rule: "borderless-panel",
      file,
      line: clean.slice(0, m.index + m[0].indexOf("{")).split("\n").length,
    }));
}

/** Every ADR-050 style-scale offender in the app's CSS. Empty after the allowlists are applied = passes. */
export function scanCss(): Offender[] {
  return walk(SRC, [".css"]).flatMap((path) => {
    const css = readFileSync(path, "utf8");
    return [...cssRules(rel(path), css), ...borderlessPanels(rel(path), css)];
  });
}

function flatten(node: object, prefix = ""): [string, string][] {
  return Object.entries(node).flatMap(([key, value]) =>
    typeof value === "string"
      ? [[`${prefix}${key}`, value] as [string, string]]
      : flatten(value as object, `${prefix}${key}.`)
  );
}

/** ADR-049, ADR-086 and ADR-087 page-anatomy offenders. */
export function scanAnatomy(): Offender[] {
  const found: Offender[] = [];
  const copy = Object.fromEntries(flatten(enUS));
  for (const path of walk(SRC, [".tsx"])) {
    if (/\.test\.tsx$/.test(path)) continue;
    const file = rel(path);
    const source = readFileSync(path, "utf8");
    found.push(...pageSourceRules(file, source, copy));
    if (/<div\b[^>]*\brole=["']dialog["']/s.test(source))
      found.push({ rule: "hand-built-dialog", file, line: 1 });
    // A `<div className={styles.header}>` whose first child is `PageHeader` wraps it to put
    // an action beside it; ADR-046 puts actions in `aside`. A semantic `<header>` is fine.
    if (
      file.startsWith("pages/") &&
      /<div className=\{styles\.header\}>\s*<PageHeader\b/.test(source)
    ) {
      found.push({ rule: "wrapped-page-header", file, line: 1 });
    }
  }
  for (const path of walk(SRC, [".css"])) {
    const file = rel(path);
    const css = stripComments(readFileSync(path, "utf8"));
    found.push(...pageStyleRules(file, css));
    if (/@keyframes\s+spin\b/.test(css) || /(?:^|\s)\.spinner\b/.test(css))
      found.push({ rule: "custom-spinner", file, line: 1 });
    if (
      file.startsWith("pages/") &&
      file.endsWith(".module.css") &&
      !OUTSIDE_DASHBOARD_LAYOUT.has(file)
    ) {
      for (const m of css.matchAll(/(?:^|\})\s*\.(container|page|root)\s*\{([^}]*)\}/g)) {
        if (/(?:^|[;\s])padding(?:-[a-z]+)*\s*:/.test(m[2] ?? "")) {
          found.push({
            rule: "page-root-padding",
            file,
            line: css.slice(0, m.index ?? 0).split("\n").length + 1,
          });
        }
      }
    }
  }
  return found;
}
