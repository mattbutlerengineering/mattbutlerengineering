import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import {
  findRequiredProductionSecrets,
  isSecretProvisioned,
  isFailClosedProvisioned,
  findUnprovisionedSecrets,
  SERVICE_BOOTSTRAP_REQUIRED_SECRETS,
  SERVICE_SRC_DIRS,
} from "../check-deploy-secret-provisioning.mjs";
import { REPO_AUDIT_CHECKS } from "../run-repo-audit.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");

// A minimal snippet reproducing how MANAGE_TOKEN_SECRET is wired into both
// deploy paths — used as the "provisioned" baseline in isolated tests.
const PROVISIONED_WORKFLOW_SNIPPET = `
        env:
          MANAGE_TOKEN_SECRET: \${{ secrets.MANAGE_TOKEN_SECRET }}
        run: |
          if [ -n "\${MANAGE_TOKEN_SECRET}" ]; then
            yq -i '(.services[] | select(.name == "reservations-api").envs) |=
              (map(select(.key != "MANAGE_TOKEN_SECRET")) +
              [{"key":"MANAGE_TOKEN_SECRET","value":strenv(MANAGE_TOKEN_SECRET),"type":"SECRET"}])' /tmp/spec.yaml
          fi
`;

const PROVISIONED_PULUMI_SNIPPET = `
const manageTokenSecret = config.getSecret("manageTokenSecret");
...(manageTokenSecret ? [secretEnv("MANAGE_TOKEN_SECRET", manageTokenSecret)] : []),
`;

const FAIL_CLOSED_WORKFLOW_SNIPPET = `
      - name: Require deploy secrets
        env:
          MANAGE_TOKEN_SECRET: \${{ secrets.MANAGE_TOKEN_SECRET }}
        run: |
          set -euo pipefail
          node scripts/require-deploy-secrets.mjs MANAGE_TOKEN_SECRET

      - name: Inject deploy metadata into app spec
        env:
          MANAGE_TOKEN_SECRET: \${{ secrets.MANAGE_TOKEN_SECRET }}
        run: |
          yq -i '(.services[] | select(.name == "reservations-api").envs) |=
            (map(select(.key != "MANAGE_TOKEN_SECRET")) +
            [{"key":"MANAGE_TOKEN_SECRET","value":strenv(MANAGE_TOKEN_SECRET),"type":"SECRET"}])' /tmp/spec.yaml
`;

describe("findRequiredProductionSecrets", () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "deploy-secret-provisioning-"));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("finds a secret name from a throw-in-production message", () => {
    writeFileSync(
      join(tmpDir, "foo-token.ts"),
      `
      if (isProduction) {
        if (!secret) {
          throw new Error("FOO_TOKEN_SECRET is required in production. Set this env var.");
        }
      }
      `
    );

    expect(findRequiredProductionSecrets(tmpDir)).toEqual(["FOO_TOKEN_SECRET"]);
  });

  it("ignores config files that only warn (never throw) in production", () => {
    writeFileSync(
      join(tmpDir, "stripe-like.ts"),
      `console.warn("STRIPE_SECRET_KEY is not set. Stripe deposits are DISABLED.");`
    );

    expect(findRequiredProductionSecrets(tmpDir)).toEqual([]);
  });

  it("scans subdirectories recursively while skipping generated/ and __tests__/", () => {
    mkdirSync(join(tmpDir, "config"), { recursive: true });
    mkdirSync(join(tmpDir, "generated"), { recursive: true });
    mkdirSync(join(tmpDir, "__tests__"), { recursive: true });
    writeFileSync(
      join(tmpDir, "config", "nested.ts"),
      `if (process.env.NODE_ENV === "production" && !process.env.NESTED_API_SECRET) { throw new Error("NESTED_API_SECRET required"); }`
    );
    writeFileSync(
      join(tmpDir, "generated", "skip.ts"),
      `throw new Error("GENERATED_SECRET is required in production.");`
    );
    writeFileSync(
      join(tmpDir, "__tests__", "skip.ts"),
      `throw new Error("TEST_HELPER_SECRET is required in production.");`
    );

    expect(findRequiredProductionSecrets(tmpDir)).toEqual(["NESTED_API_SECRET"]);
  });

  it("ignores *.test.ts files", () => {
    writeFileSync(
      join(tmpDir, "foo-token.test.ts"),
      `throw new Error("FOO_TOKEN_SECRET is required in production.");`
    );

    expect(findRequiredProductionSecrets(tmpDir)).toEqual([]);
  });

  it("de-duplicates a name mentioned more than once in the same file", () => {
    writeFileSync(
      join(tmpDir, "foo-token.ts"),
      `
      // FOO_TOKEN_SECRET is required in production for signing.
      throw new Error("FOO_TOKEN_SECRET is required in production. Set this env var.");
      `
    );

    expect(findRequiredProductionSecrets(tmpDir)).toEqual(["FOO_TOKEN_SECRET"]);
  });

  // Wording-variant fixtures (#4067): the detector keys on AST structure
  // (throw new Error(...) reachable under a production guard, referencing
  // process.env.<NAME> in the enclosing scope), not on message phrasing —
  // so a differently-worded throw for the same invariant must still be
  // detected.
  it("detects a throw worded 'Missing <NAME> in production.'", () => {
    writeFileSync(
      join(tmpDir, "foo-token.ts"),
      `
      interface Input { nodeEnv: string | undefined; secret: string | undefined; }
      export function getFooTokenConfig(input: Input) {
        const isProduction = input.nodeEnv === "production";
        const secret = input.secret ?? "";
        if (isProduction) {
          if (!secret) {
            throw new Error("Missing FOO_TOKEN_SECRET in production.");
          }
        }
        return { secret };
      }
      `
    );

    expect(findRequiredProductionSecrets(tmpDir)).toEqual(["FOO_TOKEN_SECRET"]);
  });

  it("detects a throw worded '<NAME> must be set in production' via template literal", () => {
    writeFileSync(
      join(tmpDir, "foo-token.ts"),
      `
      interface Input { nodeEnv: string | undefined; secret: string | undefined; }
      const NAME = "FOO_TOKEN_SECRET";
      export function getFooTokenConfig(input: Input) {
        const isProduction = input.nodeEnv === "production";
        const secret = input.secret ?? "";
        if (isProduction) {
          if (!secret) {
            throw new Error(\`\${NAME} must be set in production\`);
          }
        }
        return { secret };
      }
      `
    );

    expect(findRequiredProductionSecrets(tmpDir)).toEqual(["FOO_TOKEN_SECRET"]);
  });

  it("detects a throw worded '<NAME> is required when NODE_ENV=production'", () => {
    writeFileSync(
      join(tmpDir, "foo-token.ts"),
      `
      export function getFooTokenConfig(input: { nodeEnv: string | undefined; secret: string | undefined }) {
        const secret = input.secret ?? "";
        if (process.env.NODE_ENV === "production") {
          if (!secret) {
            throw new Error("FOO_TOKEN_SECRET is required when NODE_ENV=production");
          }
        }
        return { secret };
      }
      `
    );

    expect(findRequiredProductionSecrets(tmpDir)).toEqual(["FOO_TOKEN_SECRET"]);
  });
});

describe("isSecretProvisioned", () => {
  it("returns true when the secret is wired in both the workflow and pulumi", () => {
    expect(
      isSecretProvisioned(
        "MANAGE_TOKEN_SECRET",
        PROVISIONED_WORKFLOW_SNIPPET,
        PROVISIONED_PULUMI_SNIPPET
      )
    ).toBe(true);
  });

  it("returns false when the workflow passthrough/upsert is missing", () => {
    expect(isSecretProvisioned("MANAGE_TOKEN_SECRET", "", PROVISIONED_PULUMI_SNIPPET)).toBe(false);
  });

  it("returns false when the pulumi secretEnv call is missing", () => {
    expect(isSecretProvisioned("MANAGE_TOKEN_SECRET", PROVISIONED_WORKFLOW_SNIPPET, "")).toBe(
      false
    );
  });

  it("returns false when the workflow upsert exists but isn't guarded on non-empty", () => {
    const unguarded = PROVISIONED_WORKFLOW_SNIPPET.replace(
      'if [ -n "${MANAGE_TOKEN_SECRET}" ]; then\n',
      ""
    ).replace(/\n {10}fi\n/, "\n");
    expect(isSecretProvisioned("MANAGE_TOKEN_SECRET", unguarded, PROVISIONED_PULUMI_SNIPPET)).toBe(
      false
    );
  });

  it("returns false when the upsert shell-interpolates the value instead of using strenv()", () => {
    const interpolated = PROVISIONED_WORKFLOW_SNIPPET.replace(
      "strenv(MANAGE_TOKEN_SECRET)",
      '"${MANAGE_TOKEN_SECRET}"'
    );
    expect(
      isSecretProvisioned("MANAGE_TOKEN_SECRET", interpolated, PROVISIONED_PULUMI_SNIPPET)
    ).toBe(false);
  });

  it("returns true when the secret is fail-closed via require-deploy-secrets.mjs and upserted unconditionally", () => {
    expect(isFailClosedProvisioned("MANAGE_TOKEN_SECRET", FAIL_CLOSED_WORKFLOW_SNIPPET)).toBe(true);
    expect(
      isSecretProvisioned(
        "MANAGE_TOKEN_SECRET",
        FAIL_CLOSED_WORKFLOW_SNIPPET,
        PROVISIONED_PULUMI_SNIPPET
      )
    ).toBe(true);
  });

  it("returns false for fail-closed check when silent if [ -n ... ] skip remains", () => {
    const withSilentSkip = FAIL_CLOSED_WORKFLOW_SNIPPET.replace(
      "yq -i",
      'if [ -n "${MANAGE_TOKEN_SECRET}" ]; then\n          yq -i'
    );
    expect(isFailClosedProvisioned("MANAGE_TOKEN_SECRET", withSilentSkip)).toBe(false);
  });
});

describe("isSecretProvisioned: per-service secrets mapped to one app-spec key (SENTRY_DSN)", () => {
  const realWorkflow = readFileSync(join(ROOT, ".github/workflows/deploy-services.yml"), "utf8");
  const realPulumi = readFileSync(join(ROOT, "infrastructure/pulumi/index.ts"), "utf8");

  it("is true on the real workflow text", () => {
    expect(isSecretProvisioned("SENTRY_DSN", realWorkflow, realPulumi)).toBe(true);
  });

  it("is false when one service's mapping to SENTRY_DSN is missing", () => {
    const broken = realWorkflow.replace('"value":strenv(SENTRY_DSN_AGENT_API)', '"value":""');
    expect(broken).not.toBe(realWorkflow);
    expect(isSecretProvisioned("SENTRY_DSN", broken, realPulumi)).toBe(false);
  });

  it("is checked for the real repo via the service-bootstrap-required list", () => {
    expect(SERVICE_BOOTSTRAP_REQUIRED_SECRETS).toContain("SENTRY_DSN");
  });
});

describe("findUnprovisionedSecrets", () => {
  it("returns names present in configSource but missing from both deploy sources", () => {
    const result = findUnprovisionedSecrets({
      names: ["MANAGE_TOKEN_SECRET", "BRAND_NEW_SECRET"],
      workflowSource: PROVISIONED_WORKFLOW_SNIPPET,
      pulumiSource: PROVISIONED_PULUMI_SNIPPET,
    });
    expect(result).toEqual(["BRAND_NEW_SECRET"]);
  });

  it("returns an empty array when every name is provisioned", () => {
    const result = findUnprovisionedSecrets({
      names: ["MANAGE_TOKEN_SECRET"],
      workflowSource: PROVISIONED_WORKFLOW_SNIPPET,
      pulumiSource: PROVISIONED_PULUMI_SNIPPET,
    });
    expect(result).toEqual([]);
  });
});

// ── Regression guard: the real repo ─────────────────────────────────────────
// Every required-in-production secret declared across all three services
// (services/users/src, services/reservations/src, services/agent/src) must be
// provisioned in BOTH deploy-services.yml and infrastructure/pulumi/index.ts.
describe("deploy-secret provisioning (real repo)", () => {
  it("scans users, reservations, and agent service source trees", () => {
    expect(SERVICE_SRC_DIRS).toEqual([
      "services/users/src",
      "services/reservations/src",
      "services/agent/src",
    ]);
  });

  it("every required-in-production secret across all three services is provisioned in both deploy-services.yml and pulumi/index.ts", () => {
    const workflowSource = readFileSync(
      join(ROOT, ".github/workflows/deploy-services.yml"),
      "utf8"
    );
    const pulumiSource = readFileSync(join(ROOT, "infrastructure/pulumi/index.ts"), "utf8");

    const names = [
      ...new Set(SERVICE_SRC_DIRS.flatMap((dir) => findRequiredProductionSecrets(join(ROOT, dir)))),
    ];
    // Sanity check the scan actually found something — an empty result here
    // would make this test vacuously pass and provide zero protection.
    expect(names.length).toBeGreaterThan(0);

    const unprovisioned = findUnprovisionedSecrets({ names, workflowSource, pulumiSource });
    expect(unprovisioned).toEqual([]);
  });

  it("MANAGE_TOKEN_SECRET and UNSUBSCRIBE_TOKEN_SECRET fail closed in deploy-services.yml", () => {
    const workflowSource = readFileSync(
      join(ROOT, ".github/workflows/deploy-services.yml"),
      "utf8"
    );
    expect(isFailClosedProvisioned("MANAGE_TOKEN_SECRET", workflowSource)).toBe(true);
    expect(isFailClosedProvisioned("UNSUBSCRIBE_TOKEN_SECRET", workflowSource)).toBe(true);
    expect(isFailClosedProvisioned("DEMO_SESSION_SECRET", workflowSource)).toBe(true);
  });
});

// ── Regression guard: #4628 ──────────────────────────────────────────────
// The check above ran only as this vitest assertion for months — unlike
// every sibling fitness check, it never ran as part of `pnpm repo-audit`
// (CI's Architecture Audit job), so a regression would fail `pnpm test`
// but not the job that actually gates merges on it.
// #5465 moved the check list out of package.json's `&&` chain into
// REPO_AUDIT_CHECKS — the audit's source of truth is now that array.
describe("the real repository — repo-audit wiring (#4628)", () => {
  it("repo-audit runs this check, so a regression fails CI instead of sitting unnoticed", () => {
    expect(REPO_AUDIT_CHECKS.flatMap((check) => check.args)).toContain(
      "scripts/check-deploy-secret-provisioning.mjs"
    );
  });
});
