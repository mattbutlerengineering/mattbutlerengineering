#!/usr/bin/env node

/**
 * visual-noise-floor.mjs — how many pixels differ between these two PNGs at
 * this sensitivity, for every snapshot x pairing x threshold.
 *
 * The only place outside Playwright that invokes the comparator. It calls
 * `utils.getComparator("image/png")` from the **installed** `playwright-core`
 * with `{ threshold: t, maxDiffPixels: 0 }` and reads the count out of the
 * returned `errorMessage` (`null` means zero). Verified against
 * `playwright-core/lib/coreBundle.js:7521-7568`: `count` is not a returned
 * field, and a zero budget makes the message carry the count for every
 * non-zero result.
 *
 * Using the suite's own installed comparator — rather than adding `pixelmatch`
 * as a dependency — is what makes this a measurement of *this suite* and not
 * of a lookalike. It also keeps `pnpm-lock.yaml` (a turbo `globalDependencies`
 * entry) untouched.
 *
 * Emits the four-pairing `Measurement` row set of
 * docs/fixes/visual-tolerance-threshold/architecture.md § Data model, plus the
 * merged provenance tuple. Every failure is HARD and names the offending
 * snapshot: a skipped snapshot would lower every max and every percentile,
 * biasing the answer toward *less* sensitivity — the direction of the original
 * defect. Nothing here degrades to a default.
 *
 * Usage:
 *   node scripts/visual-noise-floor.mjs \
 *     --replica-a <dir> --replica-b <dir> --perturbed <dir> --committed <dir> \
 *     [--thresholds 0,0.005,…] [--defect-amplitude 36] [--out measurement.json]
 *   node scripts/visual-noise-floor.mjs paths --app <app> --leg <leg>
 *     prints `config=`/`spec=`/`screenshots=`/`package_json=` lines for
 *     `$GITHUB_OUTPUT` — the workflow's one source of per-app paths.
 */

import {
  appendFileSync,
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require_ = createRequire(import.meta.url);

/** The sweep. `t = 0` is load-bearing: the decision rule's clause 0 is
 * evaluated there, so a caller that omits it produces a set the rule rejects
 * rather than one it silently skips a clause on. */
export const DEFAULT_THRESHOLDS = [0, 0.005, 0.01, 0.02, 0.05, 0.1, 0.15, 0.2];

/** The four pairings, in § Data model order. */
export const PAIRINGS = ["run", "drift", "signal", "reproduction"];

/**
 * The per-channel shift behind the `reproduction` pairing.
 *
 * 36/255 is not invented here: it is the prior run's measured largest
 * per-channel delta of the `opacity: 0.55` regression that shipped undetected
 * (`defect.md` § D). It is the strongest amplitude this suite is known to have
 * missed, and therefore the weakest thing the fix has to catch.
 */
export const DEFAULT_DEFECT_AMPLITUDE = 36;

/**
 * Which two legs each pairing differences, `[actual, expected]`.
 *
 * `reproduction` differences a DERIVED leg — replica-a shifted by
 * `defectAmplitude` — against replica-a itself. Both of its sides come from one
 * PNG, so it needs no runner, no capture leg and no fourth input directory.
 */
const PAIRING_LEGS = {
  run: ["replicaA", "replicaB"],
  drift: ["replicaA", "committed"],
  signal: ["perturbed", "replicaA"],
  reproduction: ["reproduction", "replicaA"],
};

/** Legs that carry a `provenance.json`. `committed` is the checkout's own
 * `e2e/screenshots/`, which was produced by an older run and has none. */
const PROVENANCE_LEGS = ["replicaA", "replicaB", "perturbed"];

export const PROVENANCE_FILENAME = "provenance.json";

/** The fields a provenance tuple must carry, and must agree on across legs. */
export const PROVENANCE_FIELDS = ["imageOs", "imageVersion", "playwrightVersion", "chromiumBuild"];

/**
 * The apps the workflow's `app` dispatch input can measure, default first.
 * rialto-web's replicas run its production `playwright.config.ts` (its visual
 * job's config); marketing and hospitality keep their visual suite in a
 * dedicated `playwright.visual.config.ts`. Every app's perturbed leg is its own
 * `playwright.noise-floor.config.ts`.
 */
export const APPS = ["rialto-web", "marketing", "hospitality"];

/** The three capture legs, in the workflow's matrix order. */
export const LEGS = ["replica-a", "replica-b", "perturbed"];

/**
 * Repo-relative paths for one app's measurement.
 *
 * @param {string} app one of APPS
 */
export function appPaths(app) {
  if (!APPS.includes(app)) {
    throw new Error(`unknown app ${JSON.stringify(app)} — expected one of ${APPS.join(", ")}`);
  }
  const dir = `apps/${app}`;
  return {
    spec:
      app === "hospitality"
        ? `${dir}/e2e/visual.spec.ts ${dir}/e2e/chat-visual.spec.ts`
        : `${dir}/e2e/visual.spec.ts`,
    screenshots: `${dir}/e2e/screenshots`,
    config: `${dir}/playwright.visual.config.ts`,
    perturbedConfig: `${dir}/playwright.noise-floor.config.ts`,
    packageJson: `${dir}/package.json`,
  };
}

/** The Playwright config one capture leg runs: replicas the production one, `perturbed` its own. */
export function legConfig(app, leg) {
  if (!LEGS.includes(leg)) {
    throw new Error(`unknown leg ${JSON.stringify(leg)} — expected one of ${LEGS.join(", ")}`);
  }
  const paths = appPaths(app);
  return leg === "perturbed" ? paths.perturbedConfig : paths.config;
}

/**
 * The `committed` leg for the `drift` pairing.
 *
 * An app measured before its first baselines land has no committed PNGs. Ship
 * commits replica-a's bytes as those baselines, so replica-a IS the committed
 * set the suite will diff against — drift is measured against it (zero by
 * construction) and the substitution is reported as `baselines: "none"`,
 * never silently. A directory that holds any PNG is used as-is.
 *
 * @returns {{ dir: string, baselines: "committed" | "none" }}
 */
export function resolveCommitted(committedDir, replicaADir) {
  const pngs = existsSync(committedDir)
    ? readdirSync(committedDir).filter((e) => e.toLowerCase().endsWith(".png"))
    : [];
  return pngs.length > 0
    ? { dir: committedDir, baselines: "committed" }
    : { dir: replicaADir, baselines: "none" };
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** `coreBundle.js:7564` — the count exists only in this free-text message. */
const PIXEL_COUNT_PATTERN = /(\d+) pixels \(ratio [\d.]+ of all image pixels\) are different\./;

/** `coreBundle.js:7536` — a size mismatch carries a pixel count too, so it
 * must never be read as one. Dimensions are validated up front, so reaching
 * this is a bug, not an input problem — hence a throw. */
const SIZE_MISMATCH_PATTERN = /Expected an image \d+px by \d+px, received \d+px by \d+px\./;

/**
 * The installed `playwright-core` package directory.
 *
 * Resolved through `@playwright/test` (a real root devDependency) rather than
 * named directly: `playwright-core` is a transitive dependency, so pnpm's
 * strict layout does not expose it to `scripts/`, and its `exports` map
 * forbids reaching `lib/` by subpath. Resolving `package.json` — the one
 * subpath every package exports — and joining from its directory is the form
 * that survives both, with no pnpm-internal version path hardcoded anywhere.
 *
 * @returns {string} absolute path to the playwright-core package root
 */
export function resolvePlaywrightCoreDir() {
  // @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
  const testEntry = require_.resolve("@playwright/test");
  const pkg = require_.resolve("playwright-core/package.json", {
    paths: [dirname(testEntry)],
  });
  return dirname(pkg);
}

let comparatorCache = null;

function comparator() {
  if (comparatorCache === null) {
    const { utils } = require_(join(resolvePlaywrightCoreDir(), "lib/coreBundle.js"));
    comparatorCache = utils.getComparator("image/png");
  }
  return comparatorCache;
}

let pngCache = null;

/** The PNG codec the installed playwright-core already bundles — same reason
 * as the comparator: adding `pngjs` would touch `pnpm-lock.yaml`, a turbo
 * `globalDependencies` entry, and would decode with a lookalike. */
function png() {
  if (pngCache === null) {
    pngCache = require_(join(resolvePlaywrightCoreDir(), "lib/utilsBundle.js")).PNG;
  }
  return pngCache;
}

/**
 * `defect.md` § A's reproduction, verbatim: add a constant delta to R, G and B
 * of **every** pixel, clamped at 255, alpha untouched.
 *
 * The direction is load-bearing — brightening, `min(255, v + D)` — because it
 * is the direction § A measured, and a darkening shift would clamp on a
 * different set of pixels and count differently. Returns a new buffer; the
 * input is never mutated.
 *
 * @param {Buffer} buffer a PNG
 * @param {number} amplitude per-channel delta
 * @returns {Buffer} the shifted PNG
 */
export function shiftPngChannels(buffer, amplitude) {
  const PNG = png();
  const source = PNG.sync.read(buffer);
  const out = new PNG({ width: source.width, height: source.height });
  source.data.copy(out.data);
  for (let i = 0; i < out.data.length; i += 4) {
    out.data[i] = Math.min(255, out.data[i] + amplitude);
    out.data[i + 1] = Math.min(255, out.data[i + 1] + amplitude);
    out.data[i + 2] = Math.min(255, out.data[i + 2] + amplitude);
  }
  return PNG.sync.write(out, { filterType: 0, deflateLevel: 1 });
}

/**
 * `[width, height]` straight off the IHDR chunk — 8 bytes of arithmetic, no
 * decoder and therefore no dependency.
 *
 * @param {Buffer} buffer
 * @param {string} label snapshot name, for the thrown message
 */
export function readPngDimensions(buffer, label) {
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error(`${label}: not a PNG (bad signature or truncated header)`);
  }
  if (buffer.subarray(12, 16).toString("latin1") !== "IHDR") {
    throw new Error(`${label}: not a PNG (first chunk is not IHDR)`);
  }
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

/**
 * The comparator's verdict as a count. `null` means zero differing pixels.
 *
 * Throws — never returns a guess — on a message it cannot read, because the
 * only alternative is a silently-low count, which is the biased direction.
 */
export function extractDiffCount(result, label) {
  if (result === null || result === undefined) return 0;
  const message = String(result.errorMessage ?? "");
  if (SIZE_MISMATCH_PATTERN.test(message)) {
    throw new Error(`${label}: comparator reported a size mismatch: ${message.trim()}`);
  }
  const match = PIXEL_COUNT_PATTERN.exec(message);
  if (!match) {
    throw new Error(`${label}: comparator message carries no pixel count: ${message.trim()}`);
  }
  return Number(match[1]);
}

function readLeg(dir, leg) {
  let entries;
  try {
    if (!statSync(dir).isDirectory()) throw new Error("not a directory");
    entries = readdirSync(dir);
  } catch (error) {
    throw new Error(`${leg}: cannot read directory ${dir} — ${error.message}`, { cause: error });
  }

  const snapshots = new Map();
  for (const entry of entries.filter((e) => e.toLowerCase().endsWith(".png")).sort()) {
    const buffer = readFileSync(join(dir, entry));
    const { width, height } = readPngDimensions(buffer, `${leg}/${entry}`);
    snapshots.set(entry, { buffer, width, height });
  }
  return snapshots;
}

function readProvenance(dir, leg) {
  let raw;
  try {
    raw = readFileSync(join(dir, PROVENANCE_FILENAME), "utf8");
  } catch {
    throw new Error(
      `${leg}: no ${PROVENANCE_FILENAME} — a leg with no provenance cannot be differenced`
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`${leg}: ${PROVENANCE_FILENAME} is not valid JSON — ${error.message}`, {
      cause: error,
    });
  }
  return Object.fromEntries(PROVENANCE_FIELDS.map((f) => [f, parsed?.[f] ?? null]));
}

function mergeProvenance(byLeg) {
  const [first, ...rest] = PROVENANCE_LEGS;
  const merged = byLeg[first];
  for (const leg of rest) {
    for (const field of PROVENANCE_FIELDS) {
      if (byLeg[leg][field] !== merged[field]) {
        throw new Error(
          `provenance disagrees between ${first} and ${leg}: ` +
            `${field}=${JSON.stringify(merged[field])} vs ${JSON.stringify(byLeg[leg][field])}. ` +
            `Legs may never be combined across runs.`
        );
      }
    }
  }
  return merged;
}

/**
 * The full measurement set.
 *
 * @param {object} input
 * @param {string} input.replicaA  directory of PNGs (the reference leg)
 * @param {string} input.replicaB  directory of PNGs (a second runner)
 * @param {string} input.perturbed directory of PNGs (the known-regression leg)
 * @param {string} input.committed the checkout's `e2e/screenshots/`
 * @param {number[]} [input.thresholds] sweep points; defaults to DEFAULT_THRESHOLDS
 * @param {number} [input.defectAmplitude] per-channel shift behind `reproduction`
 * @returns {{measurements: Array<object>, provenance: object}}
 */
export function measure({
  replicaA,
  replicaB,
  perturbed,
  committed,
  thresholds = DEFAULT_THRESHOLDS,
  defectAmplitude = DEFAULT_DEFECT_AMPLITUDE,
}) {
  const dirs = { replicaA, replicaB, perturbed, committed };
  const legs = Object.fromEntries(
    Object.entries(dirs).map(([leg, dir]) => [leg, readLeg(dir, leg)])
  );

  const names = [...legs.replicaA.keys()];
  if (names.length === 0) {
    throw new Error("replicaA contains no snapshots — refusing to emit an empty measurement set");
  }

  // Name-set agreement, both directions, naming the snapshot AND the leg.
  for (const [leg, snapshots] of Object.entries(legs)) {
    for (const name of names) {
      if (!snapshots.has(name)) throw new Error(`${name}: present in replicaA, absent from ${leg}`);
    }
    for (const name of snapshots.keys()) {
      if (!legs.replicaA.has(name)) {
        throw new Error(`${name}: present in ${leg}, absent from replicaA`);
      }
    }
  }

  // Dimension agreement across every leg, before any comparison runs — the
  // comparator would otherwise pad and report a size-mismatch string, which is
  // a different measurement wearing the same units.
  for (const name of names) {
    const { width, height } = legs.replicaA.get(name);
    for (const [leg, snapshots] of Object.entries(legs)) {
      const other = snapshots.get(name);
      if (other.width !== width || other.height !== height) {
        throw new Error(
          `${name}: dimension mismatch — replicaA is ${width}x${height}, ` +
            `${leg} is ${other.width}x${other.height}`
        );
      }
    }
  }

  const provenance = {
    ...mergeProvenance(
      Object.fromEntries(PROVENANCE_LEGS.map((leg) => [leg, readProvenance(dirs[leg], leg)]))
    ),
    // A set whose reproduction rows were taken at a different amplitude is a
    // DIFFERENT measurement, not a comparable one — so the amplitude travels
    // with the tuple that already defines the unit of validity.
    defectAmplitude,
  };

  // The derived fifth leg. Built after validation because it is not an input:
  // it is replica-a's own bytes, shifted. Nothing on disk corresponds to it.
  legs.reproduction = new Map(
    names.map((name) => [
      name,
      { buffer: shiftPngChannels(legs.replicaA.get(name).buffer, defectAmplitude) },
    ])
  );

  const compare = comparator();
  const measurements = [];

  for (const name of names) {
    const { width, height } = legs.replicaA.get(name);
    const area = width * height;

    for (const pairing of PAIRINGS) {
      const [actualLeg, expectedLeg] = PAIRING_LEGS[pairing];
      const actual = legs[actualLeg].get(name).buffer;
      const expected = legs[expectedLeg].get(name).buffer;

      for (const threshold of thresholds) {
        const result = compare(actual, expected, { threshold, maxDiffPixels: 0 });
        const count = extractDiffCount(result, `${name} (${pairing}, threshold ${threshold})`);
        measurements.push({
          snapshot: name,
          width,
          height,
          area,
          pairing,
          threshold,
          count,
          ratio: count / area,
        });
      }
    }
  }

  return { measurements, provenance };
}

function aggregate(values, percentile) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.ceil((percentile / 100) * sorted.length) - 1;
  return sorted[Math.min(Math.max(index, 0), sorted.length - 1)];
}

/**
 * A markdown summary of the row set — presentation only, no policy.
 *
 * @param {Array<object>} measurements
 * @returns {string}
 */
export function renderMeasurementTable(measurements) {
  const thresholds = [...new Set(measurements.map((m) => m.threshold))].sort((a, b) => a - b);
  const countsAt = (pairing, threshold) =>
    measurements
      .filter((m) => m.pairing === pairing && m.threshold === threshold)
      .map((m) => m.count);

  const lines = [
    "| threshold | run max | drift P90 | drift max | signal min | signal max | reproduction min |",
    "| --------- | ------- | --------- | --------- | ---------- | ---------- | ---------------- |",
  ];
  for (const threshold of thresholds) {
    const run = countsAt("run", threshold);
    const drift = countsAt("drift", threshold);
    const signal = countsAt("signal", threshold);
    const reproduction = countsAt("reproduction", threshold);
    lines.push(
      `| ${threshold} | ${Math.max(0, ...run)} | ${aggregate(drift, 90)} | ` +
        `${Math.max(0, ...drift)} | ${signal.length ? Math.min(...signal) : 0} | ` +
        `${Math.max(0, ...signal)} | ` +
        `${reproduction.length ? Math.min(...reproduction) : 0} |`
    );
  }
  return `${lines.join("\n")}\n`;
}

function readFlag(args, name) {
  const idx = args.indexOf(name);
  return idx !== -1 ? args[idx + 1] : null;
}

function pathsCommand(args) {
  const app = readFlag(args, "--app");
  const leg = readFlag(args, "--leg");
  const paths = appPaths(app);
  process.stdout.write(
    `config=${legConfig(app, leg)}\nspec=${paths.spec}\n` +
      `screenshots=${paths.screenshots}\npackage_json=${paths.packageJson}\n`
  );
}

function main() {
  const args = process.argv.slice(2);
  if (args[0] === "paths") {
    pathsCommand(args);
    return;
  }
  const required = {
    replicaA: readFlag(args, "--replica-a"),
    replicaB: readFlag(args, "--replica-b"),
    perturbed: readFlag(args, "--perturbed"),
    committed: readFlag(args, "--committed"),
  };
  const missing = Object.entries(required)
    .filter(([, v]) => !v)
    .map(([k]) => k);
  if (missing.length > 0) {
    console.error(
      `visual-noise-floor.mjs: missing ${missing.join(", ")}\n` +
        "Usage: --replica-a <dir> --replica-b <dir> --perturbed <dir> --committed <dir> " +
        "[--thresholds 0,0.01,…] [--defect-amplitude 36] [--out measurement.json]"
    );
    process.exit(1);
  }

  const sweep = readFlag(args, "--thresholds");
  const amplitude = readFlag(args, "--defect-amplitude");
  const committed = resolveCommitted(required.committed, required.replicaA);
  if (committed.baselines === "none") {
    console.error(
      `visual-noise-floor.mjs: no committed baselines in ${required.committed} — ` +
        "drift is measured against replica-a, the bytes Ship commits as baselines"
    );
  }
  const { measurements, provenance } = measure({
    ...required,
    committed: committed.dir,
    ...(sweep ? { thresholds: sweep.split(",").map(Number) } : {}),
    ...(amplitude ? { defectAmplitude: Number(amplitude) } : {}),
  });

  const payload = JSON.stringify(
    { provenance, committedBaselines: committed.baselines, measurements },
    null,
    2
  );
  const out = readFlag(args, "--out");
  if (out) writeFileSync(out, `${payload}\n`);
  else process.stdout.write(`${payload}\n`);

  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `## Visual noise floor\n\n` +
        `\`${provenance.imageOs} ${provenance.imageVersion}\` · ` +
        `playwright \`${provenance.playwrightVersion}\` · \`${provenance.chromiumBuild}\`\n\n` +
        (committed.baselines === "none"
          ? "No committed baselines: `drift` is replica-a against itself (Ship commits replica-a).\n\n"
          : "") +
        `${renderMeasurementTable(measurements)}\n`
    );
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
