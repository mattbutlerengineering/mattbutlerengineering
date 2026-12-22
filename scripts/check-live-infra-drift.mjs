#!/usr/bin/env node
/**
 * Read-only live infrastructure drift audit (#13110).
 *
 * Compares live production state against repo-declared contracts:
 *   1. DigitalOcean App spec (`doctl apps spec get`, all env values redacted)
 *      vs. `infrastructure/pulumi/index.ts` (+ out-of-band `deploy-services.yml` envs)
 *   2. GitHub `main` branch protection (`gh api repos/{owner}/{repo}/branches/main/protection`)
 *      vs. `infrastructure/pulumi/github-branch-protection.json`
 *   3. Cloudflare DNS records, Worker routes (including `eat-sheet.com`), and Worker bindings
 *      vs. `infrastructure/pulumi/index.ts` and `infrastructure/worker/routes-config.json`
 *
 * Zero npm dependencies (node:* builtins only) so scheduled workflows need no `pnpm install`.
 * Exits 0 only when every audited section is `match`; exits 1 on `drift` or `error`.
 *
 * Usage:
 *   node scripts/check-live-infra-drift.mjs [--markdown-out <path>]
 */

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadInfraDriftContract } from "./lib/infra-drift-contract.mjs";
import {
  buildDriftReport,
  diffBranchProtection,
  diffCloudflareState,
  diffDoAppSpec,
  formatDriftMarkdown,
  redactText,
} from "./lib/live-infra-drift.mjs";

function requireEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function collectKnownSecrets() {
  return [
    process.env.DIGITALOCEAN_TOKEN,
    process.env.CLOUDFLARE_API_TOKEN,
    process.env.GH_TOKEN,
  ].filter(Boolean);
}

function fetchDoSpecViaDoctl(appName) {
  const listOut = execFileSync(
    "doctl",
    ["apps", "list", "--format", "ID,Spec.Name", "--no-header"],
    { encoding: "utf-8", timeout: 30_000 }
  );
  const line = listOut
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.endsWith(` ${appName}`) || l.split(/\s+/)[1] === appName);
  if (!line) throw new Error(`Could not find DigitalOcean App "${appName}"`);
  const appId = line.split(/\s+/)[0];
  const rawJson = execFileSync("doctl", ["apps", "spec", "get", appId, "--format", "json"], {
    encoding: "utf-8",
    timeout: 30_000,
    maxBuffer: 10 * 1024 * 1024,
  });
  return JSON.parse(rawJson);
}

function fetchBranchProtectionViaGh(branch) {
  const raw = execFileSync("gh", ["api", `repos/{owner}/{repo}/branches/${branch}/protection`], {
    encoding: "utf-8",
    timeout: 30_000,
  });
  return JSON.parse(raw);
}

async function cfGet(path, token) {
  const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(
      `Cloudflare GET ${path} failed: HTTP ${res.status} ${redactText(text, [token])}`
    );
  }
  const json = JSON.parse(text);
  if (!json.success) {
    throw new Error(
      `Cloudflare GET ${path} error: ${redactText(JSON.stringify(json.errors), [token])}`
    );
  }
  return json.result;
}

async function fetchCloudflareStateViaApi(cfContract) {
  const token = requireEnv("CLOUDFLARE_API_TOKEN");
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID || cfContract.accountId;
  if (!accountId) throw new Error("Missing CLOUDFLARE_ACCOUNT_ID");
  const zoneId = cfContract.zoneId;
  if (!zoneId) throw new Error("Missing cloudflareZoneId in Pulumi.prod.yaml");

  const [dnsRecords, primaryRoutes, settings] = await Promise.all([
    cfGet(`/zones/${zoneId}/dns_records?per_page=100`, token),
    cfGet(`/zones/${zoneId}/workers/routes`, token),
    cfGet(`/accounts/${accountId}/workers/scripts/${cfContract.workerScriptName}/settings`, token),
  ]);

  const workerRoutesByZone = { [cfContract.domain]: primaryRoutes };
  for (const hr of cfContract.hostRoutes ?? []) {
    const zones = await cfGet(`/zones?name=${encodeURIComponent(hr.host)}`, token);
    const hostZoneId = Array.isArray(zones) && zones[0]?.id ? zones[0].id : null;
    if (hostZoneId) {
      workerRoutesByZone[hr.host] = await cfGet(`/zones/${hostZoneId}/workers/routes`, token);
    }
  }

  return {
    dnsRecords,
    workerRoutesByZone,
    workerBindings: Array.isArray(settings?.bindings) ? settings.bindings : [],
  };
}

function errorSection(target, err, secretValues) {
  return {
    status: "error",
    findings: [
      {
        kind: "fetch-error",
        target,
        message: redactText(err?.message ?? String(err), secretValues),
      },
    ],
  };
}

/**
 * Runs all three read-only drift checks without short-circuiting on failures.
 */
export async function runLiveInfraDriftAudit({
  contract,
  fetchDoSpec,
  fetchBranchProtection,
  fetchCloudflareState,
  secretValues = [],
  now = () => new Date().toISOString(),
}) {
  let doApp;
  try {
    const liveSpec = await fetchDoSpec();
    doApp = diffDoAppSpec(liveSpec, contract.doApp);
  } catch (err) {
    doApp = errorSection("do-app", err, secretValues);
  }

  let branchProtection;
  try {
    const liveProtection = await fetchBranchProtection();
    branchProtection = diffBranchProtection(liveProtection, contract.branchProtection);
  } catch (err) {
    branchProtection = errorSection("github-branch-protection", err, secretValues);
  }

  let cloudflare;
  try {
    const liveCf = await fetchCloudflareState();
    cloudflare = diffCloudflareState(liveCf, contract.cloudflare);
  } catch (err) {
    cloudflare = errorSection("cloudflare", err, secretValues);
  }

  const report = buildDriftReport({
    timestamp: now(),
    doApp,
    branchProtection,
    cloudflare,
  });
  return { exitCode: report.status === "match" ? 0 : 1, report };
}

function parseMarkdownOut(argv) {
  const idx = argv.indexOf("--markdown-out");
  return idx === -1 ? null : (argv[idx + 1] ?? null);
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const contract = loadInfraDriftContract();
  const secretValues = collectKnownSecrets();
  const { exitCode, report } = await runLiveInfraDriftAudit({
    contract,
    fetchDoSpec: async () => fetchDoSpecViaDoctl(contract.doApp.name),
    fetchBranchProtection: async () =>
      fetchBranchProtectionViaGh(contract.branchProtection.pattern),
    fetchCloudflareState: async () => fetchCloudflareStateViaApi(contract.cloudflare),
    secretValues,
  });

  const markdownOut = parseMarkdownOut(process.argv.slice(2));
  if (markdownOut) {
    writeFileSync(
      markdownOut,
      formatDriftMarkdown(report, { runUrl: process.env.RUN_URL }),
      "utf8"
    );
  }

  process.stdout.write(`${redactText(JSON.stringify(report, null, 2), secretValues)}\n`);
  process.exit(exitCode);
}
