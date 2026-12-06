#!/usr/bin/env node
/**
 * cat-output-guard.mjs — block a Bash `cat` that would dump a large file into
 * the session context (#10996).
 *
 * Measured over 14 days of local sessions, `cat` was the largest single source
 * of Bash results above 10k characters (221 of them, 3.5M characters).
 *
 * Called by `.claude/hooks/pre-bash-guard.sh`:
 *
 *     node cat-output-guard.mjs --command "$cmd" --cwd "$tree"
 *
 * Exit 2 blocks. The command never runs and the file stays on disk, so nothing
 * is lost. Only a `cat` whose output reaches the context is counted: piped and
 * redirected output passes. Anything this cannot measure (variables, globs,
 * heredocs, redirected groups, missing files) passes.
 */
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const MAX_CAT_BYTES = 15_000;

// Quoted strings stay whole, so a `;` or `cat` inside one is never a command.
const TOKEN =
  /(?<comment>(?<![^\s;&|])#[^\n]*)|(?<separator>&&|\|\||(?<![<>])&(?!>)|[;\n])|(?<redirect>\d*>>?&?\d*|&>>?|<)|(?<pipe>\|)|(?<word>(?:'[^']*'|"(?:\\.|[^"\\])*"|\\.|[^\s;&|<>'"\\])+)/g;
const GROUP_CLOSERS = new Set(["}", ")", "done", "fi", "esac"]);

// What decides whether a backslash-newline continues the line: it is literal in a
// comment or single quotes, and an escaped backslash does not start one.
const QUOTING = /(?<![^\s;&|])#[^\n]*|'[^']*'|"(?:\\[\s\S]|[^"\\])*"|\\[\s\S]/g;

function joinContinuations(command) {
  return command.replace(QUOTING, (part) =>
    /^[#']/.test(part)
      ? part
      : part.replace(/\\[\s\S]/g, (escape) => (escape === "\\\n" ? "" : escape))
  );
}

export function parseSegments(command) {
  const segments = [];
  let current = { words: [], piped: false, redirected: false };
  let isRedirectTarget = false;
  for (const { groups } of joinContinuations(command).matchAll(TOKEN)) {
    if (groups.separator) {
      segments.push(current);
      current = { words: [], piped: false, redirected: false };
      isRedirectTarget = false;
    } else if (groups.pipe) {
      current.piped = true;
    } else if (groups.redirect) {
      // `2>file` and `2>&1` leave stdout in the context.
      const movesStdout = !/^(2|<)/.test(groups.redirect);
      current.redirected = current.redirected || movesStdout;
      isRedirectTarget = !/&\d+$/.test(groups.redirect);
    } else if (groups.word) {
      if (!isRedirectTarget) current.words.push(groups.word.replace(/['"]/g, ""));
      isRedirectTarget = false;
    }
  }
  return [...segments, current];
}

function toPath(word, cwd) {
  return resolve(cwd, word.replace(/^~(?=\/|$)/, homedir()));
}

function fileSize(path) {
  try {
    const stats = statSync(path);
    return stats.isFile() ? stats.size : 0;
  } catch {
    return 0; // Missing or unreadable: `cat` itself reports it.
  }
}

/** @returns {{ files: string[], bytes: number } | null} */
export function findOversizedCat(command, cwd) {
  if (command.includes("<<")) return null;
  const segments = parseSegments(command);
  const isOutputGrouped = segments.some(
    ({ words, piped, redirected }) => GROUP_CLOSERS.has(words[0]) && (piped || redirected)
  );
  if (isOutputGrouped) return null;

  let dir = cwd;
  let files = [];
  for (const { words, piped, redirected } of segments) {
    const [name, ...args] = words;
    if (name === "cd" && args[0]) dir = toPath(args[0], dir);
    if (name !== "cat" || piped || redirected) continue;
    files = [...files, ...args.filter((arg) => !arg.startsWith("-")).map((a) => toPath(a, dir))];
  }
  const bytes = files.reduce((total, file) => total + fileSize(file), 0);
  return bytes > MAX_CAT_BYTES ? { files, bytes } : null;
}

function main(argv) {
  const valueOf = (flag) => argv[argv.indexOf(flag) + 1] ?? "";
  const found = findOversizedCat(valueOf("--command"), valueOf("--cwd") || process.cwd());
  if (!found) return 0;
  process.stderr.write(
    `BLOCK: this \`cat\` would put ${found.bytes} bytes into context (limit ${MAX_CAT_BYTES}).\n` +
      `Files: ${found.files.join(", ")}\n` +
      "Search with Grep, then Read the part you need with offset and limit. " +
      "Piped or redirected `cat` is not blocked.\n"
  );
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
