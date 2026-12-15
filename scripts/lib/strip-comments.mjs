#!/usr/bin/env node

/**
 * Drops block, `//` and `#` comments from JS/TS or YAML/shell source so a commented-out
 * line or a prose mention never counts as a real match. Quoted strings pass through
 * untouched, so `"src/*.ts"` or `"a # b"` never opens a comment. `//` and `#` only open
 * a comment at a line start or after whitespace, which keeps URLs (`https://...`) and a
 * form like `--search "#${number}"` intact. `'`, `"` and `` ` `` strings end at the next
 * unescaped matching quote or a newline, so a stray apostrophe in prose cannot swallow
 * the rest of the file.
 *
 * Shared by every fitness check that greps source for a real reference while excluding
 * comments and docs (`check-observability-coverage.mjs`, `check-audit-persistence-caller.mjs`,
 * `check-workflow-pr-scope.mjs`): a hand-rolled copy of this logic is exactly the defect
 * class #12323 fixed once already — a line-comment or block-comment marker sitting inside
 * a string literal corrupts the match in either direction (hides a real reference, or
 * invents one in a comment). `scripts/__tests__/strip-comments-single-source.test.mjs`
 * fails if a new copy appears outside this module.
 *
 * @param {string} text
 * @returns {string}
 */
export function stripComments(text) {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    const prev = i === 0 ? "\n" : text[i - 1];
    if (ch === '"' || ch === "'" || ch === "`") {
      let j = i + 1;
      while (j < text.length && text[j] !== ch && !(ch !== "`" && text[j] === "\n")) {
        j += text[j] === "\\" ? 2 : 1;
      }
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      out += " ";
      i = end === -1 ? text.length : end + 2;
    } else if (
      (i === 0 || /\s/.test(prev)) &&
      (ch === "#" || (ch === "/" && text[i + 1] === "/"))
    ) {
      const end = text.indexOf("\n", i);
      i = end === -1 ? text.length : end;
    } else {
      out += ch;
      i += 1;
    }
  }
  return out;
}
