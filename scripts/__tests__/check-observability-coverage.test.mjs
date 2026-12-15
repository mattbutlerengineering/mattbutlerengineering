/**
 * Guard for #12093: every deployable under services/* and apps/* initialises
 * the shared Sentry setup, and every service is named in the Sentry heartbeat.
 * Existing gaps are tolerated only via the ratchet allowlist (ADR-062).
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyAllowlist,
  findObservabilityGaps,
  listTargets,
} from "../check-observability-coverage.mjs";

const WORKFLOW_PATH = ".github/workflows/sentry-heartbeat.yml";
const TARGETS_PATH = "scripts/sentry-heartbeat-targets.mjs";
const roots = [];

function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), "obs-coverage-"));
  roots.push(root);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

const INIT_SERVICE = 'import { startServiceServer } from "@mbe/service-bootstrap";\n';
const INIT_BROWSER = 'import { initSentry } from "@mbe/sentry/react";\n';
const HEARTBEAT = `export const TARGETS = [{ id: "users-api" }, { id: "hospitality" }];\n`;

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("listTargets", () => {
  it("lists only directories with a runtime entry and reports the rest as no-check", () => {
    const root = fixture({
      "services/users/src/index.ts": INIT_SERVICE,
      "apps/hospitality/src/main.tsx": INIT_BROWSER,
      "apps/shell/package.json": "{}",
    });
    const { targets, noCheck } = listTargets(root);
    expect(targets.map((t) => t.id)).toEqual(["apps/hospitality", "services/users"]);
    expect(noCheck).toEqual(["apps/shell"]);
  });
});

describe("findObservabilityGaps", () => {
  it("fails a service without Sentry init, naming target and rule", () => {
    const root = fixture({
      "services/users/src/index.ts": "export {};\n",
      [TARGETS_PATH]: HEARTBEAT,
      [WORKFLOW_PATH]: "name: Sentry Heartbeat\n",
    });
    const { findings } = findObservabilityGaps(root);
    expect(findings).toEqual([
      expect.objectContaining({ target: "services/users", rule: "sentry-init" }),
    ]);
  });

  it("passes an initialised, heartbeat-named service", () => {
    const root = fixture({
      "services/users/src/index.ts": INIT_SERVICE,
      "apps/hospitality/src/main.tsx": INIT_BROWSER,
      [TARGETS_PATH]: HEARTBEAT,
      [WORKFLOW_PATH]: "name: Sentry Heartbeat\n",
    });
    expect(findObservabilityGaps(root).findings).toEqual([]);
  });

  it("fails a new service missing from the heartbeat", () => {
    const root = fixture({
      "services/billing/src/index.ts": INIT_SERVICE,
      [TARGETS_PATH]: HEARTBEAT,
      [WORKFLOW_PATH]: "name: Sentry Heartbeat\n",
    });
    const { findings } = findObservabilityGaps(root);
    expect(findings).toEqual([
      expect.objectContaining({ target: "services/billing", rule: "heartbeat" }),
    ]);
  });

  it("keeps real code that merely looks like a comment", () => {
    const root = fixture({
      "services/billing/src/index.ts":
        '/* header\n   spanning lines */\nimport { startServiceServer } from "@mbe/service-bootstrap";\n',
      [TARGETS_PATH]:
        'const u = "https://a.b"; const s = "a # b"; const t = `x//y`;\n{ id: "billing-api" }\n',
      [WORKFLOW_PATH]: "name: Sentry Heartbeat\n",
    });
    expect(findObservabilityGaps(root).findings).toEqual([]);
  });

  it("accepts a dynamic import of the shared Sentry init", () => {
    const root = fixture({
      "services/billing/src/index.ts": 'await import("@mbe/sentry");\n',
      [TARGETS_PATH]: HEARTBEAT,
      [WORKFLOW_PATH]: 'run: node probe.mjs "billing-api"\n',
    });
    expect(findObservabilityGaps(root).findings).toEqual([]);
  });

  it("does not let a comment marker inside a string hide a real import", () => {
    const root = fixture({
      "services/billing/src/index.ts":
        'const g = "src/*.ts"; import { i } from "@mbe/sentry"; const h = "*/";\n',
      [TARGETS_PATH]: HEARTBEAT,
      [WORKFLOW_PATH]: 'run: node probe.mjs "billing-api"\n',
    });
    expect(findObservabilityGaps(root).findings).toEqual([]);
  });

  it("keeps an unquoted URL and a mid-word # so a later service name still counts", () => {
    const root = fixture({
      "services/billing/src/index.ts": INIT_SERVICE,
      "services/ledger/src/index.ts": INIT_SERVICE,
      [TARGETS_PATH]: HEARTBEAT,
      [WORKFLOW_PATH]: 'url: https://x.io/probe "billing-api"\nfoo: a#b "ledger-api"\n',
    });
    expect(findObservabilityGaps(root).findings).toEqual([]);
  });

  it("does not treat a # inside a string as a comment", () => {
    const root = fixture({
      "services/billing/src/index.ts":
        'const u = "a # b", s = "@mbe/sentry";\nimport "@mbe/sentry";\n',
      [TARGETS_PATH]: 'const u = "a # b", s = "billing-api";\n',
      [WORKFLOW_PATH]: "name: Sentry Heartbeat\n",
    });
    expect(findObservabilityGaps(root).findings).toEqual([]);
  });

  it("accepts a service named in the workflow text itself", () => {
    const root = fixture({
      "services/billing/src/index.ts": INIT_SERVICE,
      [TARGETS_PATH]: HEARTBEAT,
      [WORKFLOW_PATH]: 'run: node probe.mjs "billing-api"\n',
    });
    expect(findObservabilityGaps(root).findings).toEqual([]);
  });

  it("fails an entry whose Sentry import is only in a comment", () => {
    const root = fixture({
      "services/users/src/index.ts":
        '// import "@mbe/sentry";\n/* import "@mbe/service-bootstrap"; */\n',
      [TARGETS_PATH]: HEARTBEAT,
      [WORKFLOW_PATH]: "name: Sentry Heartbeat\n",
    });
    expect(findObservabilityGaps(root).findings).toEqual([
      expect.objectContaining({ target: "services/users", rule: "sentry-init" }),
    ]);
  });

  it("fails a service whose heartbeat name is only in a comment", () => {
    const root = fixture({
      "services/billing/src/index.ts": INIT_SERVICE,
      [TARGETS_PATH]: '// { id: "billing-api" }\n' + HEARTBEAT,
      [WORKFLOW_PATH]: '# run: probe "billing-api"\n',
    });
    expect(findObservabilityGaps(root).findings).toEqual([
      expect.objectContaining({ target: "services/billing", rule: "heartbeat" }),
    ]);
  });

  it("does not require a heartbeat entry for apps", () => {
    const root = fixture({
      "apps/gen/src/main.tsx": INIT_BROWSER,
      [TARGETS_PATH]: HEARTBEAT,
      [WORKFLOW_PATH]: "name: Sentry Heartbeat\n",
    });
    expect(findObservabilityGaps(root).findings).toEqual([]);
  });

  it("tolerates an allowlisted gap and fails a stale allowlist entry", () => {
    const root = fixture({
      "services/legacy/src/index.ts": "export {};\n",
      [TARGETS_PATH]: HEARTBEAT,
      [WORKFLOW_PATH]: "name: Sentry Heartbeat\n",
    });
    const allowed = {
      "sentry-init": ["services/legacy"],
      heartbeat: ["services/legacy", "services/gone"],
    };
    const { newViolations, staleEntries } = applyAllowlist(
      findObservabilityGaps(root).findings,
      allowed
    );
    expect(newViolations).toEqual([]);
    expect(staleEntries).toEqual([{ rule: "heartbeat", target: "services/gone" }]);
  });
});
