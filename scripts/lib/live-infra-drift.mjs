/**
 * Pure, dependency-free diff and redaction helpers for live infrastructure
 * drift auditing (#13110).
 *
 * Security rule: NEVER emit raw env-var values (SECRET or GENERAL) or
 * Cloudflare secret_text values in any returned structure, finding message,
 * error text, JSON summary, or Markdown report.
 */

export const DRIFT_ISSUE_MARKER = "<!-- live-infra-drift-audit -->";

const EV_CIPHER_RE = /EV\[[^\]]+\]/g;
const BEARER_TOKEN_RE = /(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi;

/**
 * Redacts DO encrypted env tokens (`EV[...]`), Bearer tokens, and any explicit
 * secret values from arbitrary text (such as CLI stderr or HTTP error bodies).
 *
 * @param {unknown} input
 * @param {Iterable<string>} [secretValues]
 * @returns {string}
 */
export function redactText(input, secretValues = []) {
  let out = String(input ?? "");
  for (const secret of secretValues) {
    if (typeof secret === "string" && secret.length >= 4) {
      out = out.split(secret).join("[REDACTED]");
    }
  }
  out = out.replace(EV_CIPHER_RE, "[REDACTED]");
  out = out.replace(BEARER_TOKEN_RE, "$1[REDACTED]");
  return out;
}

/** Normalizes a DO env entry while stripping `value` completely. */
function sanitizeEnvEntry(entry) {
  const key = String(entry?.key ?? "");
  const rawType = typeof entry?.type === "string" ? entry.type.toUpperCase() : "GENERAL";
  const type = rawType === "SECRET" ? "SECRET" : "GENERAL";
  const scope = typeof entry?.scope === "string" ? entry.scope : null;
  return { key, type, scope };
}

/** Normalizes a DO App spec (raw or `{ spec }` wrapped) with all env values removed. */
export function redactDoSpec(rawSpec) {
  const spec =
    rawSpec && typeof rawSpec === "object" && rawSpec.spec && typeof rawSpec.spec === "object"
      ? rawSpec.spec
      : rawSpec;
  if (!spec || typeof spec !== "object") return null;

  const normalizeComponent = (c) => ({
    name: c?.name ?? null,
    kind: c?.kind ?? null,
    httpPort: c?.http_port ?? c?.httpPort ?? null,
    dockerfilePath: c?.dockerfile_path ?? c?.dockerfilePath ?? null,
    runCommand: c?.run_command ?? c?.runCommand ?? null,
    healthCheck: c?.health_check ?? c?.healthCheck ?? null,
    envs: Array.isArray(c?.envs) ? c.envs.map(sanitizeEnvEntry) : [],
  });

  const rawRules = spec.ingress?.rules;
  const rules = Array.isArray(rawRules)
    ? rawRules.map((r) => ({
        pathPrefix: r?.match?.path?.prefix ?? null,
        componentName: r?.component?.name ?? null,
        preservePathPrefix: Boolean(
          r?.component?.preserve_path_prefix ?? r?.component?.preservePathPrefix
        ),
      }))
    : [];

  const rawDomains = Array.isArray(spec.domains)
    ? spec.domains
    : Array.isArray(spec.domain_names)
      ? spec.domain_names
      : Array.isArray(spec.domainNames)
        ? spec.domainNames
        : [];
  const domains = rawDomains.map((d) => ({
    domain: d?.domain ?? d?.name ?? null,
    type: d?.type ?? null,
    zone: d?.zone ?? null,
  }));

  return {
    name: spec.name ?? null,
    region: spec.region ?? null,
    domains,
    ingressRules: rules,
    services: Array.isArray(spec.services) ? spec.services.map(normalizeComponent) : [],
    jobs: Array.isArray(spec.jobs) ? spec.jobs.map(normalizeComponent) : [],
  };
}

function diffEnvSets(target, liveEnvs, requiredEnvs, optionalEnvs) {
  const findings = [];
  const liveByKey = new Map(liveEnvs.map((e) => [e.key, e]));
  const expectedByKey = new Map();
  for (const e of optionalEnvs ?? []) expectedByKey.set(e.key, { ...e, required: false });
  for (const e of requiredEnvs ?? []) expectedByKey.set(e.key, { ...e, required: true });

  for (const [key, expected] of expectedByKey.entries()) {
    const live = liveByKey.get(key);
    if (!live) {
      if (expected.required) {
        findings.push({
          kind: "env-missing",
          target,
          message: `${target}: missing required env var ${key} (expected type ${expected.type})`,
        });
      }
      continue;
    }
    if (live.type !== expected.type) {
      findings.push({
        kind: "env-type-mismatch",
        target,
        message: `${target}: env var ${key} has type ${live.type}, expected ${expected.type}`,
      });
    }
  }

  for (const live of liveEnvs) {
    if (!expectedByKey.has(live.key)) {
      findings.push({
        kind: "env-unexpected",
        target,
        message: `${target}: unexpected env var ${live.key} (type ${live.type})`,
      });
    }
  }

  return findings;
}

function normalizeHealthCheck(hc) {
  if (!hc || typeof hc !== "object") return null;
  return {
    httpPath: hc.http_path ?? hc.httpPath ?? null,
    initialDelaySeconds: hc.initial_delay_seconds ?? hc.initialDelaySeconds ?? null,
    periodSeconds: hc.period_seconds ?? hc.periodSeconds ?? null,
    timeoutSeconds: hc.timeout_seconds ?? hc.timeoutSeconds ?? null,
    successThreshold: hc.success_threshold ?? hc.successThreshold ?? null,
    failureThreshold: hc.failure_threshold ?? hc.failureThreshold ?? null,
  };
}

/**
 * Pure diff of a live DigitalOcean App spec against the Pulumi-declared contract.
 * All env values are stripped before comparison.
 */
export function diffDoAppSpec(rawLiveSpec, contract) {
  const live = redactDoSpec(rawLiveSpec);
  if (!live || !live.name) {
    return {
      status: "error",
      findings: [
        {
          kind: "invalid-live-spec",
          target: "do-app",
          message: "Live DigitalOcean App spec is missing or malformed",
        },
      ],
    };
  }

  const findings = [];

  if (contract.name && live.name !== contract.name) {
    findings.push({
      kind: "app-name-mismatch",
      target: live.name,
      message: `DO App name is "${live.name}", expected "${contract.name}"`,
    });
  }
  if (contract.region && live.region !== contract.region) {
    findings.push({
      kind: "app-region-mismatch",
      target: live.name,
      message: `DO App region is "${live.region}", expected "${contract.region}"`,
    });
  }
  if (contract.primaryDomain) {
    const hasPrimary = live.domains.some(
      (d) => d.domain === contract.primaryDomain && d.type === "PRIMARY"
    );
    if (!hasPrimary) {
      findings.push({
        kind: "app-domain-mismatch",
        target: contract.primaryDomain,
        message: `DO App missing PRIMARY domain ${contract.primaryDomain}`,
      });
    }
  }

  // Ingress rules are order-sensitive in DO App Platform.
  const expectedRules = contract.ingressRules ?? [];
  const rulesMatch =
    live.ingressRules.length === expectedRules.length &&
    expectedRules.every((exp, i) => {
      const act = live.ingressRules[i];
      return (
        act.pathPrefix === exp.pathPrefix &&
        act.componentName === exp.componentName &&
        act.preservePathPrefix === exp.preservePathPrefix
      );
    });
  if (!rulesMatch) {
    const fmt = (rules) =>
      rules
        .map((r) => `${r.pathPrefix}->${r.componentName}(preserve=${r.preservePathPrefix})`)
        .join(", ");
    findings.push({
      kind: "ingress-mismatch",
      target: "ingress.rules",
      message: `Ingress rules differ (order matters).\n  Expected: [${fmt(expectedRules)}]\n  Live:     [${fmt(live.ingressRules)}]`,
    });
  }

  // Services
  const liveServicesByName = new Map(live.services.map((s) => [s.name, s]));
  const expectedServiceNames = new Set((contract.services ?? []).map((s) => s.name));
  for (const exp of contract.services ?? []) {
    const act = liveServicesByName.get(exp.name);
    if (!act) {
      findings.push({
        kind: "service-missing",
        target: exp.name,
        message: `Service "${exp.name}" is missing from live DO App spec`,
      });
      continue;
    }
    if (act.httpPort !== exp.port) {
      findings.push({
        kind: "service-port-mismatch",
        target: exp.name,
        message: `Service "${exp.name}" http_port is ${act.httpPort}, expected ${exp.port}`,
      });
    }
    if (exp.dockerfilePath && act.dockerfilePath !== exp.dockerfilePath) {
      findings.push({
        kind: "service-dockerfile-mismatch",
        target: exp.name,
        message: `Service "${exp.name}" dockerfile_path is "${act.dockerfilePath}", expected "${exp.dockerfilePath}"`,
      });
    }
    const actHc = normalizeHealthCheck(act.healthCheck);
    const expHc = exp.healthCheck ?? {};
    const hcDiffs = Object.keys(expHc).filter((k) => expHc[k] != null && actHc?.[k] !== expHc[k]);
    if (hcDiffs.length > 0) {
      findings.push({
        kind: "service-healthcheck-mismatch",
        target: exp.name,
        message: `Service "${exp.name}" health_check drift on: ${hcDiffs
          .map((k) => `${k} (live=${actHc?.[k] ?? "null"}, expected=${expHc[k]})`)
          .join(", ")}`,
      });
    }
    findings.push(...diffEnvSets(exp.name, act.envs, exp.requiredEnvs, exp.optionalEnvs));
  }
  for (const liveName of liveServicesByName.keys()) {
    if (!expectedServiceNames.has(liveName)) {
      findings.push({
        kind: "service-unexpected",
        target: liveName,
        message: `Unexpected service "${liveName}" in live DO App spec`,
      });
    }
  }

  // Migration jobs
  const liveJobsByName = new Map(live.jobs.map((j) => [j.name, j]));
  const expectedJobNames = new Set((contract.jobs ?? []).map((j) => j.name));
  for (const exp of contract.jobs ?? []) {
    const act = liveJobsByName.get(exp.name);
    if (!act) {
      findings.push({
        kind: "job-missing",
        target: exp.name,
        message: `Migration job "${exp.name}" is missing from live DO App spec`,
      });
      continue;
    }
    if (exp.kind && act.kind !== exp.kind) {
      findings.push({
        kind: "job-kind-mismatch",
        target: exp.name,
        message: `Migration job "${exp.name}" kind is "${act.kind}", expected "${exp.kind}"`,
      });
    }
    if (exp.dockerfilePath && act.dockerfilePath !== exp.dockerfilePath) {
      findings.push({
        kind: "job-dockerfile-mismatch",
        target: exp.name,
        message: `Migration job "${exp.name}" dockerfile_path is "${act.dockerfilePath}", expected "${exp.dockerfilePath}"`,
      });
    }
    if (exp.runCommand && act.runCommand !== exp.runCommand) {
      findings.push({
        kind: "job-run-command-mismatch",
        target: exp.name,
        message: `Migration job "${exp.name}" run_command is "${act.runCommand}", expected "${exp.runCommand}"`,
      });
    }
    findings.push(...diffEnvSets(exp.name, act.envs, exp.requiredEnvs, exp.optionalEnvs));
  }
  for (const liveName of liveJobsByName.keys()) {
    if (!expectedJobNames.has(liveName)) {
      findings.push({
        kind: "job-unexpected",
        target: liveName,
        message: `Unexpected job "${liveName}" in live DO App spec`,
      });
    }
  }

  return { status: findings.length === 0 ? "match" : "drift", findings };
}

function readEnabled(field) {
  if (typeof field === "boolean") return field;
  if (field && typeof field === "object" && typeof field.enabled === "boolean") {
    return field.enabled;
  }
  return null;
}

/**
 * Pure diff of GitHub `branches/main/protection` API response against
 * `infrastructure/pulumi/github-branch-protection.json`.
 */
export function diffBranchProtection(live, contract) {
  if (!live || typeof live !== "object") {
    return {
      status: "error",
      findings: [
        {
          kind: "invalid-branch-protection",
          target: contract?.pattern ?? "main",
          message: "Live GitHub branch protection response is missing or malformed",
        },
      ],
    };
  }

  const branch = contract.pattern ?? "main";
  const findings = [];

  const reviews = live.required_pull_request_reviews;
  const expReviews = contract.requiredPullRequestReviews;
  if (expReviews === null) {
    // `null` declares that main requires no pull request reviews (#14192).
    if (reviews && typeof reviews === "object") {
      findings.push({
        kind: "reviews-unexpected",
        target: branch,
        message: `required_pull_request_reviews is enabled on "${branch}", contract declares none`,
      });
    }
  } else if (expReviews) {
    if (!reviews || typeof reviews !== "object") {
      findings.push({
        kind: "reviews-missing",
        target: branch,
        message: `required_pull_request_reviews is not enabled on "${branch}"`,
      });
    } else {
      if (reviews.required_approving_review_count !== expReviews.requiredApprovingReviewCount) {
        findings.push({
          kind: "review-count-mismatch",
          target: branch,
          message: `required_approving_review_count is ${reviews.required_approving_review_count}, expected ${expReviews.requiredApprovingReviewCount}`,
        });
      }
      if (reviews.dismiss_stale_reviews !== expReviews.dismissStaleReviews) {
        findings.push({
          kind: "dismiss-stale-mismatch",
          target: branch,
          message: `dismiss_stale_reviews is ${reviews.dismiss_stale_reviews}, expected ${expReviews.dismissStaleReviews}`,
        });
      }
    }
  }

  const checks = live.required_status_checks;
  const expChecks = contract.requiredStatusChecks;
  if (expChecks) {
    if (!checks || typeof checks !== "object") {
      findings.push({
        kind: "status-checks-missing",
        target: branch,
        message: `required_status_checks is not enabled on "${branch}"`,
      });
    } else {
      if (checks.strict !== expChecks.strict) {
        findings.push({
          kind: "status-checks-strict-mismatch",
          target: branch,
          message: `required_status_checks.strict is ${checks.strict}, expected ${expChecks.strict}`,
        });
      }
      const liveContexts = Array.isArray(checks.contexts)
        ? checks.contexts
        : Array.isArray(checks.checks)
          ? checks.checks.map((c) => c?.context).filter(Boolean)
          : [];
      const liveSet = new Set(liveContexts);
      const expSet = new Set(expChecks.contexts ?? []);
      for (const ctx of [...expSet].sort()) {
        if (!liveSet.has(ctx)) {
          findings.push({
            kind: "status-check-missing",
            target: branch,
            message: `Missing required status check context: "${ctx}"`,
          });
        }
      }
      for (const ctx of [...liveSet].sort()) {
        if (!expSet.has(ctx)) {
          findings.push({
            kind: "status-check-extra",
            target: branch,
            message: `Unexpected required status check context: "${ctx}"`,
          });
        }
      }
    }
  }

  const boolChecks = [
    ["enforce_admins", "enforce-admins-mismatch", contract.enforceAdmins],
    ["required_linear_history", "linear-history-mismatch", contract.requiredLinearHistory],
    ["allow_force_pushes", "force-pushes-mismatch", contract.allowsForcePushes],
    ["allow_deletions", "deletions-mismatch", contract.allowsDeletions],
  ];
  for (const [key, kind, expected] of boolChecks) {
    if (typeof expected !== "boolean") continue;
    const actual = readEnabled(live[key]);
    if (actual !== expected) {
      findings.push({
        kind,
        target: branch,
        message: `${key} is ${String(actual)}, expected ${expected}`,
      });
    }
  }

  return { status: findings.length === 0 ? "match" : "drift", findings };
}

function describeBindingConfig(b) {
  switch (b.type) {
    case "plain_text":
      return `text=${b.text ?? ""}`;
    case "service":
      return `service=${b.service ?? ""}`;
    case "kv_namespace":
      return `namespace_id=${b.namespace_id ?? b.namespaceId ?? ""}`;
    case "analytics_engine":
      return `dataset=${b.dataset ?? ""}`;
    case "ratelimit":
      return `namespace_id=${b.namespace_id ?? b.namespaceId ?? ""} limit=${b.simple?.limit ?? ""} period=${b.simple?.period ?? ""}`;
    default:
      return "";
  }
}

/**
 * Pure diff of read-only Cloudflare state (DNS records, Worker routes including
 * hostRoutes like eat-sheet.com, and Worker bindings) against Pulumi +
 * routes-config.json. Never emits `secret_text` binding values.
 */
export function diffCloudflareState(liveState, contract) {
  if (!liveState || typeof liveState !== "object") {
    return {
      status: "error",
      findings: [
        {
          kind: "invalid-cloudflare-state",
          target: "cloudflare",
          message: "Live Cloudflare state is missing or malformed",
        },
      ],
    };
  }

  const findings = [];
  let hasError = false;

  // 1. DNS records (only compare records declared in Pulumi; unrelated MX/TXT records are ignored)
  const liveDns = Array.isArray(liveState.dnsRecords) ? liveState.dnsRecords : [];
  for (const exp of contract.dnsRecords ?? []) {
    const matches = liveDns.filter(
      (r) =>
        String(r?.name ?? "").toLowerCase() === exp.name.toLowerCase() &&
        String(r?.type ?? "").toUpperCase() === exp.type.toUpperCase()
    );
    if (matches.length === 0) {
      findings.push({
        kind: "dns-missing",
        target: `${exp.type} ${exp.name}`,
        message: `Missing DNS record ${exp.type} ${exp.name}`,
      });
      continue;
    }
    const act = matches[0];
    if (exp.content != null && act.content !== exp.content) {
      findings.push({
        kind: "dns-content-mismatch",
        target: `${exp.type} ${exp.name}`,
        message: `DNS ${exp.type} ${exp.name} content is "${act.content}", expected "${exp.content}"`,
      });
    } else if (
      exp.contentPattern &&
      !new RegExp(exp.contentPattern).test(String(act.content ?? ""))
    ) {
      findings.push({
        kind: "dns-content-mismatch",
        target: `${exp.type} ${exp.name}`,
        message: `DNS ${exp.type} ${exp.name} content "${act.content}" does not match /${exp.contentPattern}/`,
      });
    }
    if (typeof exp.proxied === "boolean" && act.proxied !== exp.proxied) {
      findings.push({
        kind: "dns-proxied-mismatch",
        target: `${exp.type} ${exp.name}`,
        message: `DNS ${exp.type} ${exp.name} proxied is ${act.proxied}, expected ${exp.proxied}`,
      });
    }
    if (typeof exp.ttl === "number" && act.ttl !== exp.ttl) {
      findings.push({
        kind: "dns-ttl-mismatch",
        target: `${exp.type} ${exp.name}`,
        message: `DNS ${exp.type} ${exp.name} ttl is ${act.ttl}, expected ${exp.ttl}`,
      });
    }
  }

  // 2. Worker routes in primary zone
  const routesByZone = liveState.workerRoutesByZone ?? {};
  const primaryRoutes = routesByZone[contract.domain];
  if (!Array.isArray(primaryRoutes)) {
    hasError = true;
    findings.push({
      kind: "primary-route-zone-missing",
      target: contract.domain,
      message: `Live Worker routes for primary zone "${contract.domain}" are missing`,
    });
  } else {
    const expByPattern = new Map((contract.workerRoutes ?? []).map((r) => [r.pattern, r]));
    const liveByPattern = new Map(primaryRoutes.map((r) => [r.pattern, r]));
    for (const [pattern, exp] of expByPattern.entries()) {
      const act = liveByPattern.get(pattern);
      if (!act) {
        findings.push({
          kind: "worker-route-missing",
          target: pattern,
          message: `Missing Worker route "${pattern}" -> "${exp.script}"`,
        });
      } else if (act.script !== exp.script) {
        findings.push({
          kind: "worker-route-script-mismatch",
          target: pattern,
          message: `Worker route "${pattern}" targets "${act.script}", expected "${exp.script}"`,
        });
      }
    }
    for (const act of primaryRoutes) {
      if (act.script === contract.workerScriptName && !expByPattern.has(act.pattern)) {
        findings.push({
          kind: "worker-route-unexpected",
          target: act.pattern,
          message: `Unexpected Worker route "${act.pattern}" targeting "${contract.workerScriptName}"`,
        });
      }
    }
  }

  // 3. Host routes from routes-config.json (e.g., eat-sheet.com)
  for (const hr of contract.hostRoutes ?? []) {
    const zoneRoutes = routesByZone[hr.host];
    if (!Array.isArray(zoneRoutes)) {
      hasError = true;
      findings.push({
        kind: "host-route-zone-missing",
        target: hr.host,
        message: `Live Worker routes for hostRoute zone "${hr.host}" are unavailable`,
      });
      continue;
    }
    const matching = zoneRoutes.filter(
      (r) => typeof r?.pattern === "string" && r.pattern.includes(hr.host)
    );
    if (matching.length === 0) {
      findings.push({
        kind: "host-route-missing",
        target: hr.host,
        message: `Missing Worker route for hostRoute "${hr.host}" -> "${contract.workerScriptName}"`,
      });
    } else if (!matching.some((r) => r.script === contract.workerScriptName)) {
      findings.push({
        kind: "host-route-script-mismatch",
        target: hr.host,
        message: `HostRoute "${hr.host}" routes to [${matching.map((r) => r.script).join(", ")}], expected "${contract.workerScriptName}"`,
      });
    }
  }

  // 4. Worker bindings (never inspect or emit secret_text values)
  const liveBindings = Array.isArray(liveState.workerBindings) ? liveState.workerBindings : [];
  const liveByName = new Map(liveBindings.map((b) => [b.name, b]));
  const expByName = new Map((contract.workerBindings ?? []).map((b) => [b.name, b]));
  const allowedSecrets = new Set(contract.allowedSecretBindings ?? []);

  for (const [name, exp] of expByName.entries()) {
    const act = liveByName.get(name);
    if (!act) {
      findings.push({
        kind: "binding-missing",
        target: name,
        message: `Missing Worker binding "${name}" (type ${exp.type})`,
      });
      continue;
    }
    if (act.type !== exp.type) {
      findings.push({
        kind: "binding-type-mismatch",
        target: name,
        message: `Worker binding "${name}" has type "${act.type}", expected "${exp.type}"`,
      });
      continue;
    }
    if (exp.type === "kv_namespace" && !exp.namespaceId) continue;
    const actDesc = describeBindingConfig(act);
    const expDesc = describeBindingConfig(exp);
    if (actDesc !== expDesc) {
      findings.push({
        kind: "binding-config-mismatch",
        target: name,
        message: `Worker binding "${name}" differs (live: ${actDesc}; expected: ${expDesc})`,
      });
    }
  }

  for (const act of liveBindings) {
    if (expByName.has(act.name)) continue;
    if (act.type === "secret_text" && allowedSecrets.has(act.name)) continue;
    findings.push({
      kind: "binding-unexpected",
      target: act.name,
      message: `Unexpected Worker binding "${act.name}" (type ${act.type})`,
    });
  }

  return {
    status: hasError ? "error" : findings.length === 0 ? "match" : "drift",
    findings,
  };
}

/**
 * Combines the three audit sections into a single summary report.
 * Precedence: error > drift > match.
 */
export function buildDriftReport({ timestamp, doApp, branchProtection, cloudflare }) {
  const sections = { doApp, branchProtection, cloudflare };
  const statuses = Object.values(sections).map((s) => s?.status ?? "error");
  const status = statuses.includes("error")
    ? "error"
    : statuses.includes("drift")
      ? "drift"
      : "match";
  const findingCount = Object.values(sections).reduce(
    (sum, s) => sum + (Array.isArray(s?.findings) ? s.findings.length : 0),
    0
  );
  return { timestamp, status, findingCount, sections };
}

/** Formats a redacted Markdown issue/summary body for a drift report. */
export function formatDriftMarkdown(report, { runUrl } = {}) {
  const lines = [
    DRIFT_ISSUE_MARKER,
    "",
    "## Live Infrastructure Drift Audit",
    "",
    `**Status:** \`${report.status}\``,
    `**Findings:** ${report.findingCount}`,
    `**Checked at:** ${report.timestamp}`,
  ];
  if (runUrl) lines.push(`**Workflow run:** ${runUrl}`);
  lines.push("");

  const labels = [
    ["doApp", "DigitalOcean App Platform"],
    ["branchProtection", "GitHub `main` Branch Protection"],
    ["cloudflare", "Cloudflare (DNS, Worker Routes, Worker Bindings)"],
  ];
  for (const [key, title] of labels) {
    const section = report.sections[key];
    lines.push(`### ${title} — \`${section.status}\``);
    lines.push("");
    if (section.findings.length === 0) {
      lines.push("No drift detected.");
    } else {
      for (const f of section.findings) {
        lines.push(`- **[${f.kind}]** \`${f.target}\`: ${redactText(f.message)}`);
      }
    }
    lines.push("");
  }

  lines.push(
    "---",
    "*This report is strictly read-only and redacts all env-var and Worker secret values.*"
  );
  return `${lines.join("\n")}\n`;
}
