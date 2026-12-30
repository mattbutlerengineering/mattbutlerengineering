/**
 * Unit + contract tests for scripts/e2e-select-specs.mjs — PR-scoped E2E spec
 * selection and dynamic shard sizing.
 *
 * Every guard here protects the fail-open direction:
 *  1. 100% bidirectional spec registry coverage against disk for hospitality,
 *     marketing, and gen (a new spec cannot be silently dropped — #3955).
 *  2. Unmapped specs on disk are automatically included in every subset.
 *  3. Shared shell, i18n-unrelated global infra, rialto, e2e harness, workflow
 *     files, and ANY unrecognized path under an app fail open to `full`.
 *  4. Adding paths is monotonic (never shrinks the selected specs or downgrades
 *     `full` to `subset` — required for blobless `--no-renames`).
 *  5. Dynamic shard matrix matches PWTEST_SHARD_WEIGHTS length (empty when
 *     sharding < 4, `"20:29:28:23"` when full 4-shard).
 *  6. Blobless git safety: only `git diff --name-only --no-renames origin/main...HEAD`.
 *  7. Output spec arguments are strictly validated relative `e2e/<file>` paths.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  FULL_HOSPITALITY_SHARDS,
  FULL_HOSPITALITY_SHARD_WEIGHTS,
  GEN_CORE_SMOKE,
  GEN_SPEC_REGISTRY,
  HOSPITALITY_BACKEND_SMOKE,
  HOSPITALITY_CORE_SMOKE,
  HOSPITALITY_SPEC_REGISTRY,
  MARKETING_CORE_SMOKE,
  MARKETING_SPEC_REGISTRY,
  discoverSuiteSpecs,
  formatGithubOutputs,
  selectAllSuitesFull,
  selectSpecsForPaths,
} from "../e2e-select-specs.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

describe("e2e-select-specs bidirectional spec registry coverage (#3955 guard)", () => {
  it("registers every Playwright spec on disk in apps/hospitality/e2e/ and no phantom specs", () => {
    const onDisk = discoverSuiteSpecs("hospitality", ROOT);
    const registered = Object.keys(HOSPITALITY_SPEC_REGISTRY).sort();
    expect(registered).toEqual(onDisk);
    // 71 after ADR-041 (#12840) retired 20 legacy V1 availability specs and added availability-v2.spec.ts.
    expect(onDisk.length).toBeGreaterThanOrEqual(70);
  });

  it("registers every Playwright spec on disk in apps/marketing/e2e/ and no phantom specs", () => {
    const onDisk = discoverSuiteSpecs("marketing", ROOT);
    const registered = Object.keys(MARKETING_SPEC_REGISTRY).sort();
    expect(registered).toEqual(onDisk);
    expect(onDisk.length).toBeGreaterThanOrEqual(12);
  });

  it("registers every Playwright spec on disk in apps/gen/e2e/ and no phantom specs", () => {
    const onDisk = discoverSuiteSpecs("gen", ROOT);
    const registered = Object.keys(GEN_SPEC_REGISTRY).sort();
    expect(registered).toEqual(onDisk);
    expect(onDisk.length).toBeGreaterThanOrEqual(7);
  });

  // A Timeline change once merged green while deposit-enabled-config.spec.ts, registered for the
  // booking widget only, failed on main: its cancel dialog test was never selected.
  it("selects every spec that opens the Timeline for a Timeline change", () => {
    /** Open the Timeline only as the page behind the chat panel or the feedback dialog. */
    const backdropOnly = [
      "chat-resize.spec.ts",
      "chat-theme-a11y.spec.ts",
      "chat-viewport-fit.spec.ts",
      "feedback.spec.ts",
    ];
    const missing = Object.entries(HOSPITALITY_SPEC_REGISTRY)
      .filter(([, { domains }]) => !domains.includes("timeline"))
      .map(([spec]) => spec)
      .filter((spec) =>
        /goto\(\s*["'`]\/?timeline/.test(
          readFileSync(resolve(ROOT, "apps/hospitality/e2e", spec), "utf8")
        )
      );
    expect(missing).toEqual(backdropOnly);
  });

  it("only references real registered specs in core smoke and backend smoke sets", () => {
    for (const s of [...HOSPITALITY_CORE_SMOKE, ...HOSPITALITY_BACKEND_SMOKE]) {
      expect(HOSPITALITY_SPEC_REGISTRY).toHaveProperty(s);
    }
    for (const s of MARKETING_CORE_SMOKE) {
      expect(MARKETING_SPEC_REGISTRY).toHaveProperty(s);
    }
    for (const s of GEN_CORE_SMOKE) {
      expect(GEN_SPEC_REGISTRY).toHaveProperty(s);
    }
  });
});

describe("hospitality PR spec selection", () => {
  it("selects a tight 1-shard subset for a booking-widget component PR", () => {
    const plan = selectSpecsForPaths([
      "apps/hospitality/src/components/booking-widget/TimeSlotPicker.tsx",
    ]);
    expect(plan.hospitality.mode).toBe("subset");
    expect(plan.hospitality.shards).toEqual([1]);
    expect(plan.hospitality.shardWeights).toBe("");
    expect(plan.hospitality.specs).toContain("e2e/booking-widget.spec.ts");
    expect(plan.hospitality.specs).toContain("e2e/booking-choose-table.spec.ts");
    expect(plan.hospitality.specs).toContain("e2e/a11y.test.ts");
    expect(plan.hospitality.specs).not.toContain("e2e/locale-sweep.spec.ts");
    expect(plan.hospitality.specs).not.toContain("e2e/availability-v2.spec.ts");
    expect(plan.hospitality.specs).not.toContain("e2e/timeline-phone-dialogs.spec.ts");
    expect(plan.hospitality.specs).toContain("e2e/group-command-center.spec.ts");
    expect(plan.hospitality.specs.length).toBeLessThanOrEqual(20);
  });

  it("selects availability specs for an availability component PR", () => {
    const plan = selectSpecsForPaths([
      "apps/hospitality/src/components/availability/AvailabilityCalendar.tsx",
    ]);
    expect(plan.hospitality.mode).toBe("subset");
    expect(plan.hospitality.specs).toContain("e2e/availability-v2.spec.ts");
    expect(plan.hospitality.specs).toContain("e2e/availability-rail.spec.ts");
    expect(plan.hospitality.specs).toContain("e2e/a11y.test.ts");
    expect(plan.hospitality.specs).not.toContain("e2e/timeline-phone-dialogs.spec.ts");
    expect(plan.hospitality.specs).not.toContain("e2e/locale-sweep.spec.ts");
  });

  it("selects a 2-shard subset for a timeline component PR", () => {
    const plan = selectSpecsForPaths(["apps/hospitality/src/components/timeline/TimelineGrid.tsx"]);
    expect(plan.hospitality.mode).toBe("subset");
    expect(plan.hospitality.shards).toEqual([1, 2]);
    expect(plan.hospitality.specs).toContain("e2e/timeline.spec.ts");
    expect(plan.hospitality.specs).toContain("e2e/timeline-phone-dialogs.spec.ts");
    expect(plan.hospitality.specs).not.toContain("e2e/availability-v2.spec.ts");
  });

  it("selects a 1-shard subset for a floor-plan, chat, guests, menus, or settings PR", () => {
    for (const [changedPath, expectedSpec] of [
      ["apps/hospitality/src/components/floor-plan/FloorCanvas.tsx", "e2e/floor-plan.spec.ts"],
      ["apps/hospitality/src/components/chat/ChatPanel.tsx", "e2e/chat-scripted-stream.spec.ts"],
      ["apps/hospitality/src/components/crm/GuestDrawer.tsx", "e2e/guests.spec.ts"],
      ["apps/hospitality/src/components/menus/MenuEditor.tsx", "e2e/menus.spec.ts"],
      ["apps/hospitality/src/pages/SettingsPage.tsx", "e2e/settings.spec.ts"],
      ["apps/hospitality/src/pages/HostStandPage.tsx", "e2e/host-stand.spec.ts"],
      ["apps/hospitality/src/pages/WaitlistPage.tsx", "e2e/waitlist.spec.ts"],
      ["apps/hospitality/src/pages/BriefingPage.tsx", "e2e/briefing.spec.ts"],
    ]) {
      const plan = selectSpecsForPaths([changedPath]);
      expect(plan.hospitality.mode, changedPath).toBe("subset");
      expect(plan.hospitality.shards, changedPath).toEqual([1]);
      expect(plan.hospitality.specs, changedPath).toContain(expectedSpec);
      expect(plan.hospitality.specs, changedPath).toContain("e2e/a11y.test.ts");
    }
  });

  it("runs only the edited spec plus core smoke for a single E2E spec edit", () => {
    const plan = selectSpecsForPaths(["apps/hospitality/e2e/floor-plan-status.spec.ts"]);
    expect(plan.hospitality.mode).toBe("subset");
    expect(plan.hospitality.shards).toEqual([1]);
    expect(plan.hospitality.specs).toContain("e2e/floor-plan-status.spec.ts");
    expect(plan.hospitality.specs).toContain("e2e/a11y.test.ts");
    expect(plan.hospitality.specs.length).toBeLessThanOrEqual(5);
  });

  it("runs a 1-shard backend smoke subset for backend-only PRs (89/90 specs are page.route-mocked)", () => {
    const plan = selectSpecsForPaths([
      "services/reservations/src/routes/availability.ts",
      "services/reservations/src/services/hold.ts",
    ]);
    expect(plan.hospitality.mode).toBe("subset");
    expect(plan.hospitality.shards).toEqual([1]);
    expect(plan.hospitality.shardWeights).toBe("");
    for (const s of HOSPITALITY_BACKEND_SMOKE) {
      expect(plan.hospitality.specs).toContain(`e2e/${s}`);
    }
    expect(plan.hospitality.specs.length).toBe(HOSPITALITY_BACKEND_SMOKE.length);
  });

  it("selects locale-focused specs on i18n catalog edits without running unrelated suites", () => {
    const plan = selectSpecsForPaths(["apps/hospitality/src/i18n/catalogs/es-MX.json"]);
    expect(plan.hospitality.mode).toBe("subset");
    expect(plan.hospitality.shards).toEqual([1, 2, 3, 4]);
    expect(plan.hospitality.specs).toContain("e2e/locale-sweep.spec.ts");
    expect(plan.hospitality.specs).toContain("e2e/availability-locale.spec.ts");
    expect(plan.hospitality.specs).not.toContain("e2e/timeline-phone-dialogs.spec.ts");
  });

  it("maps visual-only screenshots and capture helper to core smoke only (#13176, #13213)", () => {
    const coreSpecs = HOSPITALITY_CORE_SMOKE.map((s) => `e2e/${s}`).sort();
    for (const path of [
      "apps/hospitality/e2e/screenshots/dashboard-loaded.png",
      "apps/hospitality/e2e/helpers/visual-capture.ts",
    ]) {
      const plan = selectSpecsForPaths([path]);
      expect(plan.hospitality.mode, path).toBe("subset");
      expect(plan.hospitality.shards, path).toEqual([1]);
      expect(plan.hospitality.domains, path).toEqual(["core"]);
      expect(plan.hospitality.specs, path).toEqual(coreSpecs);
      expect(plan.hospitality.specs, path).not.toContain("e2e/availability-v2.spec.ts");
      expect(plan.hospitality.specs, path).not.toContain("e2e/timeline.spec.ts");
    }
  });

  it("maps hospitality visual-only configs and build scripts to core smoke only (#13225, #13232)", () => {
    const coreSpecs = HOSPITALITY_CORE_SMOKE.map((s) => `e2e/${s}`).sort();
    for (const path of [
      "apps/hospitality/playwright.visual.config.ts",
      "apps/hospitality/playwright.noise-floor.config.ts",
      "apps/hospitality/scripts/check-chunk-coverage.mjs",
    ]) {
      const plan = selectSpecsForPaths([path]);
      expect(plan.hospitality.mode, path).toBe("subset");
      expect(plan.hospitality.shards, path).toEqual([1]);
      expect(plan.hospitality.domains, path).toEqual(["core"]);
      expect(plan.hospitality.specs, path).toEqual(coreSpecs);
    }
    expect(selectSpecsForPaths(["apps/hospitality/playwright.config.ts"]).hospitality.mode).toBe(
      "full"
    );
  });

  it("maps remaining non-E2E hospitality helpers, harnesses, and meta configs to core smoke only (#13331, #13336)", () => {
    const coreSpecs = HOSPITALITY_CORE_SMOKE.map((s) => `e2e/${s}`).sort();
    for (const path of [
      "apps/hospitality/e2e/launch-demo/availability-tour.ts",
      "apps/hospitality/e2e/ui-quality.capture.ts",
      "apps/hospitality/e2e/noise-floor-perturbation.css",
      "apps/hospitality/e2e/__rule-fixture__.ts",
      "apps/hospitality/e2e/cancelled-message-locator.test.ts",
      "apps/hospitality/e2e/mid-month-clock.test.ts",
      "apps/hospitality/e2e/ui-quality-feedback-mock.test.ts",
      "apps/hospitality/e2e/ui-quality-invite-mock.test.ts",
      "apps/hospitality/e2e/ui-quality-proposal-mock.test.ts",
      "apps/hospitality/e2e/fixtures/floor-plan-detail-visual.json",
      "apps/hospitality/playwright.journey.config.ts",
      "apps/hospitality/playwright.responsive.config.ts",
      "apps/hospitality/src/test/setup.ts",
      "apps/hospitality/.claude/settings.json",
      "apps/hospitality/.coverage-thresholds.json",
      "apps/hospitality/.cursorrules",
      "apps/hospitality/.env.example",
      "apps/hospitality/.gitignore",
    ]) {
      const plan = selectSpecsForPaths([path]);
      expect(plan.hospitality.mode, path).toBe("subset");
      expect(plan.hospitality.shards, path).toEqual([1]);
      expect(plan.hospitality.domains, path).toEqual(["core"]);
      expect(plan.hospitality.specs, path).toEqual(coreSpecs);
    }
    expect(selectSpecsForPaths(["apps/hospitality/playwright.config.ts"]).hospitality.mode).toBe(
      "full"
    );
  });

  it("maps hospitality public floor-plan textures to floor-plan domain (#13331, #13336)", () => {
    const plan = selectSpecsForPaths(["apps/hospitality/public/floor-plan/textures/hardwood.png"]);
    expect(plan.hospitality.mode).toBe("subset");
    expect(plan.hospitality.domains).toEqual(["floor-plan"]);
    expect(plan.hospitality.specs).toContain("e2e/floor-plan.spec.ts");
    expect(plan.hospitality.specs).toContain("e2e/floor-plan-status.spec.ts");
    expect(plan.hospitality.specs).toContain("e2e/a11y.test.ts");
    expect(plan.hospitality.specs).not.toContain("e2e/availability-v2.spec.ts");
    expect(plan.hospitality.specs).not.toContain("e2e/locale-sweep.spec.ts");
  });

  it("maps visual-scroll.ts helper to availability domain only (#13176, #13213)", () => {
    const plan = selectSpecsForPaths(["apps/hospitality/e2e/helpers/visual-scroll.ts"]);
    expect(plan.hospitality.mode).toBe("subset");
    expect(plan.hospitality.domains).toEqual(["availability"]);
    expect(plan.hospitality.specs).toContain("e2e/visual-scroll.spec.ts");
    expect(plan.hospitality.specs).toContain("e2e/availability-v2.spec.ts");
    expect(plan.hospitality.specs).toContain("e2e/a11y.test.ts");
    expect(plan.hospitality.specs).not.toContain("e2e/settings.spec.ts");
    expect(plan.hospitality.specs).not.toContain("e2e/timeline-phone-dialogs.spec.ts");
  });

  it("maps choose-radio.ts helper to availability and settings domains (#13176, #13213)", () => {
    const plan = selectSpecsForPaths(["apps/hospitality/e2e/helpers/choose-radio.ts"]);
    expect(plan.hospitality.mode).toBe("subset");
    expect(plan.hospitality.domains).toEqual(["availability", "settings"]);
    expect(plan.hospitality.specs).toContain("e2e/availability-v2.spec.ts");
    expect(plan.hospitality.specs).toContain("e2e/settings.spec.ts");
    expect(plan.hospitality.specs).toContain("e2e/a11y.test.ts");
    expect(plan.hospitality.specs).not.toContain("e2e/timeline-phone-dialogs.spec.ts");
  });

  it("maps useTimeUpgrades.ts hook to briefing-dashboard, settings, and timeline (#13176, #13213)", () => {
    const plan = selectSpecsForPaths(["apps/hospitality/src/hooks/useTimeUpgrades.ts"]);
    expect(plan.hospitality.mode).toBe("subset");
    expect(plan.hospitality.domains).toEqual(["briefing-dashboard", "settings", "timeline"]);
    expect(plan.hospitality.specs).toContain("e2e/briefing.spec.ts");
    expect(plan.hospitality.specs).toContain("e2e/dashboard.spec.ts");
    expect(plan.hospitality.specs).toContain("e2e/settings.spec.ts");
    expect(plan.hospitality.specs).toContain("e2e/time-upgrades.spec.ts");
    expect(plan.hospitality.specs).toContain("e2e/timeline.spec.ts");
    expect(plan.hospitality.specs).toContain("e2e/a11y.test.ts");
    expect(plan.hospitality.specs).not.toContain("e2e/availability-v2.spec.ts");
    expect(plan.hospitality.specs).not.toContain("e2e/locale-sweep.spec.ts");
  });

  it.each([
    "packages/rialto/src/components/Button/Button.tsx",
    "apps/hospitality/src/App.tsx",
    "apps/hospitality/src/main.tsx",
    "apps/hospitality/src/components/DashboardLayout.tsx",
    "apps/hospitality/src/components/AppNav.tsx",
    "apps/hospitality/src/index.css",
    "apps/hospitality/src/providers/QueryProvider.tsx",
    "apps/hospitality/src/contexts/VenueContext.tsx",
    "apps/hospitality/e2e/api-mocks.ts",
    "apps/hospitality/e2e/fixtures.ts",
    "apps/hospitality/playwright.config.ts",
    "apps/hospitality/vite.config.ts",
    "apps/hospitality/package.json",
    "apps/hospitality/src/some-brand-new-unmapped-file.ts",
    ".github/workflows/e2e.yml",
    "scripts/e2e-select-specs.mjs",
  ])("fails open to full 4-shard suite when shared or unknown path %s changes", (changedPath) => {
    const plan = selectSpecsForPaths([changedPath]);
    expect(plan.hospitality.mode, changedPath).toBe("full");
    expect(plan.hospitality.shards, changedPath).toEqual(FULL_HOSPITALITY_SHARDS);
    expect(plan.hospitality.shardWeights, changedPath).toBe(FULL_HOSPITALITY_SHARD_WEIGHTS);
    expect(plan.hospitality.specs, changedPath).toEqual([]);
  });

  it("automatically includes any unmapped spec file discovered on disk in subset mode (fail-open)", () => {
    const plan = selectSpecsForPaths(["apps/hospitality/src/components/menus/MenuEditor.tsx"], {
      specsOnDisk: {
        hospitality: [...Object.keys(HOSPITALITY_SPEC_REGISTRY), "brand-new-unregistered.spec.ts"],
      },
    });
    expect(plan.hospitality.mode).toBe("subset");
    expect(plan.hospitality.specs).toContain("e2e/menus.spec.ts");
    expect(plan.hospitality.specs).toContain("e2e/brand-new-unregistered.spec.ts");
  });

  it("promotes to full when combined domains exceed half the suite", () => {
    const plan = selectSpecsForPaths([
      "apps/hospitality/src/components/availability/AvailabilityCalendar.tsx",
      "apps/hospitality/src/components/timeline/TimelineGrid.tsx",
      "apps/hospitality/src/i18n/catalogs/en-US.json",
    ]);
    expect(plan.hospitality.mode).toBe("full");
    expect(plan.hospitality.shards).toEqual(FULL_HOSPITALITY_SHARDS);
    expect(plan.hospitality.shardWeights).toBe(FULL_HOSPITALITY_SHARD_WEIGHTS);
  });

  it("forces full mode across all suites via selectAllSuitesFull()", () => {
    const full = selectAllSuitesFull();
    expect(full.hospitality.mode).toBe("full");
    expect(full.hospitality.shards).toEqual(FULL_HOSPITALITY_SHARDS);
    expect(full.hospitality.shardWeights).toBe(FULL_HOSPITALITY_SHARD_WEIGHTS);
    expect(full.hospitality.specs).toEqual([]);
    expect(full.marketing.mode).toBe("full");
    expect(full.gen.mode).toBe("full");
  });
});

describe("marketing and gen PR spec selection", () => {
  it("selects narrow marketing subset for a single page change", () => {
    const plan = selectSpecsForPaths(["apps/marketing/src/pages/StatusPage.tsx"]);
    expect(plan.marketing.mode).toBe("subset");
    expect(plan.marketing.specs).toContain("e2e/status.spec.ts");
    expect(plan.marketing.specs).toContain("e2e/a11y.test.ts");
    expect(plan.marketing.specs).not.toContain("e2e/ai-health.spec.ts");
  });

  it("maps marketing visual-only specs, configs, and capture helpers to core smoke only (#13225, #13232)", () => {
    const coreSpecs = MARKETING_CORE_SMOKE.map((s) => `e2e/${s}`).sort();
    for (const path of [
      "apps/marketing/e2e/visual.spec.ts",
      "apps/marketing/playwright.visual.config.ts",
      "apps/marketing/playwright.noise-floor.config.ts",
      "apps/marketing/e2e/ui-quality.capture.ts",
    ]) {
      const plan = selectSpecsForPaths([path]);
      expect(plan.marketing.mode, path).toBe("subset");
      expect(plan.marketing.domains, path).toEqual(["core"]);
      expect(plan.marketing.specs, path).toEqual(coreSpecs);
    }
    expect(selectSpecsForPaths(["apps/marketing/playwright.config.ts"]).marketing.mode).toBe(
      "full"
    );
  });

  it("maps marketing ai-health.ts to ai-health and status domains (#13225, #13232)", () => {
    const plan = selectSpecsForPaths(["apps/marketing/src/data/ai-health.ts"]);
    expect(plan.marketing.mode).toBe("subset");
    expect(plan.marketing.domains).toEqual(["ai-health", "status"]);
    expect(plan.marketing.specs).toContain("e2e/ai-health.spec.ts");
    expect(plan.marketing.specs).toContain("e2e/status.spec.ts");
    expect(plan.marketing.specs).toContain("e2e/a11y.test.ts");
    expect(plan.marketing.specs).not.toContain("e2e/seo.spec.ts");
    expect(plan.marketing.specs).not.toContain("e2e/observability-narrow.spec.ts");
  });

  it("maps marketing ai-health-trends.ts to ai-health and observability domains (#13225, #13232)", () => {
    const plan = selectSpecsForPaths(["apps/marketing/src/data/ai-health-trends.ts"]);
    expect(plan.marketing.mode).toBe("subset");
    expect(plan.marketing.domains).toEqual(["ai-health", "observability"]);
    expect(plan.marketing.specs).toContain("e2e/ai-health.spec.ts");
    expect(plan.marketing.specs).toContain("e2e/observability-narrow.spec.ts");
    expect(plan.marketing.specs).toContain("e2e/a11y.test.ts");
    expect(plan.marketing.specs).not.toContain("e2e/status.spec.ts");
    expect(plan.marketing.specs).not.toContain("e2e/seo.spec.ts");
  });

  it("maps marketing sitemap.xml and robots.txt to seo domain (#13225, #13232)", () => {
    for (const path of ["apps/marketing/public/sitemap.xml", "apps/marketing/public/robots.txt"]) {
      const plan = selectSpecsForPaths([path]);
      expect(plan.marketing.mode, path).toBe("subset");
      expect(plan.marketing.domains, path).toEqual(["seo"]);
      expect(plan.marketing.specs, path).toContain("e2e/seo.spec.ts");
      expect(plan.marketing.specs, path).toContain("e2e/a11y.test.ts");
      expect(plan.marketing.specs, path).not.toContain("e2e/ai-health.spec.ts");
      expect(plan.marketing.specs, path).not.toContain("e2e/status.spec.ts");
    }
  });

  it("fails open to full marketing suite for shared layout or rialto edits", () => {
    for (const p of [
      "apps/marketing/src/App.tsx",
      "apps/marketing/src/components/Navbar.tsx",
      "packages/rialto/src/components/Button/Button.tsx",
    ]) {
      expect(selectSpecsForPaths([p]).marketing.mode, p).toBe("full");
    }
  });

  it("selects narrow gen subset for focused page edits and fails open on shared files", () => {
    const narrow = selectSpecsForPaths(["apps/gen/src/pages/SharedSpecPage.tsx"]);
    expect(narrow.gen.mode).toBe("subset");
    expect(narrow.gen.specs).toContain("e2e/shared-spec.spec.ts");
    expect(narrow.gen.specs).toContain("e2e/a11y.test.ts");
    expect(narrow.gen.specs).not.toContain("e2e/playground.spec.ts");

    expect(selectSpecsForPaths(["apps/gen/src/App.tsx"]).gen.mode).toBe("full");
    expect(selectSpecsForPaths(["packages/api-client/src/index.ts"]).gen.mode).toBe("full");
  });

  it("maps non-E2E gen fixture tests, lint configs, and static meta files to core smoke only (#13331, #13336)", () => {
    const coreSpecs = GEN_CORE_SMOKE.map((s) => `e2e/${s}`).sort();
    for (const path of [
      "apps/gen/e2e/fixtures/auth-helpers.test.ts",
      "apps/gen/eslint.config.js",
      "apps/gen/eslint-suppressions.json",
      "apps/gen/.env.example",
      "apps/gen/public/robots.txt",
    ]) {
      const plan = selectSpecsForPaths([path]);
      expect(plan.gen.mode, path).toBe("subset");
      expect(plan.gen.domains, path).toEqual(["core"]);
      expect(plan.gen.specs, path).toEqual(coreSpecs);
    }
    expect(selectSpecsForPaths(["apps/gen/playwright.config.ts"]).gen.mode).toBe("full");
  });
});

describe("monotonicity and safety invariants", () => {
  it("is monotonic: adding an extra changed path never shrinks the selection (--no-renames safe)", () => {
    const samples = [
      "apps/hospitality/src/components/booking-widget/TimeSlotPicker.tsx",
      "apps/hospitality/src/components/menus/MenuEditor.tsx",
      "apps/hospitality/src/components/availability/AvailabilityCalendar.tsx",
      "apps/hospitality/src/App.tsx",
      "services/reservations/src/routes/availability.ts",
      "docs/readme.md",
    ];
    for (const a of samples) {
      const single = selectSpecsForPaths([a]).hospitality;
      for (const b of samples) {
        const pair = selectSpecsForPaths([a, b]).hospitality;
        if (single.mode === "full") {
          expect(pair.mode).toBe("full");
        } else if (pair.mode === "subset") {
          for (const spec of single.specs) {
            expect(pair.specs).toContain(spec);
          }
        }
      }
    }
  });

  it("emits only safe validated relative e2e/<file> tokens in GITHUB_OUTPUT", () => {
    const plan = selectSpecsForPaths([
      "apps/hospitality/src/components/booking-widget/TimeSlotPicker.tsx",
    ]);
    const out = formatGithubOutputs(plan);
    expect(out).toContain("hospitality_mode=subset");
    expect(out).toContain("hospitality_shards=[1]");
    expect(out).toContain("hospitality_shard_weights=");
    for (const spec of plan.hospitality.specs) {
      expect(spec).toMatch(/^e2e\/[a-zA-Z0-9._-]+$/);
    }
  });

  it("uses only blobless-safe git diff --name-only --no-renames origin/main...HEAD", () => {
    const src = readFileSync(resolve(ROOT, "scripts/e2e-select-specs.mjs"), "utf8");
    const calls = [...src.matchAll(/execFileSync\s*\(\s*["']git["']\s*,\s*\[([^\]]+)\]/g)];
    expect(calls).toHaveLength(1);
    const args = [...calls[0][1].matchAll(/["']([^"']+)["']/g)].map((m) => m[1]);
    expect(args).toEqual(["diff", "--name-only", "--no-renames", "origin/main...HEAD"]);
  });

  it("CLI supports `all` subcommand cleanly", () => {
    const stdout = execFileSync(
      process.execPath,
      [resolve(ROOT, "scripts/e2e-select-specs.mjs"), "all"],
      {
        encoding: "utf8",
      }
    );
    expect(stdout).toContain("hospitality_mode=full");
    expect(stdout).toContain("hospitality_shards=[1,2,3,4,5,6,7,8]");
    expect(stdout).toContain(`hospitality_shard_weights=${FULL_HOSPITALITY_SHARD_WEIGHTS}`);
    expect(stdout).toContain("marketing_mode=full");
    expect(stdout).toContain("gen_mode=full");
  });

  it("e2e.yml wires Marketing CI workers and Gen preview mode", () => {
    const workflow = readFileSync(resolve(ROOT, ".github/workflows/e2e.yml"), "utf8");
    expect(workflow).toContain('MARKETING_E2E_WORKERS: "2"');
    expect(workflow).toContain('GEN_E2E_PREVIEW: "1"');
  });
});
