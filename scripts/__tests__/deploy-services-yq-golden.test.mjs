/**
 * Golden-file behavioural test for the exact `yq` upsert shell block in
 * `.github/workflows/deploy-services.yml` ("Inject deploy metadata into app spec").
 *
 * Complements `deploy-services-yq-strenv.test.mjs` (static check): this test
 * executes the REAL extracted `yq` expressions against a sanitized
 * `doctl apps spec get` YAML fixture, including values containing `"`, `\`,
 * `$`, `'`, backticks, and yq-expression syntax, and asserts:
 *   - zero dropped or mutated unrelated top-level/service fields or env vars
 *   - zero duplicate env keys or injected rogue keys
 *   - exact byte-for-byte values and exact `SECRET` typing
 *   - optional Langfuse keys are skipped when unset
 */
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { load as loadYaml } from "js-yaml";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..", "..");
const WORKFLOW = readFileSync(join(ROOT, ".github/workflows/deploy-services.yml"), "utf8");
const INPUT_FIXTURE_PATH = join(__dirname, "fixtures", "do-app-spec.input.yaml");
const INPUT_FIXTURE_TEXT = readFileSync(INPUT_FIXTURE_PATH, "utf8");

/** Extract the exact `yq` upsert block from the Inject step's `run: |` script. */
function extractYqUpsertBlock(source) {
  const stepStart = source.indexOf("- name: Inject deploy metadata into app spec");
  const stepEnd = source.indexOf("- name: Trigger deployment");
  if (stepStart === -1 || stepEnd === -1 || stepEnd <= stepStart) {
    throw new Error("Could not locate 'Inject deploy metadata into app spec' step");
  }
  const step = source.slice(stepStart, stepEnd);
  const blockStart = step.indexOf("# Upsert DEPLOY_SHA");
  const blockEnd = step.indexOf('echo "Updating app spec with deploy metadata"');
  if (blockStart === -1 || blockEnd === -1 || blockEnd <= blockStart) {
    throw new Error("Could not locate yq upsert block inside Inject step");
  }
  // Dedent the YAML block scalar (10 spaces in deploy-services.yml).
  return step
    .slice(blockStart, blockEnd)
    .split("\n")
    .map((line) => (line.startsWith("          ") ? line.slice(10) : line))
    .join("\n")
    .trim();
}

const YQ_UPSERT_BLOCK = extractYqUpsertBlock(WORKFLOW);

const HAS_YQ = spawnSync("yq", ["--version"], { encoding: "utf8" }).status === 0;
// Skip only on non-Linux dev machines lacking yq; Linux CI runners ship yq and must execute this (#13106).
const describeWithYq = describe.skipIf(process.platform !== "linux" && !HAS_YQ);

/** Run the extracted yq block against a temp copy of the input fixture. */
function runExtractedYqBlock(envOverrides) {
  const dir = mkdtempSync(join(tmpdir(), "deploy-services-yq-golden-"));
  const specPath = join(dir, "spec.yaml");
  writeFileSync(specPath, INPUT_FIXTURE_TEXT, "utf8");

  // Rewrite only the spec file path so the exact workflow expressions execute untouched.
  const script = YQ_UPSERT_BLOCK.replaceAll("/tmp/spec.yaml", specPath);
  const result = spawnSync("bash", ["-euo", "pipefail", "-c", script], {
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      ...envOverrides,
    },
    encoding: "utf8",
  });

  const outputText = readFileSync(specPath, "utf8");
  rmSync(dir, { recursive: true, force: true });

  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    parsed: loadYaml(outputText),
    outputText,
  };
}

function envMap(service) {
  const keys = service.envs.map((entry) => entry.key);
  expect(new Set(keys).size, `duplicate env keys in ${service.name}: ${keys.join(", ")}`).toBe(
    keys.length
  );
  return Object.fromEntries(service.envs.map((entry) => [entry.key, entry]));
}

function serviceByName(spec, name) {
  const svc = spec.services.find((s) => s.name === name);
  expect(svc, `service ${name} must exist`).toBeDefined();
  return svc;
}

describe("deploy-services.yml yq upsert block extraction", () => {
  it("extracts all 10 yq upsert invocations from the Inject step", () => {
    const matches = YQ_UPSERT_BLOCK.match(/\byq\s+-i\b/g) ?? [];
    expect(matches).toHaveLength(10);
  });
});

describeWithYq("deploy-services.yml yq upserts executed on sanitized DO app spec", () => {
  const BASE_INPUT = loadYaml(INPUT_FIXTURE_TEXT);

  const SPECIAL_ENVS = {
    DEPLOY_SHA: "abc123def456789012345678901234567890abcd",
    DEPLOY_PR_NUMBER: "13106",
    DEPLOY_AUTHOR: "bot\"with'special\\chars$HOME",
    MANAGE_TOKEN_SECRET: 'm"a\\n$a`g$(echo pwn)e" + [{"key":"PWNED","value":"1"}] + "',
    UNSUBSCRIBE_TOKEN_SECRET: "unsub\\with\"quotes'and$DOLLAR",
    DEMO_SESSION_SECRET: "demo\\with\"quotes'and$DOLLAR",
    SENTRY_DSN_USERS_API: 'https://users"\\$KEY@example.invalid/1001',
    SENTRY_DSN_RESERVATIONS_API: "https://res\\'$KEY@example.invalid/1002",
    SENTRY_DSN_AGENT_API: 'https://agent"\\$KEY@example.invalid/1003',
    LANGFUSE_PUBLIC_KEY: "pk-lf-\"\\$PUBLIC'test",
    LANGFUSE_SECRET_KEY: "sk-lf-'\\$\"SECRET`test",
    LANGFUSE_BASE_URL: "https://us.cloud.langfuse.example.invalid/api?a=1&b=$2",
  };

  it("upserts all secrets and metadata verbatim with exact SECRET typing and zero dropped fields", () => {
    const res = runExtractedYqBlock(SPECIAL_ENVS);
    expect(res.stderr).toBe("");
    expect(res.status).toBe(0);

    const out = res.parsed;

    // All non-service top-level fields are byte/structurally identical.
    for (const key of ["name", "region", "features", "domains", "ingress", "jobs"]) {
      expect(out[key], `top-level field ${key} changed`).toEqual(BASE_INPUT[key]);
    }
    expect(Object.keys(out).sort()).toEqual(Object.keys(BASE_INPUT).sort());
    expect(out.services.map((s) => s.name)).toEqual(BASE_INPUT.services.map((s) => s.name));

    for (const svcName of ["users-api", "reservations-api", "agent-api"]) {
      const before = serviceByName(BASE_INPUT, svcName);
      const after = serviceByName(out, svcName);

      // Every non-envs service field survives unchanged.
      const beforeRest = { ...before };
      const afterRest = { ...after };
      delete beforeRest.envs;
      delete afterRest.envs;
      expect(afterRest, `non-env fields changed on ${svcName}`).toEqual(beforeRest);

      const beforeEnvs = envMap(before);
      const afterEnvs = envMap(after);

      // No injected rogue key.
      expect(afterEnvs.PWNED).toBeUndefined();

      // Plain deploy metadata upserted with exact values and no SECRET type.
      for (const metaKey of ["DEPLOY_SHA", "DEPLOY_PR_NUMBER", "DEPLOY_AUTHOR"]) {
        expect(afterEnvs[metaKey]).toEqual({ key: metaKey, value: SPECIAL_ENVS[metaKey] });
      }

      // Unrelated existing env vars (including scope + type) are completely preserved.
      const managedKeys = new Set([
        "DEPLOY_SHA",
        "DEPLOY_PR_NUMBER",
        "DEPLOY_AUTHOR",
        "SENTRY_DSN",
        ...(svcName === "reservations-api"
          ? ["MANAGE_TOKEN_SECRET", "UNSUBSCRIBE_TOKEN_SECRET", "DEMO_SESSION_SECRET"]
          : []),
        ...(svcName === "agent-api"
          ? [
              "LANGFUSE_PUBLIC_KEY",
              "LANGFUSE_SECRET_KEY",
              "LANGFUSE_BASE_URL",
              "DEMO_SESSION_SECRET",
            ]
          : []),
      ]);
      for (const [k, v] of Object.entries(beforeEnvs)) {
        if (!managedKeys.has(k)) {
          expect(afterEnvs[k], `unrelated env ${k} on ${svcName} changed`).toEqual(v);
        }
      }
    }

    // Per-service SENTRY_DSN with SECRET typing.
    expect(envMap(serviceByName(out, "users-api")).SENTRY_DSN).toEqual({
      key: "SENTRY_DSN",
      value: SPECIAL_ENVS.SENTRY_DSN_USERS_API,
      type: "SECRET",
    });
    expect(envMap(serviceByName(out, "reservations-api")).SENTRY_DSN).toEqual({
      key: "SENTRY_DSN",
      value: SPECIAL_ENVS.SENTRY_DSN_RESERVATIONS_API,
      type: "SECRET",
    });
    expect(envMap(serviceByName(out, "agent-api")).SENTRY_DSN).toEqual({
      key: "SENTRY_DSN",
      value: SPECIAL_ENVS.SENTRY_DSN_AGENT_API,
      type: "SECRET",
    });

    // Reservations token secrets with SECRET typing (stale GENERAL upgraded to SECRET).
    const resEnvs = envMap(serviceByName(out, "reservations-api"));
    expect(resEnvs.MANAGE_TOKEN_SECRET).toEqual({
      key: "MANAGE_TOKEN_SECRET",
      value: SPECIAL_ENVS.MANAGE_TOKEN_SECRET,
      type: "SECRET",
    });
    expect(resEnvs.UNSUBSCRIBE_TOKEN_SECRET).toEqual({
      key: "UNSUBSCRIBE_TOKEN_SECRET",
      value: SPECIAL_ENVS.UNSUBSCRIBE_TOKEN_SECRET,
      type: "SECRET",
    });
    expect(resEnvs.DEMO_SESSION_SECRET).toEqual({
      key: "DEMO_SESSION_SECRET",
      value: SPECIAL_ENVS.DEMO_SESSION_SECRET,
      type: "SECRET",
    });

    // Agent Langfuse keys with SECRET typing; base URL plain.
    const agentEnvs = envMap(serviceByName(out, "agent-api"));
    expect(agentEnvs.LANGFUSE_PUBLIC_KEY).toEqual({
      key: "LANGFUSE_PUBLIC_KEY",
      value: SPECIAL_ENVS.LANGFUSE_PUBLIC_KEY,
      type: "SECRET",
    });
    expect(agentEnvs.LANGFUSE_SECRET_KEY).toEqual({
      key: "LANGFUSE_SECRET_KEY",
      value: SPECIAL_ENVS.LANGFUSE_SECRET_KEY,
      type: "SECRET",
    });
    expect(agentEnvs.LANGFUSE_BASE_URL).toEqual({
      key: "LANGFUSE_BASE_URL",
      value: SPECIAL_ENVS.LANGFUSE_BASE_URL,
    });

    // Ensure secrets were never copied onto the wrong services.
    const usersEnvs = envMap(serviceByName(out, "users-api"));
    expect(usersEnvs.MANAGE_TOKEN_SECRET).toBeUndefined();
    expect(usersEnvs.LANGFUSE_SECRET_KEY).toBeUndefined();
    expect(resEnvs.LANGFUSE_SECRET_KEY).toBeUndefined();
    expect(agentEnvs.MANAGE_TOKEN_SECRET).toBeUndefined();
    expect(agentEnvs.DEMO_SESSION_SECRET).toEqual({
      key: "DEMO_SESSION_SECRET",
      value: SPECIAL_ENVS.DEMO_SESSION_SECRET,
      type: "SECRET",
    });
    expect(usersEnvs.DEMO_SESSION_SECRET).toBeUndefined();
  });

  it("leaves optional Langfuse envs untouched when Langfuse secrets are empty", () => {
    const res = runExtractedYqBlock({
      ...SPECIAL_ENVS,
      LANGFUSE_PUBLIC_KEY: "",
      LANGFUSE_SECRET_KEY: "",
      LANGFUSE_BASE_URL: "",
    });
    expect(res.stderr).toBe("");
    expect(res.status).toBe(0);

    const beforeAgentEnvs = envMap(serviceByName(BASE_INPUT, "agent-api"));
    const afterAgentEnvs = envMap(serviceByName(res.parsed, "agent-api"));

    expect(afterAgentEnvs.LANGFUSE_PUBLIC_KEY).toEqual(beforeAgentEnvs.LANGFUSE_PUBLIC_KEY);
    expect(afterAgentEnvs.LANGFUSE_SECRET_KEY).toEqual(beforeAgentEnvs.LANGFUSE_SECRET_KEY);
    expect(afterAgentEnvs.LANGFUSE_BASE_URL).toEqual(beforeAgentEnvs.LANGFUSE_BASE_URL);
  });
});
