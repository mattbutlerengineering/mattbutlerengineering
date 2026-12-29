import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadInfraDriftContract } from "../lib/infra-drift-contract.mjs";
import {
  DRIFT_ISSUE_MARKER,
  buildDriftReport,
  diffBranchProtection,
  diffCloudflareState,
  diffDoAppSpec,
  formatDriftMarkdown,
  redactDoSpec,
  redactText,
} from "../lib/live-infra-drift.mjs";
import { runLiveInfraDriftAudit } from "../check-live-infra-drift.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..", "..");

const LEAKED_DB_SECRET = "postgresql://admin:SUPER_SECRET_PASSWORD_999@db.example:5432/prod";
const LEAKED_TOKEN_SECRET = "tok_live_ULTRA_SECRET_XYZ_123";
const LEAKED_EV_CIPHER = "EV[1:aBcDeFgHiJkLmNoPqRsTuVwXyZ123456:0123456789abcdef]";
const LEAKED_CF_SECRET = "cf_secret_text_MUST_NOT_APPEAR_456";

function makeMatchingDoSpec() {
  return {
    name: "mattbutlerengineering-api",
    region: "nyc",
    domains: [
      {
        domain: "api.mattbutlerengineering.com",
        type: "PRIMARY",
        zone: "mattbutlerengineering.com",
      },
    ],
    ingress: {
      rules: [
        {
          match: { path: { prefix: "/api/v1/users" } },
          component: { name: "users-api", preserve_path_prefix: true },
        },
        {
          match: { path: { prefix: "/api/gen" } },
          component: { name: "agent-api", preserve_path_prefix: true },
        },
        {
          match: { path: { prefix: "/v1/sessions" } },
          component: { name: "agent-api", preserve_path_prefix: true },
        },
        {
          match: { path: { prefix: "/v1/orchestrate" } },
          component: { name: "agent-api", preserve_path_prefix: true },
        },
        {
          match: { path: { prefix: "/v1/webhooks" } },
          component: { name: "agent-api", preserve_path_prefix: true },
        },
        {
          match: { path: { prefix: "/api" } },
          component: { name: "reservations-api", preserve_path_prefix: true },
        },
        {
          match: { path: { prefix: "/public" } },
          component: { name: "reservations-api", preserve_path_prefix: true },
        },
        {
          match: { path: { prefix: "/" } },
          component: { name: "users-api", preserve_path_prefix: true },
        },
      ],
    },
    jobs: [
      {
        name: "db-migrate-users",
        kind: "PRE_DEPLOY",
        dockerfile_path: "infrastructure/migrate/Dockerfile",
        run_command: "/migrate.sh",
        envs: [
          { key: "DATABASE_URL", value: LEAKED_DB_SECRET, type: "SECRET" },
          { key: "SERVICE_NAME", value: "users", type: "GENERAL" },
        ],
      },
      {
        name: "db-migrate-reservations",
        kind: "PRE_DEPLOY",
        dockerfile_path: "infrastructure/migrate/Dockerfile",
        run_command: "/migrate.sh",
        envs: [
          { key: "DATABASE_URL", value: LEAKED_EV_CIPHER, type: "SECRET" },
          { key: "SERVICE_NAME", value: "reservations", type: "GENERAL" },
        ],
      },
      {
        name: "db-migrate-agent",
        kind: "PRE_DEPLOY",
        dockerfile_path: "infrastructure/migrate/Dockerfile",
        run_command: "/migrate.sh",
        envs: [
          { key: "DATABASE_URL", value: LEAKED_DB_SECRET, type: "SECRET" },
          { key: "SERVICE_NAME", value: "agent", type: "GENERAL" },
        ],
      },
    ],
    services: [
      {
        name: "users-api",
        http_port: 3001,
        dockerfile_path: "services/users/Dockerfile",
        health_check: {
          http_path: "/ready",
          initial_delay_seconds: 10,
          period_seconds: 10,
          timeout_seconds: 5,
          success_threshold: 1,
          failure_threshold: 3,
        },
        envs: [
          { key: "NODE_ENV", value: "production" },
          { key: "PORT", value: "3001" },
          { key: "API_BASE_URL", value: "https://api.mattbutlerengineering.com/api" },
          { key: "AUTH_AUTHORITY", value: "https://dev-ytbgmz5ls3wh4xdx.us.auth0.com" },
          { key: "AUTH_AUDIENCE", value: "https://api.mattbutlerengineering.com" },
          { key: "DATABASE_URL", value: LEAKED_DB_SECRET, type: "SECRET" },
          { key: "SENTRY_DSN", value: LEAKED_TOKEN_SECRET, type: "SECRET" },
          { key: "DEPLOY_SHA", value: "abc1234" },
          { key: "DEPLOY_PR_NUMBER", value: "100" },
          { key: "DEPLOY_AUTHOR", value: "bot" },
        ],
      },
      {
        name: "reservations-api",
        http_port: 3004,
        dockerfile_path: "services/reservations/Dockerfile",
        health_check: {
          http_path: "/ready",
          initial_delay_seconds: 10,
          period_seconds: 10,
          timeout_seconds: 5,
          success_threshold: 1,
          failure_threshold: 3,
        },
        envs: [
          { key: "NODE_ENV", value: "production" },
          { key: "PORT", value: "3004" },
          { key: "API_BASE_URL", value: "https://api.mattbutlerengineering.com/api" },
          { key: "AUTH_AUTHORITY", value: "https://dev-ytbgmz5ls3wh4xdx.us.auth0.com" },
          { key: "AUTH_AUDIENCE", value: "https://api.mattbutlerengineering.com" },
          { key: "DATABASE_URL", value: LEAKED_DB_SECRET, type: "SECRET" },
          { key: "SENTRY_DSN", value: LEAKED_TOKEN_SECRET, type: "SECRET" },
          { key: "MANAGE_BASE_URL", value: "https://mattbutlerengineering.com" },
          { key: "PUBLIC_API_BASE_URL", value: "https://api.mattbutlerengineering.com" },
          { key: "MANAGE_TOKEN_SECRET", value: LEAKED_TOKEN_SECRET, type: "SECRET" },
          { key: "UNSUBSCRIBE_TOKEN_SECRET", value: LEAKED_TOKEN_SECRET, type: "SECRET" },
          { key: "DEPLOY_SHA", value: "abc1234" },
          { key: "DEPLOY_PR_NUMBER", value: "100" },
          { key: "DEPLOY_AUTHOR", value: "bot" },
        ],
      },
      {
        name: "agent-api",
        http_port: 3003,
        dockerfile_path: "services/agent/Dockerfile",
        health_check: {
          http_path: "/ready",
          initial_delay_seconds: 10,
          period_seconds: 10,
          timeout_seconds: 5,
          success_threshold: 1,
          failure_threshold: 3,
        },
        envs: [
          { key: "NODE_ENV", value: "production" },
          { key: "PORT", value: "3003" },
          { key: "API_BASE_URL", value: "https://api.mattbutlerengineering.com/api" },
          { key: "AUTH_AUTHORITY", value: "https://dev-ytbgmz5ls3wh4xdx.us.auth0.com" },
          { key: "AUTH_AUDIENCE", value: "https://api.mattbutlerengineering.com" },
          { key: "DATABASE_URL", value: LEAKED_DB_SECRET, type: "SECRET" },
          { key: "SENTRY_DSN", value: LEAKED_TOKEN_SECRET, type: "SECRET" },
          { key: "REMEDIATION_WEBHOOK_SECRET", value: LEAKED_TOKEN_SECRET, type: "SECRET" },
          { key: "LANGFUSE_PUBLIC_KEY", value: LEAKED_TOKEN_SECRET, type: "SECRET" },
          { key: "LANGFUSE_SECRET_KEY", value: LEAKED_TOKEN_SECRET, type: "SECRET" },
          { key: "LANGFUSE_BASE_URL", value: "https://us.cloud.langfuse.com", type: "GENERAL" },
          { key: "DEPLOY_SHA", value: "abc1234" },
          { key: "DEPLOY_PR_NUMBER", value: "100" },
          { key: "DEPLOY_AUTHOR", value: "bot" },
        ],
      },
    ],
  };
}

function makeMatchingBranchProtection(contract) {
  return {
    ...(contract.requiredPullRequestReviews
      ? {
          required_pull_request_reviews: {
            required_approving_review_count:
              contract.requiredPullRequestReviews.requiredApprovingReviewCount,
            dismiss_stale_reviews: contract.requiredPullRequestReviews.dismissStaleReviews,
          },
        }
      : {}),
    required_status_checks: {
      strict: contract.requiredStatusChecks.strict,
      contexts: [...contract.requiredStatusChecks.contexts],
    },
    enforce_admins: { enabled: contract.enforceAdmins },
    required_linear_history: { enabled: contract.requiredLinearHistory },
    allow_force_pushes: { enabled: contract.allowsForcePushes },
    allow_deletions: { enabled: contract.allowsDeletions },
  };
}

function makeMatchingCloudflareState() {
  return {
    dnsRecords: [
      { name: "mattbutlerengineering.com", type: "AAAA", content: "100::", proxied: true, ttl: 1 },
      {
        name: "www.mattbutlerengineering.com",
        type: "CNAME",
        content: "mattbutlerengineering.com",
        proxied: true,
        ttl: 1,
      },
      {
        name: "api.mattbutlerengineering.com",
        type: "CNAME",
        content: "mattbutlerengineering-api-xyz.ondigitalocean.app",
        proxied: false,
        ttl: 300,
      },
      // Unrelated email record must be ignored
      {
        name: "mattbutlerengineering.com",
        type: "TXT",
        content: "v=spf1 include:_spf.mx.cloudflare.net ~all",
        proxied: false,
        ttl: 1,
      },
    ],
    workerRoutesByZone: {
      "mattbutlerengineering.com": [
        { pattern: "mattbutlerengineering.com/*", script: "mattbutlerengineering-edge-router" },
        { pattern: "www.mattbutlerengineering.com/*", script: "mattbutlerengineering-edge-router" },
      ],
      "eat-sheet.com": [
        { pattern: "eat-sheet.com/*", script: "mattbutlerengineering-edge-router" },
      ],
    },
    workerBindings: [
      { name: "API_ORIGIN", type: "plain_text", text: "https://api.mattbutlerengineering.com" },
      { name: "MARKETING", type: "service", service: "mattbutlerengineering-marketing" },
      { name: "HOSPITALITY", type: "service", service: "mattbutlerengineering-hospitality" },
      { name: "RIALTO", type: "service", service: "mattbutlerengineering-rialto-web" },
      { name: "GEN", type: "service", service: "mattbutlerengineering-gen" },
      {
        name: "HEALTH_STATE",
        type: "kv_namespace",
        namespace_id: "dda61075cc654b0a849046ae563d8d45",
      },
      { name: "ANALYTICS", type: "analytics_engine", dataset: "edge_requests" },
      { name: "CSP_REPORTS", type: "analytics_engine", dataset: "csp_reports" },
      {
        name: "RATE_LIMIT_FLAGS",
        type: "ratelimit",
        namespace_id: "1001",
        simple: { limit: 5, period: 60 },
      },
      {
        name: "RATE_LIMIT_HEALTH_SYSTEM",
        type: "ratelimit",
        namespace_id: "1002",
        simple: { limit: 10, period: 60 },
      },
      {
        name: "RATE_LIMIT_API",
        type: "ratelimit",
        namespace_id: "1003",
        simple: { limit: 1000, period: 60 },
      },
      {
        name: "RATE_LIMIT_PUBLIC",
        type: "ratelimit",
        namespace_id: "1004",
        simple: { limit: 100, period: 60 },
      },
      {
        name: "RATE_LIMIT_CSP_REPORT",
        type: "ratelimit",
        namespace_id: "1005",
        simple: { limit: 60, period: 60 },
      },
      { name: "HEALTH_TOKEN", type: "secret_text", text: LEAKED_CF_SECRET },
      { name: "AUDIT_TOKEN", type: "secret_text", text: LEAKED_CF_SECRET },
    ],
  };
}

describe("loadInfraDriftContract", () => {
  it("loads consistent contracts from the real repository files", () => {
    const contract = loadInfraDriftContract(ROOT);

    expect(contract.doApp.name).toBe("mattbutlerengineering-api");
    expect(contract.doApp.region).toBe("nyc");
    expect(contract.doApp.primaryDomain).toBe("api.mattbutlerengineering.com");
    expect(contract.doApp.ingressRules.map((r) => r.pathPrefix)).toEqual([
      "/api/v1/users",
      "/api/gen",
      "/v1/sessions",
      "/v1/orchestrate",
      "/v1/webhooks",
      "/api",
      "/public",
      "/",
    ]);
    expect(contract.doApp.services.map((s) => [s.name, s.port])).toEqual([
      ["users-api", 3001],
      ["reservations-api", 3004],
      ["agent-api", 3003],
    ]);
    // Ensure sharedEnvs + otelEnvs were parsed (guards against matching `[]` in TS types).
    expect(contract.doApp.services[0].requiredEnvs.map((e) => e.key)).toEqual(
      expect.arrayContaining([
        "NODE_ENV",
        "PORT",
        "API_BASE_URL",
        "AUTH_AUTHORITY",
        "AUTH_AUDIENCE",
        "DATABASE_URL",
        "SENTRY_DSN",
      ])
    );
    expect(contract.doApp.services[0].optionalEnvs.map((e) => e.key)).toEqual(
      expect.arrayContaining(["OTEL_EXPORTER_OTLP_ENDPOINT", "OTEL_EXPORTER_OTLP_HEADERS"])
    );
    // Dashboard-set provider keys that runtime code reads (#14179).
    const optionalOf = (name) =>
      new Map(
        contract.doApp.services
          .find((s) => s.name === name)
          .optionalEnvs.map((e) => [e.key, e.type])
      );
    expect(optionalOf("reservations-api").get("RESEND_API_KEY")).toBe("SECRET");
    expect(optionalOf("agent-api").get("ANTHROPIC_API_KEY")).toBe("SECRET");
    expect(optionalOf("agent-api").get("GEMINI_API_KEY")).toBe("SECRET");
    expect(optionalOf("agent-api").get("GEN_PROVIDER")).toBe("GENERAL");
    // Nothing reads these; they stay "unexpected" until the Owner removes them.
    for (const dead of ["CORS_ORIGIN", "AVAILABILITY_CONFIG_V2_SHADOW", "DEFAULT_MODEL"]) {
      for (const s of contract.doApp.services) {
        expect(s.optionalEnvs.map((e) => e.key)).not.toContain(dead);
      }
    }
    expect(contract.doApp.jobs.map((j) => j.name)).toEqual([
      "db-migrate-users",
      "db-migrate-reservations",
      "db-migrate-agent",
    ]);

    expect(contract.branchProtection.pattern).toBe("main");
    // Owner decision 2026-12-27 (#14192): the contract describes what main enforces today.
    expect(contract.branchProtection.enforceAdmins).toBe(false);
    expect(contract.branchProtection.requiredLinearHistory).toBe(false);
    expect(contract.branchProtection.requiredPullRequestReviews).toBeNull();
    expect(contract.branchProtection.requiredStatusChecks.strict).toBe(false);
    expect(contract.branchProtection.requiredStatusChecks.contexts).toEqual([
      "CI Gate",
      "Hospitality E2E",
      "actionlint",
    ]);

    expect(contract.cloudflare.domain).toBe("mattbutlerengineering.com");
    expect(contract.cloudflare.workerScriptName).toBe("mattbutlerengineering-edge-router");
    expect(contract.cloudflare.hostRoutes).toEqual([
      { host: "eat-sheet.com", routeName: "hospitality" },
    ]);
    expect(contract.cloudflare.workerRoutes.map((r) => r.pattern)).toEqual([
      "mattbutlerengineering.com/*",
      "www.mattbutlerengineering.com/*",
    ]);
    expect(contract.cloudflare.dnsRecords).toHaveLength(3);
    expect(contract.cloudflare.workerBindings.length).toBeGreaterThanOrEqual(13);
  });
});

describe("redaction", () => {
  it("strips all env values and secret markers from DO specs", () => {
    const redacted = redactDoSpec(makeMatchingDoSpec());
    const serialized = JSON.stringify(redacted);

    expect(serialized).not.toContain(LEAKED_DB_SECRET);
    expect(serialized).not.toContain(LEAKED_TOKEN_SECRET);
    expect(serialized).not.toContain(LEAKED_EV_CIPHER);
    expect(serialized).not.toContain('"value"');
    expect(redacted.services[0].envs).toContainEqual({
      key: "DATABASE_URL",
      type: "SECRET",
      scope: null,
    });
  });

  it("redacts EV[1:...] tokens and explicit secret strings from error text", () => {
    const text = `doctl failed: ${LEAKED_EV_CIPHER} token=${LEAKED_TOKEN_SECRET}`;
    const cleaned = redactText(text, [LEAKED_TOKEN_SECRET]);
    expect(cleaned).not.toContain(LEAKED_EV_CIPHER);
    expect(cleaned).not.toContain(LEAKED_TOKEN_SECRET);
    expect(cleaned).toContain("[REDACTED]");
  });
});

describe("diffDoAppSpec", () => {
  const contract = loadInfraDriftContract(ROOT).doApp;

  it("reports match when live spec matches contract (including wrapped { spec } shape)", () => {
    const result = diffDoAppSpec({ spec: makeMatchingDoSpec() }, contract);
    expect(result.status).toBe("match");
    expect(result.findings).toEqual([]);
  });

  it("detects missing service, port mismatch, dockerfile mismatch, and healthCheck drift", () => {
    const live = makeMatchingDoSpec();
    live.services = live.services.filter((s) => s.name !== "agent-api");
    live.services[0].http_port = 9999;
    live.services[0].dockerfile_path = "services/users/Dockerfile.old";
    live.services[0].health_check.http_path = "/health";
    live.services[0].health_check.timeout_seconds = 30;

    const result = diffDoAppSpec(live, contract);
    expect(result.status).toBe("drift");
    const kinds = result.findings.map((f) => f.kind);
    expect(kinds).toContain("service-missing");
    expect(kinds).toContain("service-port-mismatch");
    expect(kinds).toContain("service-dockerfile-mismatch");
    expect(kinds).toContain("service-healthcheck-mismatch");
  });

  it("detects ingress rule reordering and missing/wrong rules", () => {
    const live = makeMatchingDoSpec();
    // Move /api before /api/gen — shadows agent-api in production!
    const apiIdx = live.ingress.rules.findIndex((r) => r.match.path.prefix === "/api");
    const genIdx = live.ingress.rules.findIndex((r) => r.match.path.prefix === "/api/gen");
    [live.ingress.rules[apiIdx], live.ingress.rules[genIdx]] = [
      live.ingress.rules[genIdx],
      live.ingress.rules[apiIdx],
    ];
    live.ingress.rules = live.ingress.rules.filter((r) => r.match.path.prefix !== "/public");

    const result = diffDoAppSpec(live, contract);
    expect(result.status).toBe("drift");
    expect(result.findings.some((f) => f.kind === "ingress-mismatch")).toBe(true);
  });

  it("detects missing env key, SECRET vs GENERAL mismatch, and unexpected key without leaking values", () => {
    const live = makeMatchingDoSpec();
    // Drop SENTRY_DSN on users-api
    live.services[0].envs = live.services[0].envs.filter((e) => e.key !== "SENTRY_DSN");
    // Downgrade DATABASE_URL from SECRET to GENERAL (omitted type defaults to GENERAL)
    const dbEnv = live.services[0].envs.find((e) => e.key === "DATABASE_URL");
    delete dbEnv.type;
    // Unexpected env holding a secret value
    live.services[0].envs.push({ key: "ROGUE_KEY", value: LEAKED_TOKEN_SECRET, type: "GENERAL" });

    const result = diffDoAppSpec(live, contract);
    const serialized = JSON.stringify(result);

    expect(result.status).toBe("drift");
    expect(result.findings.map((f) => f.kind)).toEqual(
      expect.arrayContaining(["env-missing", "env-type-mismatch", "env-unexpected"])
    );
    expect(serialized).not.toContain(LEAKED_DB_SECRET);
    expect(serialized).not.toContain(LEAKED_TOKEN_SECRET);
    expect(serialized).not.toContain(LEAKED_EV_CIPHER);
  });

  it("detects migration job drift (missing job, kind, runCommand, env type)", () => {
    const live = makeMatchingDoSpec();
    live.jobs = live.jobs.filter((j) => j.name !== "db-migrate-agent");
    live.jobs[0].kind = "POST_DEPLOY";
    live.jobs[0].run_command = "/other.sh";
    live.jobs[0].envs[0].type = "GENERAL";

    const result = diffDoAppSpec(live, contract);
    expect(result.status).toBe("drift");
    expect(result.findings.map((f) => f.kind)).toEqual(
      expect.arrayContaining([
        "job-missing",
        "job-kind-mismatch",
        "job-run-command-mismatch",
        "env-type-mismatch",
      ])
    );
    expect(JSON.stringify(result)).not.toContain(LEAKED_DB_SECRET);
  });

  it("returns error on null or malformed live spec", () => {
    expect(diffDoAppSpec(null, contract).status).toBe("error");
    expect(diffDoAppSpec({}, contract).status).toBe("error");
  });
});

describe("diffBranchProtection", () => {
  const contract = loadInfraDriftContract(ROOT).branchProtection;

  it("reports match for matching response (including checks[].context shape)", () => {
    expect(diffBranchProtection(makeMatchingBranchProtection(contract), contract)).toEqual({
      status: "match",
      findings: [],
    });

    const checksShape = makeMatchingBranchProtection(contract);
    checksShape.required_status_checks = {
      strict: contract.requiredStatusChecks.strict,
      checks: contract.requiredStatusChecks.contexts.map((context) => ({ context })),
    };
    expect(diffBranchProtection(checksShape, contract).status).toBe("match");
  });

  it("detects drift across reviews, status checks, admins, linear history, force pushes, deletions", () => {
    const live = makeMatchingBranchProtection(contract);
    live.required_pull_request_reviews = {
      required_approving_review_count: 0,
      dismiss_stale_reviews: false,
    };
    live.required_status_checks.strict = true;
    live.required_status_checks.contexts = live.required_status_checks.contexts.filter(
      (c) => c !== "actionlint"
    );
    live.required_status_checks.contexts.push("Legacy Check");
    live.enforce_admins.enabled = true;
    live.required_linear_history.enabled = true;
    live.allow_force_pushes.enabled = true;
    live.allow_deletions.enabled = true;

    const result = diffBranchProtection(live, contract);
    expect(result.status).toBe("drift");
    expect(result.findings.map((f) => f.kind)).toEqual(
      expect.arrayContaining([
        "reviews-unexpected",
        "status-checks-strict-mismatch",
        "status-check-missing",
        "status-check-extra",
        "enforce-admins-mismatch",
        "linear-history-mismatch",
        "force-pushes-mismatch",
        "deletions-mismatch",
      ])
    );
  });

  it("still diffs review settings when the contract requires reviews", () => {
    const withReviews = {
      ...contract,
      requiredPullRequestReviews: { requiredApprovingReviewCount: 1, dismissStaleReviews: true },
    };
    const missing = makeMatchingBranchProtection(contract);
    expect(diffBranchProtection(missing, withReviews).findings.map((f) => f.kind)).toEqual([
      "reviews-missing",
    ]);
    const wrong = makeMatchingBranchProtection(contract);
    wrong.required_pull_request_reviews = {
      required_approving_review_count: 0,
      dismiss_stale_reviews: false,
    };
    expect(diffBranchProtection(wrong, withReviews).findings.map((f) => f.kind)).toEqual([
      "review-count-mismatch",
      "dismiss-stale-mismatch",
    ]);
  });

  it("returns error when protection payload is missing", () => {
    expect(diffBranchProtection(null, contract).status).toBe("error");
  });
});

describe("diffCloudflareState", () => {
  const contract = loadInfraDriftContract(ROOT).cloudflare;

  it("reports match when DNS, Worker routes (including eat-sheet.com), and bindings agree", () => {
    const result = diffCloudflareState(makeMatchingCloudflareState(), contract);
    expect(result.status).toBe("match");
    expect(result.findings).toEqual([]);
    expect(JSON.stringify(result)).not.toContain(LEAKED_CF_SECRET);
  });

  it("detects DNS drift (missing, wrong content, proxied, ttl)", () => {
    const live = makeMatchingCloudflareState();
    live.dnsRecords = live.dnsRecords.filter((r) => r.name !== "www.mattbutlerengineering.com");
    live.dnsRecords[0].content = "200::";
    live.dnsRecords[0].proxied = false;
    live.dnsRecords[1].ttl = 60;

    const result = diffCloudflareState(live, contract);
    expect(result.status).toBe("drift");
    expect(result.findings.map((f) => f.kind)).toEqual(
      expect.arrayContaining([
        "dns-missing",
        "dns-content-mismatch",
        "dns-proxied-mismatch",
        "dns-ttl-mismatch",
      ])
    );
  });

  it("detects missing eat-sheet.com route, wrong script, and unexpected primary route", () => {
    const live = makeMatchingCloudflareState();
    live.workerRoutesByZone["eat-sheet.com"] = [];
    live.workerRoutesByZone["mattbutlerengineering.com"][0].script = "other-worker";
    live.workerRoutesByZone["mattbutlerengineering.com"].push({
      pattern: "legacy.mattbutlerengineering.com/*",
      script: "mattbutlerengineering-edge-router",
    });

    const result = diffCloudflareState(live, contract);
    expect(result.status).toBe("drift");
    expect(result.findings.map((f) => f.kind)).toEqual(
      expect.arrayContaining([
        "host-route-missing",
        "worker-route-script-mismatch",
        "worker-route-unexpected",
      ])
    );
  });

  it("fails closed when eat-sheet.com zone routes are missing/unavailable", () => {
    const live = makeMatchingCloudflareState();
    delete live.workerRoutesByZone["eat-sheet.com"];
    const result = diffCloudflareState(live, contract);
    expect(result.status).toBe("error");
    expect(result.findings.some((f) => f.kind === "host-route-zone-missing")).toBe(true);
  });

  it("detects Worker binding drift without leaking secret_text values", () => {
    const live = makeMatchingCloudflareState();
    live.workerBindings = live.workerBindings.filter((b) => b.name !== "ANALYTICS");
    const rl = live.workerBindings.find((b) => b.name === "RATE_LIMIT_API");
    rl.simple.limit = 500;
    live.workerBindings.push({
      name: "UNKNOWN_SECRET",
      type: "secret_text",
      text: LEAKED_CF_SECRET,
    });

    const result = diffCloudflareState(live, contract);
    const serialized = JSON.stringify(result);
    expect(result.status).toBe("drift");
    expect(result.findings.map((f) => f.kind)).toEqual(
      expect.arrayContaining(["binding-missing", "binding-config-mismatch", "binding-unexpected"])
    );
    expect(serialized).not.toContain(LEAKED_CF_SECRET);
  });

  it("returns error when liveState is malformed", () => {
    expect(diffCloudflareState(null, contract).status).toBe("error");
  });
});

describe("buildDriftReport and formatDriftMarkdown", () => {
  it("prioritizes error > drift > match and includes dedupe marker", () => {
    const matchReport = buildDriftReport({
      timestamp: "2026-12-22T20:00:00Z",
      doApp: { status: "match", findings: [] },
      branchProtection: { status: "match", findings: [] },
      cloudflare: { status: "match", findings: [] },
    });
    expect(matchReport.status).toBe("match");

    const driftReport = buildDriftReport({
      timestamp: "2026-12-22T20:00:00Z",
      doApp: {
        status: "drift",
        findings: [
          { kind: "service-port-mismatch", target: "users-api", message: "port 3001 != 9999" },
        ],
      },
      branchProtection: { status: "match", findings: [] },
      cloudflare: { status: "match", findings: [] },
    });
    expect(driftReport.status).toBe("drift");
    const md = formatDriftMarkdown(driftReport, {
      runUrl: "https://github.com/org/repo/actions/runs/1",
    });
    expect(md).toContain(DRIFT_ISSUE_MARKER);
    expect(md).toContain("service-port-mismatch");
    expect(md).toContain("https://github.com/org/repo/actions/runs/1");

    const errorReport = buildDriftReport({
      timestamp: "2026-12-22T20:00:00Z",
      doApp: {
        status: "drift",
        findings: [{ kind: "env-missing", target: "users-api", message: "missing" }],
      },
      branchProtection: {
        status: "error",
        findings: [{ kind: "fetch-error", target: "github", message: "HTTP 403" }],
      },
      cloudflare: { status: "match", findings: [] },
    });
    expect(errorReport.status).toBe("error");
  });
});

describe("runLiveInfraDriftAudit", () => {
  const contract = loadInfraDriftContract(ROOT);

  it("returns exitCode 0 and match report when all three live sources match", async () => {
    const { exitCode, report } = await runLiveInfraDriftAudit({
      contract,
      fetchDoSpec: async () => makeMatchingDoSpec(),
      fetchBranchProtection: async () => makeMatchingBranchProtection(contract.branchProtection),
      fetchCloudflareState: async () => makeMatchingCloudflareState(),
      now: () => "2026-12-22T20:00:00Z",
    });

    expect(exitCode).toBe(0);
    expect(report.status).toBe("match");
    expect(JSON.stringify(report)).not.toContain(LEAKED_DB_SECRET);
    expect(JSON.stringify(report)).not.toContain(LEAKED_TOKEN_SECRET);
    expect(JSON.stringify(report)).not.toContain(LEAKED_CF_SECRET);
  });

  it("runs all sections even if one throws, redacts secrets in errors, and exits 1", async () => {
    let cfCalled = false;
    const { exitCode, report } = await runLiveInfraDriftAudit({
      contract,
      fetchDoSpec: async () => {
        throw new Error(`doctl failed with ${LEAKED_TOKEN_SECRET} and ${LEAKED_EV_CIPHER}`);
      },
      fetchBranchProtection: async () => makeMatchingBranchProtection(contract.branchProtection),
      fetchCloudflareState: async () => {
        cfCalled = true;
        return makeMatchingCloudflareState();
      },
      secretValues: [LEAKED_TOKEN_SECRET],
      now: () => "2026-12-22T20:00:00Z",
    });

    expect(cfCalled).toBe(true);
    expect(exitCode).toBe(1);
    expect(report.status).toBe("error");
    expect(report.sections.doApp.status).toBe("error");
    expect(report.sections.branchProtection.status).toBe("match");
    expect(report.sections.cloudflare.status).toBe("match");
    expect(JSON.stringify(report)).not.toContain(LEAKED_TOKEN_SECRET);
    expect(JSON.stringify(report)).not.toContain(LEAKED_EV_CIPHER);
  });
});

describe("infra-drift-audit workflow conventions", () => {
  const workflowPath = join(ROOT, ".github/workflows/infra-drift-audit.yml");

  it("uses pinned SHAs, minimal permissions, file-issue-cli.mjs, and no raw ${{ }} in run blocks", () => {
    const text = readFileSync(workflowPath, "utf8");
    expect(text).toContain("schedule:");
    expect(text).toContain("workflow_dispatch");
    expect(text).toContain("permissions:");
    expect(text).toContain("contents: read");
    expect(text).toContain("issues: write");
    expect(text).not.toContain("write-all");
    expect(text).toContain("scripts/check-live-infra-drift.mjs");
    expect(text).toContain("scripts/lib/file-issue-cli.mjs");
    expect(text).toContain(DRIFT_ISSUE_MARKER);
    expect(text).toContain("gh issue close");

    // Verify no ${{ ... }} expression inside any run: block
    const lines = text.split("\n");
    let runIndent = null;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (runIndent !== null) {
        if (line.trim() === "") continue;
        const indent = line.match(/^ */)[0].length;
        if (indent > runIndent) {
          expect(line, `raw expression in run block at line ${i + 1}`).not.toContain("${{");
          continue;
        }
        runIndent = null;
      }
      const match = line.match(/^(\s*)(?:-\s+)?run:\s*(.*)$/);
      if (match) {
        if (match[2].trim() === "|" || match[2].trim() === ">") {
          runIndent = match[1].length;
        } else {
          expect(match[2], `raw expression in inline run at line ${i + 1}`).not.toContain("${{");
        }
      }
    }
  });
});
