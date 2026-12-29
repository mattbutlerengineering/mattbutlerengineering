import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect } from "vitest";
// @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
import usersConfig from "../../stryker.config.mjs";
// @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
import agentConfig from "../../stryker.agent.config.mjs";

const ROOT = resolve(import.meta.dirname, "../..");

describe("stryker.agent.config.mjs (#12668)", () => {
  it("mutates the form-fill and write-safety modules only, never test files", () => {
    expect(agentConfig.mutate).toEqual([
      "services/agent/src/routes/gen-form-fill-tools.ts",
      "services/agent/src/routes/gen-agent-conversation-tools.ts",
      "services/agent/src/routes/gen-write-outcome.ts",
      "services/agent/src/routes/gen-undo-window.ts",
      "services/agent/src/routes/gen-confirmed-runs.ts",
      "services/agent/src/routes/gen-tool-support.ts",
    ]);
    for (const file of agentConfig.mutate) {
      expect(file).not.toMatch(/\.test\.ts$/);
      expect(existsSync(resolve(ROOT, file))).toBe(true);
    }
  });

  it("points vitest at the narrowed agent stryker config with related mode off", () => {
    expect(agentConfig.vitest).toEqual({
      configFile: "services/agent/vitest.stryker.config.ts",
      related: false,
      dir: "services/agent",
    });
  });

  it("narrows the stryker vitest config to existing unit test files while keeping base env", async () => {
    // @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
    const { default: base } = await import("../../services/agent/vitest.config.ts");
    // @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
    const { default: narrowed } = await import("../../services/agent/vitest.stryker.config.ts");
    expect(narrowed.test?.env).toEqual(base.test?.projects?.[0]?.test?.env);
    expect(narrowed.test?.env).toBeDefined();
    // #14617: the base config is a `projects` config (shared + isolated); a
    // root-level include next to `projects` is ignored and Stryker's dry run
    // finds no tests, so the narrowed config must be flat.
    expect(narrowed.test?.projects).toBeUndefined();
    expect(narrowed.test?.include?.length).toBeGreaterThan(0);
    expect(narrowed.test?.include).not.toContain("src/**/*.test.ts");
    for (const testFile of narrowed.test?.include ?? []) {
      expect(existsSync(resolve(ROOT, "services/agent", testFile))).toBe(true);
    }
  });

  it("does not ignore the agent tree or generated Prisma client it needs in the sandbox", () => {
    expect(agentConfig.ignorePatterns).not.toContain("services/agent/**");
    expect(agentConfig.ignorePatterns).not.toContain("**/generated/**");
    expect(agentConfig.ignorePatterns).toContain("services/users/**");
    expect(agentConfig.ignorePatterns).toContain("services/reservations/**");
    expect(agentConfig.ignorePatterns).toContain("services/agent/node_modules/**");
  });

  it("reuses the users pilot's runner, plugin, mutator exclusions and thresholds", () => {
    expect(agentConfig.testRunner).toBe(usersConfig.testRunner);
    expect(agentConfig.plugins).toEqual(usersConfig.plugins);
    expect(agentConfig.mutator).toEqual(usersConfig.mutator);
    expect(agentConfig.thresholds).toEqual(usersConfig.thresholds);
    expect(agentConfig.coverageAnalysis).toBe("off");
  });

  it("writes its report to its own directory so runs cannot overwrite each other", () => {
    expect(agentConfig.jsonReporter?.fileName).toBe("reports/mutation-agent/mutation.json");
    expect(agentConfig.htmlReporter?.fileName).toBe("reports/mutation-agent/mutation.html");
  });

  it("is wired into mutation-testing.yml, record-summary-rows.yml, and .gitignore", () => {
    const mutationWorkflow = readFileSync(
      resolve(ROOT, ".github/workflows/mutation-testing.yml"),
      "utf8"
    );
    expect(mutationWorkflow).toContain("--filter @mbe/agent-service...");
    expect(mutationWorkflow).toContain(
      "tools/mutation-testing/node_modules/.bin/stryker run stryker.agent.config.mjs"
    );
    expect(mutationWorkflow).toContain("name: mutation-report-agent");
    expect(mutationWorkflow).toContain("path: reports/mutation-agent/");
    expect(mutationWorkflow).toContain("reports/mutation-agent/mutation.json");
    expect(mutationWorkflow).toContain("services/agent >>");

    const recordWorkflow = readFileSync(
      resolve(ROOT, ".github/workflows/record-summary-rows.yml"),
      "utf8"
    );
    expect(recordWorkflow).toContain("name: mutation-report-agent");
    expect(recordWorkflow).toContain("path: ${{ runner.temp }}/mutation-report-agent");
    expect(recordWorkflow).toContain('--extra "$RUNNER_TEMP/mutation-report-agent/mutation.json"');

    const gitignore = readFileSync(resolve(ROOT, ".gitignore"), "utf8");
    expect(gitignore).toContain("reports/mutation-agent/");
  });
});
