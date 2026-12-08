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
const GH_WORD = /^(?:\w+=)?(?:\$\()?\(?gh$/;
const BODY_FLAG = /^(?:--body|-b)(?:=?(?=@)|=)?/;
const RAW_FIELD_FLAG = /^(?:--raw-field|-f)=?/;

const isLiteralAt = (value) => /^@\S*$/.test(value);

/** The text a `flag` hands over: attached to it, or else the next word. */
function flagValue(words, index, flag) {
  const attached = words[index].replace(flag, "");
  return attached === "" ? (words[index + 1] ?? "") : attached;
}

function literalBodyIn(words) {
  const gh = words.findIndex((word) => GH_WORD.test(word));
  if (gh === -1) return null;
  const [group, ...args] = words.slice(gh + 1);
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
  for (const { words } of parseSegments(code)) {
    const found = literalBodyIn(words);
    if (found) return found;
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
