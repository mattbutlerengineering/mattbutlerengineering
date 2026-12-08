#!/usr/bin/env node
/**
 * gh-body-guard.mjs — block a `gh` call that would post a literal `@path` as an
 * issue, PR or comment body (#11456; first seen as #8436).
 *
 * `gh issue|pr … --body @file` and `gh api -f body=@file` post the string
 * itself. `--body-file` and `gh api -F body=@file` read the file. The static
 * scan (`no-literal-body-at-file.test.mjs`) covers committed docs only; this
 * covers the command a session actually runs.
 *
 * Called by `.claude/hooks/pre-bash-guard.sh`:
 *
 *     node gh-body-guard.mjs --command "$cmd"
 *
 * Exit 2 blocks. A value with whitespace is prose that opens with a mention
 * (`--body "@dependabot rebase"`) and passes.
 */
import { pathToFileURL } from "node:url";
import { parseSegments } from "./cat-output-guard.mjs";

// Heredoc bodies are data: a documented bad command there never runs.
const HEREDOC_BODY = /(<<-?[ \t]*(['"]?)(\w+)\2[^\n]*\n)[\s\S]*?^[ \t]*\3\b/gm;
// `gh` by name or by path, possibly opening an assignment or substitution.
const GH_WORD = /^(?:\w+=)?(?:\$\()?\(?(?:\S*\/)?gh$/;
const REPO_FLAG = /^(?:-R|--repo)$/;
const BODY_FLAG = /^(?:--body|-b)(?:=?(?=@)|=)?/;
const RAW_FIELD_FLAG = /^(?:--raw-field|-f)=?/;

const isLiteralAt = (value) => /^@\S*$/.test(value);

/** The text a `flag` hands over: attached to it, or else the next word. */
function flagValue(words, index, flag) {
  const attached = words[index].replace(flag, "");
  return attached === "" ? (words[index + 1] ?? "") : attached;
}

// A `case` at command position, and its end.
const CASE_OPEN = /(?:^|[;&|(\n]|\b(?:then|do|else))\s*case\s+\S+\s+in\b/g;
const CASE_CLOSE = /\besac\b/g;

const count = (text, pattern) => text.match(pattern)?.length ?? 0;
const insideCase = (text) => count(text, CASE_OPEN) > count(text, CASE_CLOSE);

/** The index of the backtick closing the one at `from`, or -1. */
function closingBacktick(code, from) {
  for (let i = from + 1; i < code.length; i++) {
    if (code[i] === "\\") i++;
    else if (code[i] === "`") return i;
  }
  return -1;
}

/**
 * The commands inside each backtick pair, and each `$(…)` that sits in double
 * quotes. Bash runs them, but `parseSegments` does not see them as commands
 * (#11463, #11483).
 */
function hiddenSubstitutions(code) {
  // Open contexts: `"`, `(`, or the start index of a `$(` opened inside quotes.
  const open = [];
  const found = [];
  for (let i = 0; i < code.length; i++) {
    const quoted = open.at(-1) === '"';
    if (code[i] === "\\") {
      i++;
    } else if (code[i] === '"') {
      if (quoted) open.pop();
      else open.push('"');
    } else if (code[i] === "`") {
      const end = closingBacktick(code, i);
      if (end === -1) continue;
      const inner = code.slice(i + 1, end);
      found.push(inner, ...hiddenSubstitutions(inner));
      i = end;
    } else if (code.startsWith("$(", i)) {
      open.push(quoted ? i + 2 : "(");
      i++;
    } else if (quoted) {
      continue; // `'`, `#` and bare parens are text here.
    } else if (code[i] === "'" || (code[i] === "#" && /^[\s;&|(]?$/.test(code[i - 1] ?? ""))) {
      const end = code.indexOf(code[i] === "'" ? "'" : "\n", i + 1);
      i = end === -1 ? code.length : end;
    } else if (code[i] === "(") {
      open.push("(");
    } else if (code[i] === ")") {
      // A `case` pattern's `)` closes nothing.
      if (typeof open.at(-1) === "number" && insideCase(code.slice(open.at(-1), i))) continue;
      const start = open.pop();
      if (typeof start === "number") found.push(code.slice(start, i));
    }
  }
  return found;
}

/** The command group (`issue`, `api`, …) and its arguments, past any `-R <repo>`. */
function afterRepoFlags(words) {
  let start = 0;
  while (words[start]?.startsWith("-")) start += REPO_FLAG.test(words[start]) ? 2 : 1;
  return words.slice(start);
}

function literalBodyIn(words) {
  const gh = words.findIndex((word) => GH_WORD.test(word));
  if (gh === -1) return null;
  const [group, ...args] = afterRepoFlags(words.slice(gh + 1));
  for (const [i, word] of args.entries()) {
    if (group === "issue" || group === "pr") {
      if (word === "--body" || word === "-b" || /^(?:--body=|-b=?@)/.test(word)) {
        const value = flagValue(args, i, BODY_FLAG);
        if (isLiteralAt(value)) return value;
      }
    } else if (group === "api" && RAW_FIELD_FLAG.test(word)) {
      const value = flagValue(args, i, RAW_FIELD_FLAG).replace(/^body=/, "\0");
      if (value.startsWith("\0") && isLiteralAt(value.slice(1))) return value.slice(1);
    }
  }
  return null;
}

/** @returns {string | null} the literal `@…` body the command would post */
export function findLiteralAtBody(command) {
  const code = command.replace(HEREDOC_BODY, "$1$3");
  for (const source of [code, ...hiddenSubstitutions(code)]) {
    for (const { words } of parseSegments(source)) {
      const found = literalBodyIn(words);
      if (found) return found;
    }
  }
  return null;
}

function main(argv) {
  const found = findLiteralAtBody(argv[argv.indexOf("--command") + 1] ?? "");
  if (!found) return 0;
  process.stderr.write(
    `BLOCK: this would post the literal text "${found}" as the body, not the file's contents.\n` +
      "Use `--body-file <path>` (`gh issue|pr`) or `-F body=@<path>` (`gh api`).\n"
  );
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
