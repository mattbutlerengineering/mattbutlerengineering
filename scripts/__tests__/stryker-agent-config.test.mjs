import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect } from "vitest";
import usersConfig from "../../stryker.config.mjs";
import agentConfig from "../../stryker.agent.config.mjs";

const root = resolve(import.meta.dirname, "../..");

describe("stryker.agent.config.mjs (#12668)", () => {
  it("mutates only existing, non-test agent source files", () => {
    expect(agentConfig.mutate.length).toBeGreaterThan(0);
    for (const file of agentConfig.mutate) {
      expect(file.startsWith("services/agent/src/")).toBe(true);
      expect(file).not.toMatch(/\.test\.ts$/);
      expect(existsSync(resolve(root, file))).toBe(true);
    }
  });

  it("points vitest at the agent stryker config with related mode off", () => {
    expect(agentConfig.vitest).toEqual({
      configFile: "services/agent/vitest.stryker.config.ts",
      related: false,
      dir: "services/agent",
    });
  });

  it("runs only test files that exist, and one for every mutated module", async () => {
    const { default: narrowed } = await import("../../services/agent/vitest.stryker.config.ts");
    const include = narrowed.test?.include ?? [];
    expect(include.length).toBeGreaterThan(0);
    for (const pattern of include) {
      expect(existsSync(resolve(root, "services/agent", pattern))).toBe(true);
    }
    for (const file of agentConfig.mutate) {
      const test = file.replace("services/agent/", "").replace(/\.ts$/, ".test.ts");
      expect(include).toContain(test);
    }
  });

  it("does not ignore the agent tree it needs in the sandbox", () => {
    expect(agentConfig.ignorePatterns).not.toContain("services/agent/**");
    expect(agentConfig.ignorePatterns).toContain("services/users/**");
    expect(agentConfig.ignorePatterns).toContain("services/reservations/**");
  });

  it("reuses the users pilot's runner, plugin, mutator exclusions and thresholds", () => {
    expect(agentConfig.testRunner).toBe(usersConfig.testRunner);
    expect(agentConfig.plugins).toEqual(usersConfig.plugins);
    expect(agentConfig.mutator).toEqual(usersConfig.mutator);
    expect(agentConfig.thresholds).toEqual(usersConfig.thresholds);
    expect(agentConfig.thresholds.high).toBe(80);
    expect(agentConfig.coverageAnalysis).toBe("off");
  });

  it("writes its report where the other runs do not", () => {
    expect(agentConfig.jsonReporter?.fileName).toBe("reports/mutation-agent/mutation.json");
    expect(agentConfig.htmlReporter?.fileName).toBe("reports/mutation-agent/mutation.html");
  });

  it("is wired into the mutation workflow with its own artifact and summary", () => {
    const workflow = readFileSync(resolve(root, ".github/workflows/mutation-testing.yml"), "utf8");
    expect(workflow).toContain("stryker run stryker.agent.config.mjs");
    expect(workflow).toContain("reports/mutation-agent/");
    expect(workflow).toContain("reports/mutation-agent/mutation.json");
  });
});
