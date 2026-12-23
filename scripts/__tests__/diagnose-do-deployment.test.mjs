import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import {
  extractDeploymentId,
  selectFailedDeployment,
  summarizeDeployment,
  formatDiagnosticsMarkdown,
  runDiagnostics,
} from "../diagnose-do-deployment.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const DEPLOY_WORKFLOW = readFileSync(
  resolve(ROOT, ".github/workflows/deploy-services.yml"),
  "utf8"
);

describe("extractDeploymentId", () => {
  it("extracts a UUID from typical doctl apps create-deployment output", () => {
    const out = [
      "Notice: Deployment created",
      "ID: 12345678-1234-4123-8123-123456789abc",
      "Phase: ERROR",
    ].join("\n");
    expect(extractDeploymentId(out)).toBe("12345678-1234-4123-8123-123456789abc");
  });

  it("returns null when no UUID is present", () => {
    expect(extractDeploymentId("Error: BuildJobTerminated")).toBeNull();
    expect(extractDeploymentId("")).toBeNull();
    expect(extractDeploymentId(undefined)).toBeNull();
  });
});

describe("selectFailedDeployment", () => {
  const active = { id: "d-active", phase: "ACTIVE", created_at: "2026-12-21T10:00:00Z" };
  const errOlder = { id: "d-err-1", phase: "ERROR", created_at: "2026-12-21T11:00:00Z" };
  const errNewer = { id: "d-err-2", phase: "ERROR", created_at: "2026-12-21T12:00:00Z" };
  const canceled = { id: "d-cancel", phase: "CANCELED", created_at: "2026-12-21T12:30:00Z" };

  it("prefers the matching preferredId when present", () => {
    expect(selectFailedDeployment([active, errOlder, errNewer], "d-err-1")).toBe(errOlder);
  });

  it("picks the latest deployment with a failure phase when preferredId is absent", () => {
    expect(selectFailedDeployment([active, errOlder, errNewer])).toBe(errNewer);
    expect(selectFailedDeployment([active, errOlder, canceled])).toBe(canceled);
  });

  it("falls back to the newest deployment when none carry a failure phase", () => {
    const deploying = { id: "d-new", phase: "BUILDING", created_at: "2026-12-21T13:00:00Z" };
    expect(selectFailedDeployment([active, deploying])).toBe(deploying);
  });

  it("returns null on empty input", () => {
    expect(selectFailedDeployment([])).toBeNull();
    expect(selectFailedDeployment(null)).toBeNull();
  });
});

describe("summarizeDeployment", () => {
  it("collects ERROR and CANCELED steps recursively and inspects named components with appropriate logType", () => {
    const deployment = {
      id: "12345678-1234-4123-8123-123456789abc",
      phase: "ERROR",
      cause: "push to main",
      progress: {
        steps: [
          {
            name: "build",
            status: "ERROR",
            steps: [
              {
                name: "component-build",
                component_name: "users-api",
                status: "ERROR",
                reason: { code: "BuildJobTerminated", message: "OOM killed" },
              },
              {
                name: "deploy-service",
                component_name: "reservations-api",
                status: "CANCELED",
                reason: { code: "Canceled", message: "Sibling failed" },
              },
              {
                name: "component-build",
                component_name: "agent-api",
                status: "SUCCESS",
              },
            ],
          },
        ],
      },
      spec: {
        services: [{ name: "users-api" }, { name: "reservations-api" }, { name: "agent-api" }],
      },
    };

    const summary = summarizeDeployment(deployment);
    expect(summary.id).toBe("12345678-1234-4123-8123-123456789abc");
    expect(summary.phase).toBe("ERROR");
    expect(summary.cause).toBe("push to main");
    expect(summary.failingSteps).toEqual([
      {
        name: "build",
        component_name: null,
        status: "ERROR",
        reasonCode: null,
        reasonMessage: null,
      },
      {
        name: "component-build",
        component_name: "users-api",
        status: "ERROR",
        reasonCode: "BuildJobTerminated",
        reasonMessage: "OOM killed",
      },
      {
        name: "deploy-service",
        component_name: "reservations-api",
        status: "CANCELED",
        reasonCode: "Canceled",
        reasonMessage: "Sibling failed",
      },
    ]);
    expect(summary.componentsToInspect).toEqual([
      { component: "users-api", logType: "build" },
      { component: "reservations-api", logType: "deploy" },
    ]);
  });

  it("falls back to all spec services, jobs, and workers with build logs when no failing step names a component", () => {
    const deployment = {
      id: "dep-opaque",
      phase: "ERROR",
      cause: "manual",
      progress: {
        steps: [
          {
            name: "build",
            status: "ERROR",
            reason: { code: "BuildJobTerminated", message: "terminated due to resource limits" },
          },
        ],
      },
      spec: {
        services: [{ name: "users-api" }, { name: "agent-api" }],
        jobs: [{ name: "db-migrate" }],
        workers: [{ name: "queue-worker" }],
      },
    };

    const summary = summarizeDeployment(deployment);
    expect(summary.componentsToInspect).toEqual([
      { component: "users-api", logType: "build" },
      { component: "agent-api", logType: "build" },
      { component: "db-migrate", logType: "build" },
      { component: "queue-worker", logType: "build" },
    ]);
  });
});

describe("formatDiagnosticsMarkdown", () => {
  it("renders deployment metadata, failing steps, and per-component logs including missing-log notes", () => {
    const md = formatDiagnosticsMarkdown(
      {
        id: "dep-1",
        phase: "ERROR",
        cause: "push",
        failingSteps: [
          {
            name: "component-build",
            component_name: "users-api",
            status: "ERROR",
            reasonCode: "BuildJobTerminated",
            reasonMessage: "terminated",
          },
        ],
        componentsToInspect: [
          { component: "users-api", logType: "build" },
          { component: "agent-api", logType: "build" },
        ],
      },
      {
        "users-api:build": "error line 1\nerror line 2",
      }
    );

    expect(md).toContain("dep-1");
    expect(md).toContain("ERROR");
    expect(md).toContain("BuildJobTerminated");
    expect(md).toContain("error line 1");
    expect(md).toContain("users-api");
    expect(md).toContain("agent-api");
    expect(md).toMatch(/no logs/i);
  });

  it("truncates overly long component logs safely", () => {
    const longLog = "x".repeat(20_000);
    const md = formatDiagnosticsMarkdown(
      {
        id: "dep-2",
        phase: "ERROR",
        cause: "push",
        failingSteps: [],
        componentsToInspect: [{ component: "users-api", logType: "build" }],
      },
      { "users-api:build": longLog }
    );

    expect(md.length).toBeLessThan(12_000);
    expect(md).toMatch(/truncated/i);
  });

  it("keeps build and deploy logs separate for the same component", () => {
    const md = formatDiagnosticsMarkdown(
      {
        id: "dep-3",
        phase: "ERROR",
        cause: "push",
        failingSteps: [],
        componentsToInspect: [
          { component: "users-api", logType: "build" },
          { component: "users-api", logType: "deploy" },
        ],
      },
      {
        "users-api:build": "build-only failure line",
        "users-api:deploy": "deploy-only failure line",
      }
    );

    const buildSection = md.slice(
      md.indexOf("##### `users-api` (build)"),
      md.indexOf("##### `users-api` (deploy)")
    );
    const deploySection = md.slice(md.indexOf("##### `users-api` (deploy)"));
    expect(buildSection).toContain("build-only failure line");
    expect(buildSection).not.toContain("deploy-only failure line");
    expect(deploySection).toContain("deploy-only failure line");
    expect(deploySection).not.toContain("build-only failure line");
  });
});

describe("runDiagnostics", () => {
  it("fetches deployment and logs, prints markdown to stdout, appends to summaryPath, and exits 0", () => {
    const deployment = {
      id: "12345678-1234-4123-8123-123456789abc",
      phase: "ERROR",
      cause: "push",
      progress: {
        steps: [
          {
            name: "build",
            status: "ERROR",
            reason: { code: "BuildJobTerminated", message: "OOM" },
          },
        ],
      },
      spec: { services: [{ name: "users-api" }] },
    };

    const execDoctl = vi.fn((args) => {
      if (args[0] === "apps" && args[1] === "get-deployment") {
        return JSON.stringify(deployment);
      }
      if (args[0] === "apps" && args[1] === "logs") {
        return "killed: out of memory";
      }
      throw new Error(`unexpected doctl args: ${args.join(" ")}`);
    });
    const stdout = vi.fn();
    const stderr = vi.fn();
    const appendFile = vi.fn();
    const readFile = vi.fn(() => "ID: 12345678-1234-4123-8123-123456789abc");

    const code = runDiagnostics(
      ["--app-id", "app-123", "--output-file", "/tmp/out.txt", "--tail", "40"],
      {
        execDoctl,
        stdout,
        stderr,
        appendFile,
        readFile,
        summaryPath: "/tmp/summary.md",
      }
    );

    expect(code).toBe(0);
    expect(execDoctl).toHaveBeenCalledWith([
      "apps",
      "get-deployment",
      "app-123",
      "12345678-1234-4123-8123-123456789abc",
      "--output",
      "json",
    ]);
    expect(execDoctl).toHaveBeenCalledWith([
      "apps",
      "logs",
      "app-123",
      "users-api",
      "--deployment",
      "12345678-1234-4123-8123-123456789abc",
      "--type",
      "build",
      "--tail",
      "40",
    ]);
    expect(stdout).toHaveBeenCalledWith(expect.stringContaining("killed: out of memory"));
    expect(appendFile).toHaveBeenCalledWith(
      "/tmp/summary.md",
      expect.stringContaining("BuildJobTerminated")
    );
    expect(stderr).not.toHaveBeenCalled();
  });

  it("preserves both build and deploy logs when one component fails both steps", () => {
    const deployment = {
      id: "12345678-1234-4123-8123-123456789abc",
      phase: "ERROR",
      cause: "push",
      progress: {
        steps: [
          {
            name: "component-build",
            component_name: "reservations-api",
            status: "ERROR",
            reason: { code: "BuildFailed", message: "compile error" },
          },
          {
            name: "deploy-service",
            component_name: "reservations-api",
            status: "ERROR",
            reason: { code: "DeployFailed", message: "healthcheck failed" },
          },
        ],
      },
      spec: { services: [{ name: "reservations-api" }] },
    };

    const execDoctl = vi.fn((args) => {
      if (args[0] === "apps" && args[1] === "get-deployment") {
        return JSON.stringify(deployment);
      }
      if (args[0] === "apps" && args[1] === "logs") {
        const typeIdx = args.indexOf("--type");
        return args[typeIdx + 1] === "build" ? "build-step-log" : "deploy-step-log";
      }
      throw new Error(`unexpected doctl args: ${args.join(" ")}`);
    });
    const stdout = vi.fn();

    const code = runDiagnostics(["--app-id", "app-123", "--output-file", "/tmp/out.txt"], {
      execDoctl,
      stdout,
      stderr: vi.fn(),
      appendFile: vi.fn(),
      readFile: vi.fn(() => "ID: 12345678-1234-4123-8123-123456789abc"),
      summaryPath: null,
    });

    expect(code).toBe(0);
    const md = stdout.mock.calls[0][0];
    const buildIdx = md.indexOf("##### `reservations-api` (build)");
    const deployIdx = md.indexOf("##### `reservations-api` (deploy)");
    expect(buildIdx).toBeGreaterThan(-1);
    expect(deployIdx).toBeGreaterThan(buildIdx);
    const buildSection = md.slice(buildIdx, deployIdx);
    const deploySection = md.slice(deployIdx);
    expect(buildSection).toContain("build-step-log");
    expect(buildSection).not.toContain("deploy-step-log");
    expect(deploySection).toContain("deploy-step-log");
    expect(deploySection).not.toContain("build-step-log");
  });

  it("warns on stderr and still exits 0 when doctl throws", () => {
    const execDoctl = vi.fn(() => {
      throw new Error("doctl unreachable");
    });
    const stdout = vi.fn();
    const stderr = vi.fn();

    const code = runDiagnostics(["--app-id", "app-123"], {
      execDoctl,
      stdout,
      stderr,
      appendFile: vi.fn(),
      readFile: vi.fn(),
    });

    expect(code).toBe(0);
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining("doctl unreachable"));
  });
});

describe("deploy-services.yml wiring", () => {
  const checkoutIdx = DEPLOY_WORKFLOW.indexOf("actions/checkout@");
  const triggerIdx = DEPLOY_WORKFLOW.indexOf("- name: Trigger deployment");
  const triggerBlock = DEPLOY_WORKFLOW.slice(
    triggerIdx,
    DEPLOY_WORKFLOW.indexOf("\n  verify:", triggerIdx)
  );

  it("checks out the repo before Trigger deployment runs", () => {
    expect(checkoutIdx).toBeGreaterThan(-1);
    expect(triggerIdx).toBeGreaterThan(checkoutIdx);
  });

  it("invokes diagnose-do-deployment.mjs with || true on deployment failure", () => {
    expect(triggerBlock).toContain(
      'node scripts/diagnose-do-deployment.mjs --app-id "$APP_ID" --output-file /tmp/do-deploy-output.txt || true'
    );
    expect(triggerBlock).toContain("printf '%s\\n' \"$DEPLOY_OUTPUT\" > /tmp/do-deploy-output.txt");
  });

  it("keeps the set -e safe doctl assignment and has no ${{ }} interpolation", () => {
    expect(triggerBlock).toContain(
      'if DEPLOY_OUTPUT=$(doctl apps create-deployment "$APP_ID" --wait 2>&1); then'
    );
    expect(triggerBlock).not.toContain("${{");
  });
});
