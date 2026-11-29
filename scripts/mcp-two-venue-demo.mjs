#!/usr/bin/env node
/**
 * Thin I/O runner for the two-venue MCP demo (#10407). All decisions live in
 * `scripts/lib/mcp-two-venue-demo.mjs`.
 *
 * Usage: node scripts/mcp-two-venue-demo.mjs run <out-dir>
 *        node scripts/mcp-two-venue-demo.mjs revoke
 * Env:   DEMO_API_URL, DEMO_E2E_TOKEN (the E2E user's Auth0 access token).
 *
 * `run` seeds the E2E user's two demo venues if missing, mints a read-only
 * personal access token, asks "how's tonight?" per venue over /api/gen/mcp and
 * writes <out-dir>/transcript.json. The token stays in memory and is never
 * printed or written. `revoke` deletes every token the demo minted by name;
 * the workflow runs it in an `if: always()` step.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient, revokeDemoTokens, runDemo } from "./lib/mcp-two-venue-demo.mjs";

function requireEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

async function main() {
  const [mode, outDir] = process.argv.slice(2);
  const baseUrl = requireEnv("DEMO_API_URL");
  const userCall = createClient({ baseUrl, token: requireEnv("DEMO_E2E_TOKEN") });

  if (mode === "revoke") {
    const count = await revokeDemoTokens(userCall);
    process.stdout.write(`revoked ${count} demo token(s)\n`);
    return;
  }
  if (mode !== "run" || !outDir)
    throw new Error("usage: mcp-two-venue-demo.mjs run <out-dir> | revoke");

  mkdirSync(outDir, { recursive: true });
  const makeMcpCall = (token) => createClient({ baseUrl, token });
  // Masked the moment it exists, before any further call can echo it.
  const onToken = (token) => process.stdout.write(`::add-mask::${token}\n`);
  const transcript = await runDemo({ userCall, makeMcpCall, onToken });
  writeFileSync(join(outDir, "transcript.json"), JSON.stringify(transcript, null, 2));
  process.stdout.write(
    `asked "${transcript.question}" of ${transcript.entries.length} venue(s); created ${transcript.createdVenues} venue(s), seeded ${transcript.seededReservations} reservation(s)\n`
  );
}

main().catch((err) => {
  process.stderr.write(`mcp-two-venue-demo: ${err.message}\n`);
  process.exit(1);
});
