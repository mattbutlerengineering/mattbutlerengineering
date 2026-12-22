/**
 * The declared sensitivity is not blind to the regression it exists to catch.
 *
 * `defect.md` § A, as a standing assertion: brighten every pixel of an image by
 * a constant per-channel delta, run it through the *same* comparator each suite
 * uses under its *live* config, and require the comparator to see it. The drift
 * guard (`visual-tolerance-guard.test.mjs`) is textual and stays green through a
 * hand edit that makes a suite blind; this executes the comparator.
 *
 * The image is generated: baselines live on `visual-baselines/**` refs, not in
 * the tree. It is deliberately small, so a `maxDiffPixels` allowance covers a
 * larger share of it than of any real screenshot.
 *
 * See docs/fixes/visual-tolerance-threshold/architecture.md § Components 8.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { readToleranceDirectives } from "../visual-tolerance.mjs";
import { resolvePlaywrightCoreDir, shiftPngChannels } from "../visual-noise-floor.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const require_ = createRequire(import.meta.url);

const CONFIGS = [
  "apps/rialto-web/playwright.visual.config.ts",
  "apps/marketing/playwright.visual.config.ts",
  "apps/hospitality/playwright.visual.config.ts",
];

/** The largest per-channel delta a prior real run produced (`defect.md` § D). */
const DEFECT_AMPLITUDE = 36;

const SIDE = 64;
const MID_GREY = 128;

const { utils } = require_(join(resolvePlaywrightCoreDir(), "lib/coreBundle.js"));
const { PNG } = require_(join(resolvePlaywrightCoreDir(), "lib/utilsBundle.js"));
const compare = utils.getComparator("image/png");

function greyPng() {
  const image = new PNG({ width: SIDE, height: SIDE });
  image.data.fill(MID_GREY);
  for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255;
  return PNG.sync.write(image);
}

/** A directive the config does not declare is omitted, so Playwright's default applies. */
function liveOptionsOf(configPath) {
  const directives = readToleranceDirectives(readFileSync(resolve(ROOT, configPath), "utf8"));
  return {
    ...(directives.threshold === null ? {} : { threshold: directives.threshold }),
    ...(directives.maxDiffPixels === null ? {} : { maxDiffPixels: directives.maxDiffPixels }),
  };
}

describe("the declared visual sensitivity can see defect.md § A's reproduction", () => {
  it.each(CONFIGS)("%s", (configPath) => {
    const expected = greyPng();
    const actual = shiftPngChannels(expected, DEFECT_AMPLITUDE);

    // `null` is the comparator's verdict for "these images match".
    expect(compare(actual, expected, liveOptionsOf(configPath))).not.toBeNull();
  });
});
