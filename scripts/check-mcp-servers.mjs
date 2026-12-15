#!/usr/bin/env node
/**
 * ADR-052 gate for MCP servers.
 *
 * 1. Every source file that builds a server (an McpServer constructor call) has a sibling
 *    `*conformance*.test.ts`, where the tool rules are enforced against `tools/list`.
 * 2. No `.mcp.json` server runs an unpinned package (`@latest`, or no version).
 */
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { walkFiles } from "./lib/repo-scan.mjs";
import { runCheck } from "./lib/fitness-check.mjs";

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SERVER_RE = /new\s+McpServer\s*\(/;
const EXACT_VERSION_RE = /@\d+\.\d+\.\d+(?:[-+][\w.]+)?$/;

/** Invisible TAG characters can hide instructions from a human reviewer (issue #12249). */
function hasTagChar(text) {
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp >= 0xe0000 && cp <= 0xe007f) return true;
  }
  return false;
}

/** @returns {string[]} messages, one per violation */
export function findMcpServerViolations(root = DEFAULT_ROOT) {
  const findings = [];

  const sources = walkFiles(root, {
    match: (name) => /\.(ts|mjs|js)$/.test(name) && !/\.(test|spec)\./.test(name),
  });
  for (const file of sources) {
    const text = readFileSync(file, "utf8");
    if (!SERVER_RE.test(text)) continue;
    if (hasTagChar(text)) {
      findings.push(`${relative(root, file)} contains a Unicode TAG character (U+E0000-U+E007F)`);
    }
    const dir = dirname(file);
    const hasConformance = readdirSync(dir).some((n) => /conformance.*\.test\.[mc]?[tj]s$/.test(n));
    if (!hasConformance) {
      findings.push(
        `${relative(root, file)} builds an MCP server but ${relative(root, dir)}/ has no *conformance*.test.ts`
      );
    }
  }

  const configPath = join(root, ".mcp.json");
  if (existsSync(configPath)) {
    const raw = readFileSync(configPath, "utf8");
    if (hasTagChar(raw)) {
      findings.push(`.mcp.json contains a Unicode TAG character (U+E0000-U+E007F)`);
    }
    const servers = JSON.parse(raw).mcpServers ?? {};
    for (const [name, def] of Object.entries(servers)) {
      if (def.command !== "npx") continue;
      const pkg = (def.args ?? []).find((a) => !a.startsWith("-"));
      if (!pkg || !EXACT_VERSION_RE.test(pkg)) {
        findings.push(
          `.mcp.json server "${name}" is not pinned to an exact version (${pkg ?? "?"})`
        );
      }
    }
  }
  return findings;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(
    runCheck({
      name: "MCP servers meet ADR-052",
      findings: findMcpServerViolations(),
      formatFinding: (f) => f,
    })
  );
}
