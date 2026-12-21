#!/usr/bin/env node
/**
 * hook-input.mjs — print one field of the hook payload arriving on stdin.
 *
 * The shared front door for every path-aware hook in `.claude/settings.json`:
 *
 *     FILE=$(node "$CLAUDE_PROJECT_DIR/.claude/hooks/hook-input.mjs")
 *     [ -n "$FILE" ] || exit 0
 *
 * Defaults to `file_path`; pass a field name to read another
 * (`hook-input.mjs command` for Bash hooks, `hook-input.mjs tool_name`).
 *
 * Prints nothing and exits 0 when the payload carries no usable value, so the
 * `-n` guard above turns each hook into a no-op instead of an unbounded one.
 * Parsing and the measured payload contract live in scripts/hook-input.mjs,
 * where they are unit-tested.
 *
 * Fails OPEN by default — a convenience helper must never deadlock editing.
 * With `--strict` (security guards only, #12831) it fails CLOSED: an
 * unparseable, empty or timed-out payload exits 2 with a typed BLOCK message,
 * while a valid payload lacking the field still prints nothing and exits 0.
 * Callers must propagate it: `FILE=$(node hook-input.mjs --strict) || exit 2`.
 */
import { extractHookField, parseHookPayload } from "../../scripts/hook-input.mjs";

const STDIN_TIMEOUT_MS = 2000;
const args = process.argv.slice(2);
const strict = args.includes("--strict");
const nulMode = args.includes("--nul");
const fields = args.filter((a) => a !== "--strict" && a !== "--nul");
const field = fields[0] || "file_path";

function bail(reason) {
  if (!strict) process.exit(0);
  process.stderr.write(`BLOCK: hook payload unusable (${reason}); failing closed.\n`);
  process.exit(2);
}

let input = "";
const timeout = setTimeout(() => bail("stdin timeout"), STDIN_TIMEOUT_MS);

process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("error", () => bail("stdin error"));
process.stdin.on("end", () => {
  clearTimeout(timeout);
  if (strict && parseHookPayload(input) === null) bail("unparseable or empty payload");
  if (nulMode) {
    const requested = fields.length > 0 ? fields : [field];
    const out = requested.map((name) => extractHookField(input, name)).join("\0") + "\0";
    process.stdout.write(out);
    process.exit(0);
  }
  const value = extractHookField(input, field);
  if (value) process.stdout.write(value);
  process.exit(0);
});
