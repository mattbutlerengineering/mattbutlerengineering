#!/usr/bin/env node

/**
 * Orphaned Resource Audit
 *
 * Compares live cloud resources (CF Workers, DO Apps, CF DNS) against
 * code-managed definitions (wrangler.toml, Pulumi index.ts, Pulumi config).
 * Flags anything not tracked by IaC and outputs a GitHub-issue-ready report.
 *
 * Required env vars:
 *   CLOUDFLARE_API_TOKEN   — CF API token with Zone:Read + Worker + DNS read access
 *   CLOUDFLARE_ACCOUNT_ID  — CF account ID
 *   DIGITALOCEAN_TOKEN     — DO API token
 *
 * The CF zone ID for the primary domain is resolved at runtime via the CF
 * `/zones?name=` API (see getZoneId) rather than a secret — it isn't a
 * credential, matching CLOUDFLARE_ACCOUNT_ID (see docs/SECRETS.md).
 *
 * Optional:
 *   DRY_RUN=1              — print report to stdout instead of creating an issue
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createGhClient } from "@mbe/gh-client";
import { fileIssueViaGhClient } from "./lib/issue-filing.mjs";
import { normalizePrState, parsePreviewWorkerName } from "./preview-worker-sweep.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");

// ── Helpers ─────────────────────────────────────────────────────────

function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

async function cfApi(path) {
  const token = requireEnv("CLOUDFLARE_API_TOKEN");
  const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error(`CF API ${path} failed: ${res.status} ${await res.text()}`);
  }
  const json = await res.json();
  if (!json.success) {
    throw new Error(`CF API ${path} error: ${JSON.stringify(json.errors)}`);
  }
  return json.result;
}

async function doApi(path) {
  const token = requireEnv("DIGITALOCEAN_TOKEN");
  const res = await fetch(`https://api.digitalocean.com/v2${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error(`DO API ${path} failed: ${res.status} ${await res.text()}`);
  }
  return res.json();
}

function loadAllowlist() {
  const allowlistPath = resolve(ROOT, "infrastructure/resource-allowlist.json");
  try {
    return JSON.parse(readFileSync(allowlistPath, "utf-8"));
  } catch {
    return { workers: [], digitalocean_apps: [], dns_records: [] };
  }
}

// ── Known Resources from Code ───────────────────────────────────────

function getKnownWorkers() {
  // Workers defined in wrangler.toml files across the repo
  const wranglerPaths = [
    "infrastructure/worker/wrangler.toml",
    "apps/gen/wrangler.toml",
    "apps/hospitality/wrangler.toml",
    "apps/marketing/wrangler.toml",
    "apps/rialto-web/wrangler.toml",
  ];

  const names = new Set();

  for (const rel of wranglerPaths) {
    try {
      const content = readFileSync(resolve(ROOT, rel), "utf-8");
      const match = content.match(/^name\s*=\s*"([^"]+)"/m);
      if (match) {
        names.add(match[1]);
      }
    } catch {
      // File may not exist — skip
    }
  }

  // Workers created by Pulumi (from index.ts resource names)
  // These are the scriptName values in WorkersScript resources
  const pulumiIndex = readFileSync(resolve(ROOT, "infrastructure/pulumi/index.ts"), "utf-8");
  const scriptNameMatches = pulumiIndex.matchAll(/scriptName:\s*"([^"]+)"/g);
  for (const m of scriptNameMatches) {
    names.add(m[1]);
  }

  return names;
}

function getKnownDoApps() {
  // DO apps defined in Pulumi index.ts
  const pulumiIndex = readFileSync(resolve(ROOT, "infrastructure/pulumi/index.ts"), "utf-8");

  const names = new Set();
  // Match spec.name values in DO App resources
  const specNameMatches = pulumiIndex.matchAll(
    /new\s+digitalocean\.App\([^)]+,\s*\{[\s\S]*?spec:\s*\{[\s\S]*?name:\s*"([^"]+)"/g
  );
  for (const m of specNameMatches) {
    names.add(m[1]);
  }

  return names;
}

function getKnownDnsRecords() {
  // DNS records defined in Pulumi index.ts
  const pulumiIndex = readFileSync(resolve(ROOT, "infrastructure/pulumi/index.ts"), "utf-8");

  const records = [];
  // Match DnsRecord definitions — extract name and type
  const dnsMatches = pulumiIndex.matchAll(
    /new\s+cloudflare\.DnsRecord\(\s*"[^"]+"\s*,\s*\{[^}]*name:\s*"([^"]+)"[^}]*type:\s*"([^"]+)"/gs
  );
  for (const m of dnsMatches) {
    records.push({ name: m[1], type: m[2] });
  }

  return records;
}

// ── Live Resource Fetchers ──────────────────────────────────────────

async function getLiveWorkers() {
  const accountId = requireEnv("CLOUDFLARE_ACCOUNT_ID");
  const result = await cfApi(`/accounts/${accountId}/workers/scripts`);
  return result.map((w) => w.id);
}

async function getLiveDoApps() {
  const data = await doApi("/apps");
  return (data.apps || []).map((app) => ({
    id: app.id,
    name: app.spec?.name || app.id,
  }));
}

/**
 * Pure: picks the zone matching `domain` out of a CF `/zones?name=` result.
 * Extracted so zone resolution is unit-testable without a network call.
 */
export function extractZoneId(zones, domain) {
  const zone = (zones ?? []).find((z) => z.name === domain);
  return zone ? zone.id : null;
}

async function getZoneId(domain) {
  const zones = await cfApi(`/zones?name=${encodeURIComponent(domain)}`);
  const zoneId = extractZoneId(zones, domain);
  if (!zoneId) {
    throw new Error(`No Cloudflare zone found for domain: ${domain}`);
  }
  return zoneId;
}

async function getLiveDnsRecords(zoneId) {
  const token = requireEnv("CLOUDFLARE_API_TOKEN");
  const records = [];
  let page = 1;
  let totalPages = 1;

  while (page <= totalPages) {
    const raw = await fetch(
      `https://api.cloudflare.com/client/v4/zones/${zoneId}/dns_records?page=${page}&per_page=100`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!raw.ok) {
      throw new Error(`CF DNS list failed: ${raw.status} ${await raw.text()}`);
    }
    const json = await raw.json();
    if (!json.success) {
      throw new Error(`CF DNS list error: ${JSON.stringify(json.errors)}`);
    }
    const pageRecords = json.result || [];
    records.push(
      ...pageRecords.map((r) => ({
        id: r.id,
        name: r.name,
        type: r.type,
        content: r.content,
      }))
    );
    totalPages = json.result_info?.total_pages || 1;
    page += 1;
  }

  return records;
}

// ── Comparison Logic ────────────────────────────────────────────────

export function isAllowlisted(resource, category, allowlist) {
  const list = allowlist[category] || [];
  return list.some((entry) => {
    if (typeof entry === "string") return entry === resource.name;
    // Object form — match on name (and optionally type for DNS)
    if (entry.name !== resource.name) return false;
    if (entry.type && resource.type && entry.type !== resource.type) return false;
    // Optional narrowing for DNS records that share a name+type (many TXT
    // records live at the root). Cloudflare returns TXT content quoted.
    if (entry.content_prefix) {
      const content = String(resource.content ?? "").replace(/^"/, "");
      if (!content.startsWith(entry.content_prefix)) return false;
    }
    return true;
  });
}

/**
 * Hours a closed/merged PR's preview may linger before it counts as leaked.
 * Teardown is the per-PR `closed` job plus a daily sweep
 * (`preview-teardown.yml`), so a preview younger than that is in flight, not
 * orphaned. The weekly audit used to flag these, reopening #4670 for workers
 * the sweep was about to delete (#11789, #11803, #11833, #11834, #11840).
 */
export const PREVIEW_GRACE_HOURS = 36;

/**
 * Pure: drops preview Workers whose PR is open, or closed within the grace
 * window. Fails closed: an unknown PR state or unparsable `closedAt` keeps the
 * worker in the orphan list.
 *
 * @param {string[]} workers orphan candidates
 * @param {Map<number, {state?: string, closedAt?: string}>} prInfo
 * @param {number} nowMs
 */
export function filterLivePreviewWorkers(workers, prInfo, nowMs) {
  return workers.filter((name) => {
    const parsed = parsePreviewWorkerName(name);
    if (!parsed) return true;
    const info = prInfo.get(parsed.pr);
    const state = normalizePrState(info?.state);
    if (state === "open") return false;
    if (state === "closed") {
      const closedMs = Date.parse(info?.closedAt ?? "");
      if (Number.isNaN(closedMs)) return true;
      return nowMs - closedMs > PREVIEW_GRACE_HOURS * 3_600_000;
    }
    return true;
  });
}

export function findOrphanedWorkers(liveWorkers, knownWorkers, allowlist) {
  return liveWorkers
    .filter((name) => !knownWorkers.has(name))
    .filter((name) => !isAllowlisted({ name }, "workers", allowlist));
}

/** Looks up each preview PR once via `gh`; a failed lookup is simply absent (fail closed). */
function getPreviewPrInfo(workers) {
  const info = new Map();
  const prs = new Set(workers.map((n) => parsePreviewWorkerName(n)?.pr).filter(Boolean));
  for (const pr of prs) {
    try {
      const out = execFileSync("gh", ["pr", "view", String(pr), "--json", "state,closedAt"], {
        encoding: "utf-8",
      });
      info.set(pr, JSON.parse(out));
    } catch (err) {
      console.error(`[resource-audit] could not read PR #${pr}: ${err.message}`);
    }
  }
  return info;
}

export function findOrphanedDoApps(liveApps, knownApps, allowlist) {
  return liveApps
    .filter((app) => !knownApps.has(app.name))
    .filter((app) => !isAllowlisted(app, "digitalocean_apps", allowlist));
}

export function findOrphanedDnsRecords(liveRecords, knownRecords, allowlist, domain) {
  return liveRecords
    .filter((live) => {
      // Normalize: Pulumi uses "@" for root, CF API uses the full domain name
      const liveName = live.name === domain ? "@" : live.name.replace(`.${domain}`, "");
      return !knownRecords.some((known) => known.name === liveName && known.type === live.type);
    })
    .filter((r) => {
      const normalized = r.name === domain ? "@" : r.name.replace(`.${domain}`, "");
      return !isAllowlisted(
        { name: normalized, type: r.type, content: r.content },
        "dns_records",
        allowlist
      );
    });
}

// ── Report Generation ───────────────────────────────────────────────

export function buildReport(orphanedWorkers, orphanedApps, orphanedDns) {
  const totalOrphaned = orphanedWorkers.length + orphanedApps.length + orphanedDns.length;

  if (totalOrphaned === 0) {
    return null;
  }

  const sections = [];

  if (orphanedWorkers.length > 0) {
    const lines = orphanedWorkers.map(
      (name) => `- \`${name}\` — delete with: \`wrangler delete --name ${name}\``
    );
    sections.push(`### Cloudflare Workers (${orphanedWorkers.length})\n\n${lines.join("\n")}`);
  }

  if (orphanedApps.length > 0) {
    const lines = orphanedApps.map(
      (app) =>
        `- \`${app.name}\` (id: \`${app.id}\`) — delete with: \`doctl apps delete ${app.id}\``
    );
    sections.push(`### DigitalOcean Apps (${orphanedApps.length})\n\n${lines.join("\n")}`);
  }

  if (orphanedDns.length > 0) {
    const lines = orphanedDns.map(
      (r) => `- \`${r.type}\` \`${r.name}\` → \`${r.content}\` (id: \`${r.id}\`)`
    );
    sections.push(`### Cloudflare DNS Records (${orphanedDns.length})\n\n${lines.join("\n")}`);
  }

  const body = [
    "## Orphaned Resource Audit",
    "",
    `Found **${totalOrphaned}** resource(s) not managed by code.`,
    "",
    "These resources exist in the cloud but are not tracked by any wrangler.toml,",
    "Pulumi config, or the resource allowlist (`infrastructure/resource-allowlist.json`).",
    "",
    "**Action required:** Delete orphaned resources or add them to the allowlist.",
    "",
    ...sections,
    "",
    "---",
    "_Generated by `scripts/resource-audit.mjs` via GitHub Actions._",
  ].join("\n");

  return { title: `Orphaned resources found (${totalOrphaned})`, body, totalOrphaned };
}

// ── Issue Creation ──────────────────────────────────────────────────

// This audit's report title varies run to run (`Orphaned resources found
// (${n})`), so it can't be the dedupe key itself — mirrors cors-audit's
// fixed-prefix title search + constant dedupeKey.
export const RESOURCE_AUDIT_TITLE_PATTERN = /^Orphaned resources found/;
const RESOURCE_AUDIT_DEDUPE_KEY = "resource-audit";

/**
 * Pure: decides whether the tracked issue's count is still current.
 *
 * `fileIssue()`'s dedupe (#3775) correctly stopped this audit opening a fresh
 * issue every week — but the `skip` branch then said nothing at all, so the
 * open tracker kept whatever number it was born with. #4670 was filed reading
 * `Orphaned resources found (165)` on 2026-08-29; the 2026-09-19 run measured
 * **199** and logged only `Skipping — issue #4670 already tracks this`. A
 * triager reading the issue three weeks later still saw 165, and the growth
 * existed nowhere but a run log nobody opens.
 *
 * Silence when the count is unchanged is deliberate, not an optimization: this
 * audit writes to the very issue it measures, and a weekly no-op comment would
 * bump `updatedAt` and destroy it as a staleness signal for every consumer
 * (`.claude/rules/gotchas.md` § Metrics / staleness detection). An unparsable
 * or absent prior title refreshes rather than assuming a match — the cost of a
 * redundant refresh is one comment; the cost of a wrong assumption is the
 * stale number this exists to fix.
 *
 * @param {{priorTitle?: string, currentCount: number}} input
 * @returns {{action: "none"} | {action: "refresh", from: number|null, to: number}}
 */
export function decideOrphanCountRefresh({ priorTitle, currentCount }) {
  const match = /\((\d+)\)\s*$/.exec(priorTitle ?? "");
  const from = match ? parseInt(match[1], 10) : null;
  if (from === currentCount) return { action: "none" };
  return { action: "refresh", from, to: currentCount };
}

/**
 * Brings an already-open tracker up to date when the measured count moved.
 *
 * Edits the title and body so the issue carries exactly one current number,
 * then leaves one comment naming the delta so the change is visible in the
 * timeline rather than only in a silent edit. A failed edit must not lose the
 * finding: it falls back to the comment alone, which needs no write access the
 * create path did not already have.
 */
export function refreshTrackedCount(ghClient, issueNumber, priorTitle, title, body, totalOrphaned) {
  const decision = decideOrphanCountRefresh({ priorTitle, currentCount: totalOrphaned });
  const was =
    decision.action === "refresh" && decision.from !== null ? String(decision.from) : null;

  if (decision.action === "refresh") {
    const note = [
      `Re-measured by \`scripts/resource-audit.mjs\`: **${decision.to}** orphaned resource(s), was ${was ?? "an unrecorded count"}.`,
      "",
      "The title and body above have been updated to this run's numbers. This comment",
      "is only posted when the count actually moves — a weekly no-op would bump this",
      "issue's `updatedAt` and make it useless as a staleness signal.",
    ].join("\n");

    try {
      ghClient.issue.edit(issueNumber, ["--title", title, "--body", body]);
    } catch (err) {
      console.error(`[resource-audit] could not edit issue #${issueNumber}: ${err.message}`);
    }
    ghClient.issue.comment(issueNumber, note);
  }

  console.log(
    decision.action === "none"
      ? `Unchanged at ${totalOrphaned} — issue #${issueNumber} is already current.`
      : `Refreshed issue #${issueNumber}: ${was ?? "an unrecorded count"} -> ${decision.to}`
  );
}

/**
 * Brings a just-reopened tracker up to date (#7602). A reopen is itself the
 * event a human needs explained, so unlike `refreshTrackedCount` the comment is
 * posted even when the count has not moved.
 */
export function refreshReopenedIssue(
  ghClient,
  issueNumber,
  priorTitle,
  title,
  body,
  totalOrphaned
) {
  const match = /\((\d+)\)\s*$/.exec(priorTitle ?? "");
  const was = match ? match[1] : "an unrecorded count";
  const note = [
    `Reopened by \`scripts/resource-audit.mjs\`: **${totalOrphaned}** orphaned resource(s) measured, was ${was}.`,
    "",
    "The title and body above have been updated to this run's numbers.",
  ].join("\n");

  try {
    ghClient.issue.edit(issueNumber, ["--title", title, "--body", body]);
  } catch (err) {
    console.error(`[resource-audit] could not edit issue #${issueNumber}: ${err.message}`);
  }
  ghClient.issue.comment(issueNumber, note);
}

function createGitHubIssue(ghClient, title, body, totalOrphaned) {
  try {
    // A failed search fails open: it must not swallow a genuine finding.
    const result = fileIssueViaGhClient(
      ghClient,
      { title, body, labels: ["audit"], dedupeKey: RESOURCE_AUDIT_DEDUPE_KEY },
      {
        listArgs: [
          "--search",
          "Orphaned resources found in:title",
          "--state",
          "all",
          "--json",
          "number,title",
        ],
        match: (issue) => RESOURCE_AUDIT_TITLE_PATTERN.test(issue?.title ?? ""),
        onSearchError: (err) =>
          console.error(`[resource-audit] search failed, proceeding as no-match: ${err.message}`),
      }
    );

    if (result.action === "skip") {
      refreshTrackedCount(
        ghClient,
        result.issueNumber,
        result.prior?.title,
        title,
        body,
        totalOrphaned
      );
    } else if (result.action === "skipped-error") {
      console.log(`Could not read state of issue #${result.issueNumber} — not filing: ${title}`);
    } else if (result.action === "reopen") {
      refreshReopenedIssue(
        ghClient,
        result.issueNumber,
        result.prior?.title,
        title,
        body,
        totalOrphaned
      );
      console.log(`Reopened issue #${result.issueNumber}: ${title}`);
    } else {
      console.log(`Created issue #${result.issueNumber}: ${title}`);
    }
  } catch (err) {
    console.error("Failed to create GitHub issue:", err.message);
    // Fall back to printing the report
    console.log("\n--- REPORT ---\n");
    console.log(`# ${title}\n\n${body}`);
    process.exit(1);
  }
}

// ── Main ────────────────────────────────────────────────────────────

async function main() {
  const isDryRun = process.env.DRY_RUN === "1";
  const domain = "mattbutlerengineering.com";
  const allowlist = loadAllowlist();

  console.log("Loading known resources from code...");
  const knownWorkers = getKnownWorkers();
  const knownDoApps = getKnownDoApps();
  const knownDnsRecords = getKnownDnsRecords();

  console.log(`  Workers: ${[...knownWorkers].join(", ")}`);
  console.log(`  DO Apps: ${[...knownDoApps].join(", ")}`);
  console.log(`  DNS Records: ${knownDnsRecords.map((r) => `${r.type} ${r.name}`).join(", ")}`);

  console.log("\nFetching live resources...");
  const [liveWorkers, liveDoApps, zoneId] = await Promise.all([
    getLiveWorkers(),
    getLiveDoApps(),
    getZoneId(domain),
  ]);
  const liveDnsRecords = await getLiveDnsRecords(zoneId);

  console.log(`  Live Workers: ${liveWorkers.join(", ")}`);
  console.log(`  Live DO Apps: ${liveDoApps.map((a) => a.name).join(", ")}`);
  console.log(`  Live DNS Records: ${liveDnsRecords.length} total`);

  console.log("\nComparing...");
  const candidateWorkers = findOrphanedWorkers(liveWorkers, knownWorkers, allowlist);
  const orphanedWorkers = filterLivePreviewWorkers(
    candidateWorkers,
    getPreviewPrInfo(candidateWorkers),
    Date.now()
  );
  const orphanedApps = findOrphanedDoApps(liveDoApps, knownDoApps, allowlist);
  const orphanedDns = findOrphanedDnsRecords(liveDnsRecords, knownDnsRecords, allowlist, domain);

  const report = buildReport(orphanedWorkers, orphanedApps, orphanedDns);

  if (!report) {
    console.log("\nNo orphaned resources found. All clean.");
    return;
  }

  console.log(`\nFound orphaned resources:`);
  console.log(`  Workers: ${orphanedWorkers.length}`);
  console.log(`  DO Apps: ${orphanedApps.length}`);
  console.log(`  DNS Records: ${orphanedDns.length}`);

  if (isDryRun) {
    console.log("\n--- DRY RUN (no issue created) ---\n");
    console.log(`# ${report.title}\n\n${report.body}`);
    return;
  }

  createGitHubIssue(createGhClient(), report.title, report.body, report.totalOrphaned);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error("Resource audit failed:", err.message);
    process.exit(1);
  });
}
