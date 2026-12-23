import { describe, expect, it } from "vitest";
import { applyAllowlist } from "../check-dockerfile-hygiene.mjs";
import {
  checkTrackedBaselines,
  checkVisualConfig,
  checkVisualSpec,
  findVisualRegressionGaps,
} from "../check-visual-regression.mjs";

const GOOD_CONFIG = `
import { defineConfig } from "@playwright/test";

export default defineConfig({
  expect: {
    toHaveScreenshot: {
      // noise-floor: run 123456 · ubuntu24 20261026.1.1 · playwright 1.65.2
      // noise-floor-values: threshold=0 maxDiffPixels=200
      threshold: 0,
      maxDiffPixels: 200,
      animations: "disabled",
      caret: "hide",
    },
  },
  use: {
    baseURL: "http://localhost:4174/",
    timezoneId: "UTC",
  },
  webServer: {
    command: "pnpm exec vite build && pnpm exec vite preview --port 4174 --strictPort",
    url: "http://localhost:4174/",
  },
});
`;

const GOOD_SPEC = `
import { test, expect } from "@playwright/test";
import { routeFrozenFonts } from "./support/frozen-fonts";

test("page", async ({ page }) => {
  const unmockedApi: string[] = [];
  await routeFrozenFonts(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);
  expect(unmockedApi, "no unmocked calls").toEqual([]);
  await expect(page).toHaveScreenshot("home.png", { fullPage: true });
});
`;

const rulesOf = (findings) => findings.map((f) => f.rule);

describe("checkVisualConfig", () => {
  it("passes a compliant visual config", () => {
    expect(checkVisualConfig("apps/example/playwright.visual.config.ts", GOOD_CONFIG)).toEqual([]);
  });

  it("flags missing threshold", () => {
    const src = GOOD_CONFIG.replace("      threshold: 0,\n", "");
    expect(rulesOf(checkVisualConfig("a.ts", src))).toContain("config-explicit-threshold");
  });

  it("flags maxDiffPixelRatio usage", () => {
    const src = GOOD_CONFIG.replace("maxDiffPixels: 200,", "maxDiffPixelRatio: 0.01,");
    expect(rulesOf(checkVisualConfig("a.ts", src))).toContain("config-absolute-budget");
  });

  it("flags mismatched provenance values", () => {
    const src = GOOD_CONFIG.replace("maxDiffPixels=200", "maxDiffPixels=999");
    expect(rulesOf(checkVisualConfig("a.ts", src))).toContain("config-provenance");
  });

  it("flags missing provenance lines", () => {
    const src = GOOD_CONFIG.replace(/.*noise-floor.*\n/g, "");
    expect(rulesOf(checkVisualConfig("a.ts", src))).toContain("config-provenance");
  });

  it("flags missing animations disabled and caret hide", () => {
    const src = GOOD_CONFIG.replace('      animations: "disabled",\n', "").replace(
      '      caret: "hide",\n',
      ""
    );
    const rules = rulesOf(checkVisualConfig("a.ts", src));
    expect(rules).toContain("config-animations-disabled");
    expect(rules).toContain("config-caret-hide");
  });

  it("flags missing UTC timezone", () => {
    const src = GOOD_CONFIG.replace('    timezoneId: "UTC",\n', "");
    expect(rulesOf(checkVisualConfig("a.ts", src))).toContain("config-utc-timezone");
  });

  it.each([
    "pnpm exec vite dev --port 5173",
    "pnpm exec storybook dev -p 6006 --no-open",
    "pnpm --filter @mbe/rialto-web dev -- --port 5173",
    "pnpm dev -- --port 3000",
  ])("flags dev server webServer command: %s", (cmd) => {
    const src = GOOD_CONFIG.replace(
      "pnpm exec vite build && pnpm exec vite preview --port 4174 --strictPort",
      cmd
    );
    expect(rulesOf(checkVisualConfig("a.ts", src))).toContain("config-no-dev-server");
  });
});

describe("checkVisualSpec", () => {
  it("passes a compliant app visual spec", () => {
    expect(checkVisualSpec("apps/hospitality/e2e/visual.spec.ts", GOOD_SPEC)).toEqual([]);
  });

  it("flags call-site tolerance overrides", () => {
    const src = GOOD_SPEC.replace("{ fullPage: true }", "{ fullPage: true, maxDiffPixels: 50 }");
    expect(rulesOf(checkVisualSpec("apps/rialto-web/e2e/visual.spec.ts", src))).toContain(
      "spec-no-callsite-tolerance"
    );
  });

  it("flags missing document.fonts.ready", () => {
    const src = GOOD_SPEC.replace("  await page.evaluate(() => document.fonts.ready);\n", "");
    expect(rulesOf(checkVisualSpec("apps/rialto-web/e2e/visual.spec.ts", src))).toContain(
      "spec-fonts-ready"
    );
  });

  it("accepts prepareVisualScroll(page) as satisfying font readiness", () => {
    const src = GOOD_SPEC.replace(
      "  await page.evaluate(() => document.fonts.ready);",
      "  await prepareVisualScroll(page);"
    );
    expect(rulesOf(checkVisualSpec("apps/hospitality/e2e/chat-visual.spec.ts", src))).not.toContain(
      "spec-fonts-ready"
    );
  });

  it("flags missing reducedMotion reduce", () => {
    const src = GOOD_SPEC.replace('  await page.emulateMedia({ reducedMotion: "reduce" });\n', "");
    expect(rulesOf(checkVisualSpec("apps/rialto-web/e2e/visual.spec.ts", src))).toContain(
      "spec-reduced-motion"
    );
  });

  it("flags app specs missing frozen Google Fonts routing", () => {
    const src = GOOD_SPEC.replace(
      'import { routeFrozenFonts } from "./support/frozen-fonts";\n',
      ""
    ).replace("  await routeFrozenFonts(page);\n", "");
    expect(rulesOf(checkVisualSpec("apps/rialto-web/e2e/visual.spec.ts", src))).toContain(
      "spec-frozen-fonts"
    );
    // Package Storybook specs vendor fonts inside .storybook/fonts/ rather than routing Google Fonts.
    expect(
      rulesOf(checkVisualSpec("packages/rialto/src/test/visual/visual.spec.ts", src))
    ).not.toContain("spec-frozen-fonts");
  });

  it("flags hospitality and marketing specs missing fail-closed unmockedApi assertion", () => {
    const src = GOOD_SPEC.replace('  expect(unmockedApi, "no unmocked calls").toEqual([]);\n', "");
    expect(rulesOf(checkVisualSpec("apps/hospitality/e2e/visual.spec.ts", src))).toContain(
      "spec-fail-closed-api"
    );
    expect(rulesOf(checkVisualSpec("apps/marketing/e2e/visual.spec.ts", src))).toContain(
      "spec-fail-closed-api"
    );
  });
});

describe("checkTrackedBaselines", () => {
  it("flags baseline PNGs under screenshots/ and __screenshots__/ only", () => {
    const found = checkTrackedBaselines([
      "apps/hospitality/e2e/screenshots/home@1280x720.png",
      "packages/rialto/src/test/visual/__screenshots__/button.png",
      "docs/fixes/7463/screenshots/landing-d1280-light.png",
      "apps/marketing/public/og-image.png",
    ]);
    expect(found.map((f) => f.file)).toEqual([
      "apps/hospitality/e2e/screenshots/home@1280x720.png",
      "packages/rialto/src/test/visual/__screenshots__/button.png",
    ]);
  });
});

describe("ratchet allowlist semantics", () => {
  it("reports unlisted violations and stale entries separately", () => {
    const findings = [
      { rule: "config-provenance", file: "a.ts", identifier: "provenance", message: "missing" },
    ];
    const allowlist = {
      "config-provenance": { "b.ts": ["provenance"] },
    };
    const { newViolations, staleEntries } = applyAllowlist(findings, allowlist);
    expect(newViolations).toHaveLength(1);
    expect(staleEntries).toHaveLength(1);
    expect(staleEntries[0].file).toBe("b.ts");
  });
});

describe("live repository", () => {
  it("satisfies ADR-076 with no unlisted violations and no stale allowlist entries", () => {
    expect(findVisualRegressionGaps()).toEqual({ newViolations: [], staleEntries: [] });
  });
});
