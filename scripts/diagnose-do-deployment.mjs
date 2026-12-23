#!/usr/bin/env node

/**
 * diagnose-do-deployment.mjs — best-effort failure diagnostics for DigitalOcean
 * App Platform deployments in `.github/workflows/deploy-services.yml`.
 *
 * When `doctl apps create-deployment --wait` fails with opaque errors such as
 * `BuildJobTerminated`, it prints only the summary phase and hides per-component
 * failing steps and build/deploy logs. This script fetches the failing
 * deployment JSON and tails relevant component logs to stdout and
 * `$GITHUB_STEP_SUMMARY` (when set), always exiting 0 so diagnostics never mask
 * the original deploy failure.
 *
 * Zero workspace or third-party dependencies so `deploy-services.yml` can run
 * it without `pnpm install`.
 */

import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const FAILURE_PHASES = new Set(["ERROR", "CANCELED", "FAILED", "SUPERSEDED"]);
const MAX_COMPONENT_LOG_CHARS = 8_000;
const DEFAULT_TAIL = 80;

/**
 * Extract the first deployment UUID from `doctl apps create-deployment` output.
 * @param {string | undefined | null} deployOutput
 * @returns {string | null}
 */
export function extractDeploymentId(deployOutput) {
  if (!deployOutput) return null;
  const match = String(deployOutput).match(UUID_RE);
  return match ? match[0] : null;
}

/**
 * Pick the deployment to diagnose from a list returned by `doctl`.
 * @param {Array<Record<string, any>> | null | undefined} deployments
 * @param {string | null | undefined} [preferredId]
 * @returns {Record<string, any> | null}
 */
export function selectFailedDeployment(deployments, preferredId = null) {
  if (!Array.isArray(deployments) || deployments.length === 0) return null;
  if (preferredId) {
    const exact = deployments.find((d) => d?.id === preferredId);
    if (exact) return exact;
  }

  const byNewest = [...deployments].sort((a, b) => {
    const ta = Date.parse(a?.created_at ?? "") || 0;
    const tb = Date.parse(b?.created_at ?? "") || 0;
    return tb - ta;
  });

  const failed = byNewest.find((d) => FAILURE_PHASES.has(String(d?.phase ?? "").toUpperCase()));
  return failed ?? byNewest[0];
}

function collectFailingSteps(steps, out) {
  if (!Array.isArray(steps)) return;
  for (const step of steps) {
    const status = String(step?.status ?? "").toUpperCase();
    if (status === "ERROR" || status === "CANCELED") {
      out.push({
        name: step?.name ?? "unknown",
        component_name: step?.component_name ?? null,
        status,
        reasonCode: step?.reason?.code ?? null,
        reasonMessage: step?.reason?.message ?? null,
      });
    }
    if (Array.isArray(step?.steps)) {
      collectFailingSteps(step.steps, out);
    }
  }
}

function inferLogType(stepName) {
  return /\b(deploy|run)\b/i.test(String(stepName ?? "")) ? "deploy" : "build";
}

/**
 * Summarize failing steps and choose which components/log types to inspect.
 * @param {Record<string, any>} deployment
 */
export function summarizeDeployment(deployment) {
  const failingSteps = [];
  collectFailingSteps(deployment?.progress?.steps, failingSteps);

  const componentsToInspect = [];
  const seen = new Set();

  for (const step of failingSteps) {
    if (!step.component_name) continue;
    const logType = inferLogType(step.name);
    const key = `${step.component_name}:${logType}`;
    if (seen.has(key)) continue;
    seen.add(key);
    componentsToInspect.push({ component: step.component_name, logType });
  }

  if (componentsToInspect.length === 0) {
    const spec = deployment?.spec ?? {};
    for (const group of [spec.services, spec.jobs, spec.workers]) {
      if (!Array.isArray(group)) continue;
      for (const item of group) {
        if (!item?.name) continue;
        const key = `${item.name}:build`;
        if (seen.has(key)) continue;
        seen.add(key);
        componentsToInspect.push({ component: item.name, logType: "build" });
      }
    }
  }

  return {
    id: deployment?.id ?? "unknown",
    phase: deployment?.phase ?? "unknown",
    cause: deployment?.cause ?? "unknown",
    failingSteps,
    componentsToInspect,
  };
}

function truncateLog(text) {
  const str = String(text);
  if (str.length <= MAX_COMPONENT_LOG_CHARS) return str;
  const omitted = str.length - MAX_COMPONENT_LOG_CHARS;
  return `... (${omitted} characters truncated) ...\n${str.slice(-MAX_COMPONENT_LOG_CHARS)}`;
}

/**
 * Format deployment diagnostics as markdown suitable for logs and step summary.
 * @param {ReturnType<typeof summarizeDeployment>} summary
 * @param {Record<string, string>} logsByComponent keyed by `${component}:${logType}`
 * @returns {string}
 */
export function formatDiagnosticsMarkdown(summary, logsByComponent = {}) {
  const lines = [
    "### DigitalOcean Deployment Diagnostics",
    "",
    `- **Deployment ID:** \`${summary.id}\``,
    `- **Phase:** \`${summary.phase}\``,
    `- **Cause:** ${summary.cause}`,
    "",
  ];

  if (summary.failingSteps.length > 0) {
    lines.push("#### Failing Steps", "");
    for (const step of summary.failingSteps) {
      const comp = step.component_name ? ` (\`${step.component_name}\`)` : "";
      const code = step.reasonCode ? ` — \`${step.reasonCode}\`` : "";
      const msg = step.reasonMessage ? `: ${step.reasonMessage}` : "";
      lines.push(`- **${step.name}**${comp} [${step.status}]${code}${msg}`);
    }
    lines.push("");
  }

  if (summary.componentsToInspect.length > 0) {
    lines.push("#### Component Logs", "");
    for (const { component, logType } of summary.componentsToInspect) {
      lines.push(`##### \`${component}\` (${logType})`);
      const raw = logsByComponent[`${component}:${logType}`];
      if (!raw || !String(raw).trim()) {
        lines.push("_No logs available._", "");
      } else {
        lines.push("```text", truncateLog(raw).trimEnd(), "```", "");
      }
    }
  }

  return `${lines.join("\n").trimEnd()}\n`;
}

function parseArgs(argv) {
  let appId = null;
  let outputFile = null;
  let tail = DEFAULT_TAIL;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--app-id" && argv[i + 1]) {
      appId = argv[++i];
    } else if (arg === "--output-file" && argv[i + 1]) {
      outputFile = argv[++i];
    } else if (arg === "--tail" && argv[i + 1]) {
      const parsed = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(parsed) && parsed > 0) tail = parsed;
    }
  }

  return { appId, outputFile, tail };
}

function defaultExecDoctl(args) {
  return execFileSync("doctl", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 10 * 1024 * 1024,
  });
}

/**
 * Run best-effort diagnostics against DigitalOcean App Platform. Always returns 0.
 * @param {string[]} argv
 * @param {{
 *   execDoctl?: (args: string[]) => string;
 *   stdout?: (text: string) => void;
 *   stderr?: (text: string) => void;
 *   appendFile?: (path: string, data: string) => void;
 *   readFile?: (path: string) => string;
 *   summaryPath?: string | null;
 * }} [deps]
 * @returns {number}
 */
export function runDiagnostics(argv, deps = {}) {
  const execDoctl = deps.execDoctl ?? defaultExecDoctl;
  const stdout = deps.stdout ?? ((text) => process.stdout.write(text));
  const stderr = deps.stderr ?? ((text) => process.stderr.write(text));
  const appendFile = deps.appendFile ?? ((path, data) => appendFileSync(path, data, "utf8"));
  const readFile = deps.readFile ?? ((path) => readFileSync(path, "utf8"));
  const summaryPath =
    "summaryPath" in deps ? deps.summaryPath : (process.env.GITHUB_STEP_SUMMARY ?? null);

  try {
    const { appId, outputFile, tail } = parseArgs(argv);
    if (!appId) {
      stderr("diagnose-do-deployment: missing --app-id\n");
      return 0;
    }

    let preferredId = null;
    if (outputFile) {
      try {
        preferredId = extractDeploymentId(readFile(outputFile));
      } catch (err) {
        stderr(`diagnose-do-deployment: could not read output file: ${err?.message ?? err}\n`);
      }
    }

    let deployment = null;
    if (preferredId) {
      const raw = execDoctl(["apps", "get-deployment", appId, preferredId, "--output", "json"]);
      deployment = JSON.parse(raw);
    } else {
      const raw = execDoctl(["apps", "list-deployments", appId, "--output", "json"]);
      deployment = selectFailedDeployment(JSON.parse(raw), preferredId);
    }

    if (!deployment) {
      stderr("diagnose-do-deployment: no deployments found to inspect\n");
      return 0;
    }

    const summary = summarizeDeployment(deployment);
    const logsByComponent = {};
    for (const { component, logType } of summary.componentsToInspect) {
      const key = `${component}:${logType}`;
      try {
        logsByComponent[key] = execDoctl([
          "apps",
          "logs",
          appId,
          component,
          "--deployment",
          summary.id,
          "--type",
          logType,
          "--tail",
          String(tail),
        ]);
      } catch (err) {
        logsByComponent[key] = `(unable to fetch logs: ${err?.message ?? err})`;
      }
    }

    const markdown = formatDiagnosticsMarkdown(summary, logsByComponent);
    stdout(markdown);
    if (summaryPath) {
      try {
        appendFile(summaryPath, `${markdown}\n`);
      } catch (err) {
        stderr(`diagnose-do-deployment: could not append step summary: ${err?.message ?? err}\n`);
      }
    }
  } catch (err) {
    stderr(`diagnose-do-deployment: warning: ${err?.message ?? err}\n`);
  }

  return 0;
}

function isMainModule() {
  try {
    if (!process.argv[1]) return false;
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return false;
  }
}

if (isMainModule()) {
  process.exit(runDiagnostics(process.argv.slice(2)));
}
