import { describe, it, expect } from "vitest";
import { buildLanes, needsCliBuild, parseArgs } from "../precheck.mjs";

const names = (argv) => buildLanes(parseArgs(argv)).map((l) => l.name);
const BUILD_CLI_CMD = "pnpm build --filter '@mbe/cli...'";

describe("precheck lanes", () => {
  it("default run covers every CI-blocking lane except tests", () => {
    expect(names([])).toEqual([
      "lint+typecheck",
      "knip",
      "arch-audit",
      "drift",
      "size",
      "repo-audit",
    ]);
  });

  it("--skip-knip and --skip-size drop those lanes", () => {
    expect(names(["--skip-knip", "--skip-size"])).toEqual([
      "lint+typecheck",
      "arch-audit",
      "drift",
      "repo-audit",
    ]);
  });

  it("--include-tests adds the tests lane with the scripts suite and affected packages", () => {
    const lane = buildLanes(parseArgs(["--include-tests"])).find((l) => l.name === "tests");
    expect(lane.cmd).toContain("pnpm --dir scripts test");
    expect(lane.cmd).toContain("--filter='...[origin/main]'");
  });

  it("--typecheck-only and --lint-only run one turbo task", () => {
    expect(buildLanes(parseArgs(["--typecheck-only"]))).toEqual([
      { name: "typecheck", cmd: "pnpm turbo run typecheck --continue" },
    ]);
    expect(buildLanes(parseArgs(["--lint-only"]))).toEqual([
      { name: "lint", cmd: "pnpm turbo run lint --continue" },
    ]);
  });

  it("--drift-only runs just the drift lane", () => {
    expect(names(["--drift-only"])).toEqual(["drift"]);
  });

  it("rejects unknown flags", () => {
    expect(() => parseArgs(["--bogus"])).toThrow(/unknown flag/i);
  });

  it("never builds @mbe/cli inside more than one lane (arch-audit and drift both need it, #12763)", () => {
    for (const argv of [[], ["--drift-only"], ["--skip-knip", "--skip-size"]]) {
      const lanes = buildLanes(parseArgs(argv));
      const buildCount = lanes.filter((l) => l.cmd.includes(BUILD_CLI_CMD)).length;
      expect(buildCount).toBeLessThanOrEqual(1);
    }
  });

  it("needsCliBuild is true whenever a lane needing the build runs, so main() builds it once up front", () => {
    expect(needsCliBuild(parseArgs([]))).toBe(true);
    expect(needsCliBuild(parseArgs(["--drift-only"]))).toBe(true);
    expect(needsCliBuild(parseArgs(["--typecheck-only"]))).toBe(false);
    expect(needsCliBuild(parseArgs(["--lint-only"]))).toBe(false);
  });
});
