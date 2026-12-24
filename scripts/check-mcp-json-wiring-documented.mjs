#!/usr/bin/env node

/**
 * Finds `.mcp.json` servers whose docs/claude-reference.md bullet doesn't
 * credit `.mcp.json` as how they're wired, for the weekly claude-md-sync.yml
 * drift check.
 *
 * `.mcp.json` gained a project-level `sentry` entry (npx `@sentry/mcp-server`
 * + `SENTRY_ACCESS_TOKEN`) alongside the existing `playwright` one, but the
 * "MCP Servers & Observability" section's Sentry bullet still described a
 * **user-level** OAuth-login MCP (`https://mcp.sentry.dev/mcp`) — the
 * pre-`.mcp.json` setup — so it no longer says how this repo actually wires
 * it. The Playwright bullet already does ("shared browser tooling via
 * `.mcp.json`"), so that phrasing is the convention this check enforces for
 * every `.mcp.json` server.
 *
 * Hermetic: reads only the repo tree (via the CLI entry point below).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readTablesDoc } from "./check-claude-md-table-drift.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

/**
 * @param {object} opts
 * @param {string[]} opts.serverNames - keys of .mcp.json's mcpServers
 * @param {string} opts.sectionText - the "MCP Servers & Observability" section
 * @returns {string[]} server names whose bullet doesn't mention `.mcp.json`
 */
export function findServersMissingWiringNote({ serverNames, sectionText }) {
  const lines = sectionText.split("\n");
  return serverNames.filter((name) => {
    const bullet = lines.find((line) => new RegExp(`\\*\\*${name}\\b`, "i").test(line));
    if (!bullet) return true;
    return !bullet.includes(".mcp.json");
  });
}

function readMcpSection(docsContent) {
  const match = /^## MCP Servers & Observability$/m.exec(docsContent);
  if (!match) return "";
  const start = match.index;
  const end = docsContent.indexOf("\n## ", start + 1);
  return docsContent.slice(start, end === -1 ? undefined : end);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const mcpJson = JSON.parse(fs.readFileSync(path.join(ROOT, ".mcp.json"), "utf8"));
  const docsContent = readTablesDoc(ROOT);
  const findings = findServersMissingWiringNote({
    serverNames: Object.keys(mcpJson.mcpServers ?? {}),
    sectionText: readMcpSection(docsContent),
  });
  for (const finding of findings) process.stdout.write(`${finding}\n`);
  process.exitCode = findings.length === 0 ? 0 : 1;
}
