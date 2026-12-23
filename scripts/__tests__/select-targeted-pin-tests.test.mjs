import { describe, it, expect } from "vitest";
import { selectTargetedPinTests } from "../select-targeted-pin-tests.mjs";

const SAMPLE_TESTS = [
  "precheck.test.mjs",
  "local-ci-precheck-mirror.test.mjs",
  "pre-push-typecheck-hook.test.mjs",
  "post-edit-dispatcher.test.mjs",
  "run-related-tests-hook.test.mjs",
  "check-hook-wiring.test.mjs",
  "check-hooks-active.test.mjs",
  "hook-timeouts.test.mjs",
  "ci-test-shards.test.mjs",
  "ci-job-consolidation.test.mjs",
  "check-workflow-permissions.test.mjs",
  "check-action-pins.test.mjs",
  "check-ci-gate-coverage.test.mjs",
  "check-prisma-index-coverage.test.mjs",
  "check-destructive-migrations.test.mjs",
  "check-schema-compat.test.mjs",
  "check-rialto-changeset.test.mjs",
  "check-phantom-tokens.test.mjs",
  "check-hospitality-e2e-specs.test.mjs",
  "check-i18n-catalogs.test.mjs",
  "check-fitness-check-wiring.test.mjs",
  "run-repo-audit.test.mjs",
  "check-claude-md-table-drift.test.mjs",
  "check-instruction-budget.test.mjs",
  "check-dep-versions.test.mjs",
  "unrelated-sensor.test.mjs",
];

describe("selectTargetedPinTests", () => {
  it("returns an empty list when no files changed", () => {
    expect(selectTargetedPinTests([], SAMPLE_TESTS)).toEqual([]);
  });

  it("selects direct script test and wiring check when a script changes", () => {
    const selected = selectTargetedPinTests(["scripts/precheck.mjs"], SAMPLE_TESTS);
    expect(selected).toContain("scripts/__tests__/precheck.test.mjs");
    expect(selected).not.toContain("scripts/__tests__/unrelated-sensor.test.mjs");
  });

  it("includes itself when a test file under scripts/__tests__/ changes", () => {
    const selected = selectTargetedPinTests(
      ["scripts/__tests__/unrelated-sensor.test.mjs"],
      SAMPLE_TESTS
    );
    expect(selected).toEqual(["scripts/__tests__/unrelated-sensor.test.mjs"]);
  });

  it("selects workflow-specific and global workflow pins when ci.yml changes", () => {
    const selected = selectTargetedPinTests([".github/workflows/ci.yml"], SAMPLE_TESTS);
    expect(selected).toContain("scripts/__tests__/ci-test-shards.test.mjs");
    expect(selected).toContain("scripts/__tests__/ci-job-consolidation.test.mjs");
    expect(selected).toContain("scripts/__tests__/local-ci-precheck-mirror.test.mjs");
    expect(selected).toContain("scripts/__tests__/check-workflow-permissions.test.mjs");
    expect(selected).toContain("scripts/__tests__/check-action-pins.test.mjs");
    expect(selected).toContain("scripts/__tests__/check-ci-gate-coverage.test.mjs");
    expect(selected).not.toContain("scripts/__tests__/unrelated-sensor.test.mjs");
  });

  it("selects hook wiring, timeout, and matching hook tests when a Claude hook changes", () => {
    const selected = selectTargetedPinTests([".claude/hooks/post-edit.sh"], SAMPLE_TESTS);
    expect(selected).toContain("scripts/__tests__/post-edit-dispatcher.test.mjs");
    expect(selected).toContain("scripts/__tests__/check-hook-wiring.test.mjs");
    expect(selected).toContain("scripts/__tests__/hook-timeouts.test.mjs");
    expect(selected).not.toContain("scripts/__tests__/check-rialto-changeset.test.mjs");
  });

  it("selects prisma and migration pins when schema.prisma changes", () => {
    const selected = selectTargetedPinTests(
      ["services/reservations/prisma/schema.prisma"],
      SAMPLE_TESTS
    );
    expect(selected).toContain("scripts/__tests__/check-prisma-index-coverage.test.mjs");
    expect(selected).toContain("scripts/__tests__/check-destructive-migrations.test.mjs");
    expect(selected).toContain("scripts/__tests__/check-schema-compat.test.mjs");
    expect(selected).not.toContain("scripts/__tests__/unrelated-sensor.test.mjs");
  });

  it("selects rialto and hospitality pins for their respective packages", () => {
    const rialto = selectTargetedPinTests(["packages/rialto/src/Button.tsx"], SAMPLE_TESTS);
    expect(rialto).toContain("scripts/__tests__/check-rialto-changeset.test.mjs");
    expect(rialto).toContain("scripts/__tests__/check-phantom-tokens.test.mjs");

    const hosp = selectTargetedPinTests(["apps/hospitality/src/App.tsx"], SAMPLE_TESTS);
    expect(hosp).toContain("scripts/__tests__/check-hospitality-e2e-specs.test.mjs");
    expect(hosp).toContain("scripts/__tests__/check-i18n-catalogs.test.mjs");
    expect(hosp).toContain("scripts/__tests__/check-phantom-tokens.test.mjs");
  });

  it("selects instruction and table-drift pins when CLAUDE.md changes", () => {
    const selected = selectTargetedPinTests(["CLAUDE.md"], SAMPLE_TESTS);
    expect(selected).toContain("scripts/__tests__/check-claude-md-table-drift.test.mjs");
    expect(selected).toContain("scripts/__tests__/check-instruction-budget.test.mjs");
  });

  it("selects run-repo-audit.test.mjs when a check-*.mjs script or root package.json changes", () => {
    expect(selectTargetedPinTests(["scripts/check-visual-regression.mjs"], SAMPLE_TESTS)).toContain(
      "scripts/__tests__/run-repo-audit.test.mjs"
    );
    expect(selectTargetedPinTests(["package.json"], SAMPLE_TESTS)).toContain(
      "scripts/__tests__/run-repo-audit.test.mjs"
    );
  });

  it("deduplicates and sorts selected tests deterministically", () => {
    const selected = selectTargetedPinTests(
      [".claude/hooks/post-edit.sh", ".claude/settings.json"],
      SAMPLE_TESTS
    );
    expect(selected).toEqual([...new Set(selected)].sort());
  });
});
