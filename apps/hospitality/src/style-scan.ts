import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import enUS from "./i18n/catalogs/en-US.json" with { type: "json" };
import { pageSourceRules, pageStyleRules } from "./page-rules.js";

/**
 * File scanner behind `pages/page-anatomy.test.ts` (ADR-049). CSS scales are Stylelint's (ADR-090).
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
