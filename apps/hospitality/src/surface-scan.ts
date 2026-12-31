import { readFileSync } from "node:fs";
import { rel, SRC, walk, type Offender } from "./style-scan.js";

/**
 * ADR-091 surface rules. Stylelint checks one declaration at a time (ADR-090), so "a shadow needs
 * an outline in the same rule" is read here.
 */

/** Blank out block comments but keep every newline so line numbers stay right. */
const stripComments = (css: string) =>
  css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));

/** A cast shadow tier. Focus, pressed and glow shadows are states, not elevation. */
const PANEL_SHADOW =
  /(?:^|[;\s])box-shadow\s*:[^;]*var\(--rialto-shadow-(?:sm|md|lg|elevated)\s*[,)]/;
/** A border, or one ruled edge of a docked sheet; `none`, zero width and `transparent` draw none. */
const OUTLINE =
  /(?:^|[;\s])(?:border(?:-(?:block|inline)-(?:start|end))?\s*:(?!\s*(?:none|0(?:px)?)\b)(?![^;]*\btransparent\b)|composes\s*:[^;]*panel\.module\.css)/;
const STATE = /:(?:hover|focus|active)/;

/** ADR-091: a surface that casts a resting shadow also has an outline, as rialto `Card` does. */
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

/** Every borderless shadowed surface in the app's stylesheets. */
export function scanSurfaces(): Offender[] {
  return walk(SRC, [".css"]).flatMap((path) =>
    borderlessPanels(rel(path), readFileSync(path, "utf8"))
  );
}
