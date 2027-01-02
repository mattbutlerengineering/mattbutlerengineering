#!/usr/bin/env node
/**
 * ADR-107: form-control and button styles take height from
 * `--rialto-control-*-height` (or the 44px / `--rialto-control-touch-min` floor).
 * A hard-coded height, min-height, block-size, min-block-size, or vertical
 * padding on those control selectors fails.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck } from "./lib/fitness-check.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Control surface selectors whose block size must come from the tokens. */
export const CONTROL_FILES = [
  {
    file: "packages/rialto/src/components/Input/Input.module.css",
    selectors: [".input", ".sm", ".lg"],
  },
  {
    file: "packages/rialto/src/components/Select/Select.module.css",
    selectors: [".trigger", ".sm", ".lg"],
  },
  {
    file: "packages/rialto/src/components/Button/Button.module.css",
    selectors: [".button", ".sm", ".lg"],
  },
  {
    file: "packages/rialto/src/components/IconButton/IconButton.module.css",
    selectors: [".iconButton", ".sm", ".lg"],
  },
  {
    file: "packages/rialto/src/components/Autocomplete/Autocomplete.module.css",
    selectors: [".input"],
  },
  {
    file: "packages/rialto/src/components/Combobox/Combobox.module.css",
    selectors: [".control"],
  },
  {
    file: "packages/rialto/src/components/TagsInput/TagsInput.module.css",
    selectors: [".box"],
  },
  {
    file: "packages/rialto/src/components/NumberInput/NumberInput.module.css",
    selectors: [".control", ".input"],
  },
  {
    file: "packages/rialto/src/components/TextArea/TextArea.module.css",
    selectors: [".textarea"],
  },
  {
    file: "packages/rialto/src/components/SegmentedControl/SegmentedControl.module.css",
    selectors: [".track", ".sm .track"],
  },
  {
    file: "packages/rialto/src/components/PinInput/PinInput.module.css",
    selectors: [".cell", ".sm .cell", ".lg .cell"],
  },
];

const HEIGHT_PROP = /(?:^|[^-])(?:min-|max-)?(?:height|block-size)\s*:\s*([^;]+);/gi;
const VERTICAL_PADDING =
  /(?:padding-block(?:-start|-end)?|padding-top|padding-bottom)\s*:\s*([^;]+);/gi;

const TOKEN_OK =
  /var\(\s*--rialto-control-(?:sm|md|lg)-height\s*\)|var\(\s*--rialto-control-touch-min\s*\)|var\(\s*--rialto-control-height\s*\)|var\(\s*--rialto-(?:button|input)-(?:sm|md|lg)-height\s*\)/;

const ALLOWED_HEIGHT = /^(?:auto|100%|0|1px|fit-content|max-content|min-content)$/i;

function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function ruleBodies(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`, "g");
  return [...css.matchAll(re)].map((match) => match[1] ?? "");
}

function heightAllowed(value) {
  const trimmed = value.trim();
  if (ALLOWED_HEIGHT.test(trimmed)) return true;
  if (TOKEN_OK.test(trimmed)) return true;
  if (/^44px$/.test(trimmed)) return true;
  if (/^calc\(\s*var\(\s*--rialto-control-md-height\s*\)\s*\*\s*2\s*\)$/.test(trimmed)) return true;
  if (/^max\(/.test(trimmed) && TOKEN_OK.test(trimmed)) return true;
  return false;
}

function paddingAllowed(value) {
  const trimmed = value.trim();
  if (trimmed === "0") return true;
  return /var\(\s*--rialto-space-/.test(trimmed) && !/\d+px/.test(trimmed);
}

export function controlHeightProblems(root = ROOT) {
  const problems = [];
  for (const { file, selectors } of CONTROL_FILES) {
    const css = stripComments(readFileSync(join(root, file), "utf8"));
    for (const selector of selectors) {
      for (const body of ruleBodies(css, selector)) {
        for (const match of body.matchAll(HEIGHT_PROP)) {
          const value = match[1] ?? "";
          if (!heightAllowed(value)) {
            problems.push(`${file} ${selector}: height "${value.trim()}" is not a control token`);
          }
        }
        for (const match of body.matchAll(VERTICAL_PADDING)) {
          const value = match[1] ?? "";
          if (!paddingAllowed(value)) {
            problems.push(
              `${file} ${selector}: vertical padding "${value.trim()}" is not a spacing token`
            );
          }
        }
      }
    }
  }
  return problems;
}

export function main() {
  return runCheck({
    name: "control-heights",
    findings: controlHeightProblems(),
    formatFinding: (finding) => finding,
    passMessage: "PASS: form controls take height from --rialto-control-*-height (ADR-107).",
    failMessage: "FAIL: hard-coded form-control height or vertical padding (ADR-107):",
  });
}

if (process.argv[1] && process.argv[1].endsWith("check-control-heights.mjs")) {
  process.exit(main());
}
