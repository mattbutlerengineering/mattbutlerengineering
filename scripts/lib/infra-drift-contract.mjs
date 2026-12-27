/**
 * Contract loader for live infrastructure drift auditing (#13110).
 *
 * Reads the repository's actual sources of truth with zero npm dependencies
 * (node:* builtins only) so scheduled workflows can run without pnpm install:
 *   - infrastructure/pulumi/index.ts
 *   - infrastructure/pulumi/Pulumi.prod.yaml
 *   - infrastructure/pulumi/github-branch-protection.json
 *   - infrastructure/worker/routes-config.json
 *   - infrastructure/worker/wrangler.toml
 *   - .github/workflows/deploy-services.yml (out-of-band yq env upserts)
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * Extracts the balanced paren block starting at `marker`.
 * Returns "" when absent or unbalanced so callers fail loudly rather than
 * silently comparing against an empty contract.
 */
function extractBalancedBlock(text, marker) {
  const start = text.indexOf(marker);
  if (start === -1) return "";
  const openIdx = text.indexOf("(", start);
  if (openIdx === -1) return "";
  let depth = 0;
  for (let i = openIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "(") depth += 1;
    else if (ch === ")" && (depth -= 1) === 0) return text.slice(start, i + 1);
  }
  return "";
}

/** Extracts the balanced `{ ... }` block starting at the first `{` after `marker`. */
function extractBraceBlock(text, marker) {
  const start = text.indexOf(marker);
  if (start === -1) return "";
  const openIdx = text.indexOf("{", start);
  if (openIdx === -1) return "";
  let depth = 0;
  for (let i = openIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "{") depth += 1;
    else if (ch === "}" && (depth -= 1) === 0) return text.slice(openIdx, i + 1);
  }
  return "";
}

/** Extracts the balanced `[ ... ]` block starting at the first `[` after `marker`. */
function extractBracketBlock(text, marker) {
  const start = text.indexOf(marker);
  if (start === -1) return "";
  const openIdx = text.indexOf("[", start);
  if (openIdx === -1) return "";
  let depth = 0;
  for (let i = openIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "[") depth += 1;
    else if (ch === "]" && (depth -= 1) === 0) return text.slice(openIdx, i + 1);
  }
  return "";
}

/** Reads non-secret scalar config entries from Pulumi.prod.yaml. */
function parsePulumiProdConfig(yamlText) {
  const get = (key) => {
    const match = yamlText.match(new RegExp(`^\\s+${key}:\\s*([^\\s#]+)`, "m"));
    return match ? match[1].trim() : null;
  };
  return {
    domain: get("mbe-infrastructure:domain") ?? "mattbutlerengineering.com",
    cloudflareZoneId: get("mbe-infrastructure:cloudflareZoneId"),
    cloudflareAccountId: get("mbe-infrastructure:cloudflareAccountId"),
  };
}

/** Extracts `secretEnv("KEY", ...)` / `extraEnv("KEY", ...)` entries, separating conditional spreads. */
function parseEnvEntries(blockText) {
  const required = [];
  const optional = [];
  const conditionalKeys = new Set();

  for (const m of blockText.matchAll(/\?\s*\[\s*(?:secret|extra)Env\(\s*"([A-Z0-9_]+)"/g)) {
    conditionalKeys.add(m[1]);
  }

  for (const m of blockText.matchAll(/(secret|extra)Env\(\s*"([A-Z0-9_]+)"/g)) {
    const entry = { key: m[2], type: m[1] === "secret" ? "SECRET" : "GENERAL" };
    if (conditionalKeys.has(m[2])) {
      optional.push(entry);
    } else {
      required.push(entry);
    }
  }
  return { required, optional };
}

/** Extracts out-of-band env keys upserted by deploy-services.yml via yq. */
function parseDeployServicesEnvs(workflowText) {
  const byService = new Map();
  const add = (service, key, type) => {
    if (!byService.has(service)) byService.set(service, []);
    const list = byService.get(service);
    if (!list.some((e) => e.key === key)) list.push({ key, type });
  };

  // Shared loop: for SVC in users-api reservations-api agent-api; do ...
  const loopMatch = workflowText.match(/for SVC in ([^;]+);\s*do([\s\S]*?)done/);
  if (loopMatch) {
    const svcs = loopMatch[1].trim().split(/\s+/);
    const body = loopMatch[2];
    for (const m of body.matchAll(/"key":"([A-Z0-9_]+)"[^}]*?(?:,"type":"(SECRET|GENERAL)")?\}/g)) {
      const type = m[2] ?? "GENERAL";
      for (const svc of svcs) add(svc, m[1], type);
    }
  }

  // Targeted service blocks: select(.name == "<svc>").envs ... ' /tmp/spec.yaml
  const blockRe = /select\(\.name == "([a-z0-9-]+)"\)\.envs\)[\s\S]*?' \/tmp\/spec\.yaml/g;
  for (const block of workflowText.matchAll(blockRe)) {
    const svc = block[1];
    for (const m of block[0].matchAll(
      /"key":"([A-Z0-9_]+)"[^}]*?(?:,"type":"(SECRET|GENERAL)")?\}/g
    )) {
      add(svc, m[1], m[2] ?? "GENERAL");
    }
  }

  return byService;
}

/**
 * Env vars set in the DigitalOcean dashboard (not in Pulumi or deploy-services.yml)
 * that runtime code still reads (#14179). Declared optional: the audit must not
 * call them unexpected, and must not fail when a venue-less deploy lacks them.
 * Do NOT add a key here unless code reads it; dead live vars stay "unexpected"
 * until the Owner removes them from the app.
 */
const DASHBOARD_ENVS = new Map([
  ["reservations-api", [{ key: "RESEND_API_KEY", type: "SECRET" }]],
  [
    "agent-api",
    [
      { key: "ANTHROPIC_API_KEY", type: "SECRET" },
      { key: "GEMINI_API_KEY", type: "SECRET" },
      { key: "GEN_PROVIDER", type: "GENERAL" },
    ],
  ],
]);

/** Parses DO App contract (app metadata, ingress rules, jobs, services) from pulumi/index.ts. */
function parseDoAppContract(indexText, { domain, deployServicesEnvs }) {
  const appBlock =
    extractBalancedBlock(indexText, 'new digitalocean.App(\n  "mattbutlerengineering-api-app"') ||
    extractBalancedBlock(indexText, "new digitalocean.App(");
  if (!appBlock) {
    throw new Error("Could not locate digitalocean.App block in infrastructure/pulumi/index.ts");
  }

  const nameMatch = appBlock.match(/spec:\s*\{[\s\S]*?\bname:\s*"([^"]+)"/);
  const regionMatch = appBlock.match(/\bregion:\s*"([^"]+)"/);
  const appName = nameMatch ? nameMatch[1] : null;
  const region = regionMatch ? regionMatch[1] : null;

  // Ordered ingress rules — order matters in DO App Platform.
  const ingressBlock = extractBracketBlock(appBlock, "rules:");
  const ingressRules = [];
  for (const m of ingressBlock.matchAll(
    /prefix:\s*"([^"]+)"[\s\S]*?component:\s*\{\s*name:\s*"([^"]+)"\s*,\s*preservePathPrefix:\s*(true|false)/g
  )) {
    ingressRules.push({
      pathPrefix: m[1],
      componentName: m[2],
      preservePathPrefix: m[3] === "true",
    });
  }

  // Health check defaults from apiService().
  const healthBlock = extractBraceBlock(indexText, "healthCheck:");
  const num = (re) => {
    const m = healthBlock.match(re);
    return m ? Number(m[1]) : null;
  };
  const healthPathMatch = healthBlock.match(/httpPath:\s*"([^"]+)"/);
  const healthCheck = {
    httpPath: healthPathMatch ? healthPathMatch[1] : null,
    initialDelaySeconds: num(/initialDelaySeconds:\s*(\d+)/),
    periodSeconds: num(/periodSeconds:\s*(\d+)/),
    timeoutSeconds: num(/timeoutSeconds:\s*(\d+)/),
    successThreshold: num(/successThreshold:\s*(\d+)/),
    failureThreshold: num(/failureThreshold:\s*(\d+)/),
  };

  // Shared + OTEL envs from sharedEnvs(), apiService(), and otelEnvs.
  // Use the function body (not the `[]` in the return-type annotation).
  const sharedBlock = extractBraceBlock(indexText, "function sharedEnvs(");
  const sharedEnvs = parseEnvEntries(sharedBlock).required;
  const apiServiceBlock = extractBraceBlock(indexText, "export function apiService(");
  const apiServiceEnvs = parseEnvEntries(apiServiceBlock).required;
  const otelDeclIdx = indexText.indexOf("const otelEnvs");
  const otelEqIdx = otelDeclIdx === -1 ? -1 : indexText.indexOf("= [", otelDeclIdx);
  const otelBlock = otelEqIdx === -1 ? "" : extractBracketBlock(indexText.slice(otelEqIdx), "= ");
  const otelParsed = parseEnvEntries(otelBlock);
  const otelOptional = [...otelParsed.required, ...otelParsed.optional];

  // Parse apiService({ ... }) calls inside the DO App spec.
  const services = [];
  const svcMarker = "apiService({";
  let cursor = 0;
  while (true) {
    const idx = appBlock.indexOf(svcMarker, cursor);
    if (idx === -1) break;
    const body = extractBraceBlock(appBlock.slice(idx), "apiService(");
    cursor = idx + svcMarker.length + body.length;
    const svcName = body.match(/\bname:\s*"([^"]+)"/)?.[1];
    const port = Number(body.match(/\bport:\s*(\d+)/)?.[1]);
    const dockerfilePath = body.match(/\bdockerfile:\s*"([^"]+)"/)?.[1];
    const extraBlock = extractBracketBlock(body, "extraEnvs:");
    const extra = parseEnvEntries(extraBlock);

    const requiredMap = new Map();
    const optionalMap = new Map();
    for (const e of [...sharedEnvs, ...apiServiceEnvs, ...extra.required]) {
      requiredMap.set(e.key, e.type);
    }
    for (const e of [...otelOptional, ...extra.optional]) {
      if (!requiredMap.has(e.key)) optionalMap.set(e.key, e.type);
    }
    for (const e of [
      ...(deployServicesEnvs.get(svcName) ?? []),
      ...(DASHBOARD_ENVS.get(svcName) ?? []),
    ]) {
      if (!requiredMap.has(e.key) && !optionalMap.has(e.key)) {
        optionalMap.set(e.key, e.type);
      }
    }

    services.push({
      name: svcName,
      port,
      dockerfilePath,
      healthCheck: { ...healthCheck },
      requiredEnvs: [...requiredMap.entries()].map(([key, type]) => ({ key, type })),
      optionalEnvs: [...optionalMap.entries()].map(([key, type]) => ({ key, type })),
    });
  }

  // Migration jobs from MIGRATED_SERVICES + migrationJobs block.
  const migratedMatch = indexText.match(/const MIGRATED_SERVICES\s*=\s*\[([^\]]+)\]/);
  const migratedServices = migratedMatch
    ? [...migratedMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1])
    : [];
  const jobsBlock = extractBraceBlock(indexText, "const migrationJobs");
  const jobKind = jobsBlock.match(/\bkind:\s*"([^"]+)"/)?.[1] ?? "PRE_DEPLOY";
  const jobDockerfile = jobsBlock.match(/\bdockerfilePath:\s*"([^"]+)"/)?.[1] ?? null;
  const jobRunCommand = jobsBlock.match(/\brunCommand:\s*"([^"]+)"/)?.[1] ?? null;
  const jobEnvs = parseEnvEntries(extractBracketBlock(jobsBlock, "envs:")).required;

  const jobs = migratedServices.map((svc) => ({
    name: `db-migrate-${svc}`,
    kind: jobKind,
    dockerfilePath: jobDockerfile,
    runCommand: jobRunCommand,
    requiredEnvs: jobEnvs.map((e) => ({ ...e })),
    optionalEnvs: [],
  }));

  return {
    name: appName,
    region,
    primaryDomain: `api.${domain}`,
    domainZone: domain,
    ingressRules,
    services,
    jobs,
  };
}

/** Parses wrangler.toml for HEALTH_STATE KV namespace ID and documented worker secret names. */
function parseWranglerHints(wranglerText) {
  const kvMatch = wranglerText.match(
    /\[\[kv_namespaces\]\]\s*\nbinding\s*=\s*"HEALTH_STATE"\s*\nid\s*=\s*"([^"]+)"/
  );
  const secretNames = new Set();
  const commentLines = wranglerText.split("\n");
  let inSecrets = false;
  for (const line of commentLines) {
    if (/^#\s*Secrets\b/i.test(line)) {
      inSecrets = true;
      continue;
    }
    if (inSecrets) {
      if (!line.trim().startsWith("#")) {
        inSecrets = false;
        continue;
      }
      const m = line.match(/^#\s+([A-Z][A-Z0-9_]+)\s+[—-]/);
      if (m) secretNames.add(m[1]);
    }
  }
  return {
    healthKvNamespaceId: kvMatch ? kvMatch[1] : null,
    allowedSecretBindings: [...secretNames].sort(),
  };
}

/** Parses Cloudflare DNS, Worker routes, and Worker bindings from pulumi/index.ts + routes-config.json. */
function parseCloudflareContract(indexText, { pulumiConfig, routesConfig, wranglerHints }) {
  const domain = pulumiConfig.domain;
  const edgeBlock = extractBalancedBlock(
    indexText,
    'new cloudflare.WorkersScript("mattbutlerengineering-edge-router"'
  );
  const scriptName =
    edgeBlock.match(/scriptName:\s*"([^"]+)"/)?.[1] ?? "mattbutlerengineering-edge-router";

  const bindingsBlock = extractBracketBlock(edgeBlock, "bindings:");
  const workerBindings = [];
  for (const m of bindingsBlock.matchAll(/\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g)) {
    const entry = m[0];
    const name = entry.match(/\bname:\s*"([^"]+)"/)?.[1];
    const type = entry.match(/\btype:\s*"([^"]+)"/)?.[1];
    if (!name || !type) continue;

    if (type === "plain_text") {
      const rawText = entry.match(/\btext:\s*`([^`]+)`|\btext:\s*"([^"]+)"/);
      const text = rawText ? (rawText[1] ?? rawText[2]).replace(/\$\{domain\}/g, domain) : null;
      workerBindings.push({ name, type, text });
    } else if (type === "service") {
      const service = entry.match(/\bservice:\s*"([^"]+)"/)?.[1] ?? null;
      workerBindings.push({ name, type, service });
    } else if (type === "kv_namespace") {
      const namespaceId = name === "HEALTH_STATE" ? wranglerHints.healthKvNamespaceId : null;
      workerBindings.push({ name, type, namespaceId });
    } else if (type === "analytics_engine") {
      const dataset = entry.match(/\bdataset:\s*"([^"]+)"/)?.[1] ?? null;
      workerBindings.push({ name, type, dataset });
    } else if (type === "ratelimit") {
      const namespaceId = entry.match(/\bnamespaceId:\s*"([^"]+)"/)?.[1] ?? null;
      const limit = Number(entry.match(/\blimit:\s*(\d+)/)?.[1]);
      const period = Number(entry.match(/\bperiod:\s*(\d+)/)?.[1]);
      workerBindings.push({ name, type, namespaceId, simple: { limit, period } });
    }
  }

  // Worker routes in primary zone.
  const workerRoutes = [];
  for (const m of indexText.matchAll(/new cloudflare\.WorkersRoute\([\s\S]*?\n\);/g)) {
    const block = m[0];
    const rawPattern = block.match(/\bpattern:\s*`([^`]+)`|\bpattern:\s*"([^"]+)"/);
    if (!rawPattern) continue;
    const pattern = (rawPattern[1] ?? rawPattern[2]).replace(/\$\{domain\}/g, domain);
    workerRoutes.push({ pattern, script: scriptName });
  }

  // DNS records from Pulumi index.ts.
  const dnsRecords = [];
  for (const m of indexText.matchAll(/new cloudflare\.DnsRecord\(([\s\S]*?)\n\}\);/g)) {
    const block = m[1];
    const rawName = block.match(/\bname:\s*"([^"]+)"/)?.[1];
    const type = block.match(/\btype:\s*"([^"]+)"/)?.[1];
    if (!rawName || !type) continue;
    const fullName = rawName === "@" ? domain : `${rawName}.${domain}`;
    const proxied = block.match(/\bproxied:\s*(true|false)/)?.[1] === "true";
    const ttl = Number(block.match(/\bttl:\s*(\d+)/)?.[1]);
    const literalContent = block.match(/\bcontent:\s*"([^"]+)"/)?.[1];
    const usesDomain = /\bcontent:\s*domain\b/.test(block);
    const usesApiIngress = /apiApp\.defaultIngress/.test(block);
    dnsRecords.push({
      name: fullName,
      type,
      proxied,
      ttl,
      content: literalContent ?? (usesDomain ? domain : null),
      contentPattern: usesApiIngress ? "\\.ondigitalocean\\.app$" : null,
    });
  }

  return {
    domain,
    zoneId: pulumiConfig.cloudflareZoneId,
    accountId: pulumiConfig.cloudflareAccountId,
    workerScriptName: scriptName,
    dnsRecords,
    workerRoutes,
    hostRoutes: Array.isArray(routesConfig.hostRoutes) ? routesConfig.hostRoutes : [],
    workerBindings,
    allowedSecretBindings: wranglerHints.allowedSecretBindings,
  };
}

/**
 * Loads the complete live-infra drift contract from repository files under `root`.
 *
 * @param {string} [root]
 */
export function loadInfraDriftContract(root = DEFAULT_ROOT) {
  const indexText = readFileSync(join(root, "infrastructure/pulumi/index.ts"), "utf-8");
  const pulumiYaml = readFileSync(join(root, "infrastructure/pulumi/Pulumi.prod.yaml"), "utf-8");
  const branchProtection = JSON.parse(
    readFileSync(join(root, "infrastructure/pulumi/github-branch-protection.json"), "utf-8")
  );
  const routesConfig = JSON.parse(
    readFileSync(join(root, "infrastructure/worker/routes-config.json"), "utf-8")
  );
  const wranglerText = readFileSync(join(root, "infrastructure/worker/wrangler.toml"), "utf-8");
  const deployServicesText = readFileSync(
    join(root, ".github/workflows/deploy-services.yml"),
    "utf-8"
  );

  const pulumiConfig = parsePulumiProdConfig(pulumiYaml);
  const deployServicesEnvs = parseDeployServicesEnvs(deployServicesText);
  const wranglerHints = parseWranglerHints(wranglerText);

  return {
    doApp: parseDoAppContract(indexText, { domain: pulumiConfig.domain, deployServicesEnvs }),
    branchProtection,
    cloudflare: parseCloudflareContract(indexText, { pulumiConfig, routesConfig, wranglerHints }),
  };
}
