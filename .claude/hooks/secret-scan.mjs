#!/usr/bin/env node
/**
 * secret-scan.mjs — PreToolUse hook: block edits that plant a hardcoded secret.
 *
 * Reads the PreToolUse payload on stdin, extracts the content an agent is about
 * to write (Write/Edit/MultiEdit), and runs the high-confidence
 * {@link scanForSecrets} detector. On a hit it writes a typed BLOCK message to
 * stderr and exits 2 (which Claude Code surfaces as a tool-call block). Clean
 * content exits 0 silently.
 *
 * Fails CLOSED (security hook, #12831): an unparseable, truncated or empty
 * payload, a stdin error or a stdin timeout exits 2 with a typed BLOCK message.
 * A valid payload for a non-edit tool, or without tool_input, still exits 0.
 * Cost/context guards (pre-bash-guard.sh) stay fail-open by design.
 * Detection logic lives in scripts/secret-scan.mjs (unit-tested).
 */
import { scanForSecrets } from "../../scripts/secret-scan.mjs";

function failClosed(reason) {
  process.stderr.write(
    `BLOCK: secret-scan hook could not read the tool payload (${reason}); refusing the edit rather than skipping the secret check.\n`
  );
  process.exit(2);
}

let input = "";
const timeout = setTimeout(() => failClosed("stdin timeout"), 3000);
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("error", () => failClosed("stdin error"));
process.stdin.on("end", () => {
  clearTimeout(timeout);
  try {
    const data = JSON.parse(input);
    const tool = data.tool_name;
    if (tool !== "Write" && tool !== "Edit" && tool !== "MultiEdit") {
      process.exit(0);
    }

    const ti = data.tool_input || {};
    const filePath = ti.file_path || "";

    const parts = [];
    if (typeof ti.content === "string") parts.push(ti.content);
    if (typeof ti.new_string === "string") parts.push(ti.new_string);
    if (Array.isArray(ti.edits)) {
      for (const e of ti.edits) {
        if (e && typeof e.new_string === "string") parts.push(e.new_string);
      }
    }

    const { matched, type } = scanForSecrets(parts.join("\n"), filePath);
    if (matched) {
      process.stderr.write(
        `BLOCK: possible hardcoded secret (${type}) in ${filePath || "this edit"}. ` +
          `Never commit live secrets — use environment variables or a secret manager.\n`
      );
      process.exit(2);
    }
    process.exit(0);
  } catch {
    failClosed("unparseable payload");
  }
});
