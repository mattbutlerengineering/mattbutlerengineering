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
// Words that may precede the program name.
const PREFIX = /^(?:\w+=\S*|time|timeout|npx|then|do|else|!|\{|\d+[smh]?)$/;
const RUNNER_ARG = /^(?:vitest|test|build|typecheck)$/;
const INSTALLS = new Set(["install", "i", "bootstrap:worktree"]);
const EDITS_DEPENDENCIES = new Set(["add", "remove"]);

function programAndArgs(words) {
  const unwrapped = words.map((word) => word.replace(/^(?:\w+=)?\$?\(+|\)+$/g, ""));
  const start = unwrapped.findIndex((word) => word && !PREFIX.test(word));
  return start === -1 ? [""] : unwrapped.slice(start);
}

export function needsNodeModules(command) {
  const code = command.replace(HEREDOC_BODY, "<<$2$3");
  for (const { words } of parseSegments(code)) {
    const [program, ...args] = programAndArgs(words);
    const name = program.split("/").pop();
    if (name === "pnpm" && args.some((arg) => INSTALLS.has(arg))) return false;
    if (name === "vitest") return true;
    const isRunner = name === "turbo" || name === "pnpm";
    if (isRunner && !EDITS_DEPENDENCIES.has(args[0]) && args.some((a) => RUNNER_ARG.test(a))) {
      return true;
    }
  }
  return false;
}

// realpath: import.meta.url resolves symlinks, argv[1] does not.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const command = process.argv[process.argv.indexOf("--command") + 1] ?? "";
  process.exitCode = needsNodeModules(command) ? 2 : 0;
}
