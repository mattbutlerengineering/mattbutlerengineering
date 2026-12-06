#!/usr/bin/env node
/**
 * node-modules-guard.mjs: does a Bash command run a tool that needs
 * `node_modules`, without installing them first? (#10970)
 *
 * Called by `.claude/hooks/pre-bash-guard.sh` for a tree with no
 * `node_modules`. Matching the command text as a substring blocked commands
 * that only mentioned `vitest`, or ran `pnpm bootstrap:worktree` themselves.
 *
 *     node node-modules-guard.mjs --command "$cmd"
 *
 * Exit 2 means the command needs `node_modules`.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseSegments } from "./cat-output-guard.mjs";

const HEREDOC_BODY = /<<-?[ \t]*(['"]?)(\w+)\1([^\n]*)\n(?:[\s\S]*?\n)??[ \t]*\2(?=\n|$)/g;
// Programs that only read or print their arguments, so a runner named there never runs.
const READERS = new Set(
  "awk cat echo find gh git grep head jq ls printf rg sed tail wc which".split(" ")
);
// Fails closed: any other command that names a runner counts, however it wraps it.
const RUNNER =
  /(?<![\w.-])vitest(?![\w.])|(?<!\S)(?:pnpm|npm|turbo)\s(?:.*[\s'"])?(?:test|build|typecheck|t)(?![\w./-])/s;
const INSTALLS = new Set(["install", "i", "bootstrap:worktree"]);
const DEPENDENCY_QUERIES = new Set(["add", "remove", "why"]);
const VALUE_FLAGS = new Set(["--dir", "-C", "--filter"]);
// Subshell parens and `x=$(` ahead of the program name.
const OPENERS = /^(?:(?:\w+=)?\$?\(+\s*|\{\s+)+/;

/** pnpm's own subcommand, skipping its flags and `run`. A word, not a regex: no backtracking. */
function pnpmSubcommand(segment) {
  const [program, ...args] = segment.split(/\s+/);
  if (program !== "pnpm") return "";
  const isOption = (arg, i) => arg.startsWith("-") || arg === "run" || VALUE_FLAGS.has(args[i - 1]);
  return args.find((arg, i) => !isOption(arg, i)) ?? "";
}

export function needsNodeModules(command) {
  const code = command.replace(HEREDOC_BODY, "<<$2$3");
  for (const { words } of parseSegments(code)) {
    const segment = words.join(" ").replace(OPENERS, "");
    const program = segment.split(/\s/)[0].split("/").pop();
    const subcommand = pnpmSubcommand(segment);
    if (INSTALLS.has(subcommand)) return false;
    if (READERS.has(program) || DEPENDENCY_QUERIES.has(subcommand)) continue;
    if (RUNNER.test(segment)) return true;
  }
  return false;
}

// realpath: import.meta.url resolves symlinks, argv[1] does not.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const command = process.argv[process.argv.indexOf("--command") + 1] ?? "";
  process.exitCode = needsNodeModules(command) ? 2 : 0;
}
