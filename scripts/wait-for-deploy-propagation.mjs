#!/usr/bin/env node
/**
 * scripts/wait-for-deploy-propagation.mjs
 *
 * Bounded readiness wait for post-deploy-check.yml's two single-shot probes,
 * replacing a blind `sleep 30` before each. They were the `smoke-test` and
 * `api-surface-invariants` jobs and are now steps of the one `smoke-test` job
 * (mbe-dev-speed #10180: two sub-minute jobs each paid GitHub's 1-minute
 * billing floor), each keeping its own wait.
 *
 * Why: the job is triggered by `workflow_run: types: [completed]`, so the
 * deploy that fires them has already finished; the 30s existed only as a
 * cushion for an edge still mid-rollout. Measured on 11 consecutive runs, the
 * sleep is 30s of a 42s and a 39s job -- 71% and 77% of the two jobs -- and
 * the probing that follows it takes ~1s. This script keeps exactly the same
 * cushion when it is needed and stops paying for it when it is not.
 *
 * It is a WAIT, never a GATE: it exits 0 whatever it sees, so the probe steps
 * that follow stay the only thing that can fail these jobs. A url that is
 * unready for the whole budget costs the same 30s it costs today and then
 * runs the same probe.
 *
 * Usage:
 *   node scripts/wait-for-deploy-propagation.mjs \
 *     --url https://example.com/ [--expect <substring>] [--url ...] \
 *     [--max-wait-secs 30] [--interval-secs 3]
 *
 * `--expect` attaches to the `--url` before it. Pass each url the SAME
 * pattern the probe step will apply to it: without the pattern a 200 with the
 * wrong body classifies `healthy` here and `pattern-mismatch` there, which
 * would end the wait before the endpoint the probe accepts is actually up.
 * `scripts/__tests__/post-deploy-check-workflow.test.mjs` pins that every
 * endpoint the smoke job probes is polled here with its pattern.
 */

import { fileURLToPath } from "node:url";
import { checkEndpoint } from "./check-endpoint.mjs";

const DEFAULT_MAX_WAIT_MS = 30_000;
const DEFAULT_INTERVAL_MS = 3_000;

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * `healthy` is the only ready state. Given the probe's own pattern (above),
 * that makes this bar a strict subset of the smoke test's `healthy ||
 * degraded` pass: every readiness answer the probe would reject keeps
 * waiting, so no classification can end the wait earlier than the probe's own
 * verdict would allow.
 */
const isReady = (result) => result?.status === "healthy";

/** A bare string is shorthand for a url with no expected pattern. */
const asTarget = (target) => (typeof target === "string" ? { url: target } : target);

/**
 * Probe every target until all of them are ready, or until `maxWaitMs` of
 * waiting has been spent. Never throws: a probe that rejects counts as
 * not ready.
 *
 * @param {Array<string | {url: string, pattern?: string}>} targets
 * @param {{
 *   maxWaitMs?: number,
 *   intervalMs?: number,
 *   checkFn?: (target: {url: string, pattern?: string}) => Promise<{ status: string }>,
 *   sleepFn?: (ms: number) => Promise<void>,
 *   nowFn?: () => number,
 * }} [options]
 * @returns {Promise<{ ready: boolean, attempts: number, waitedMs: number, unready: string[] }>}
 */
export async function waitForPropagation(targets, options = {}) {
  const {
    maxWaitMs = DEFAULT_MAX_WAIT_MS,
    intervalMs = DEFAULT_INTERVAL_MS,
    checkFn = ({ url, pattern }) => checkEndpoint("readiness", url, { pattern }),
    sleepFn = defaultSleep,
    nowFn = () => Date.now(),
  } = options;

  const list = targets.map(asTarget);
  const startedAt = nowFn();
  let attempts = 0;

  for (;;) {
    attempts += 1;
    const results = await Promise.all(
      list.map((target) => checkFn(target).catch(() => ({ status: "unreachable" })))
    );
    const unready = list.filter((_target, i) => !isReady(results[i])).map((target) => target.url);

    if (unready.length === 0) {
      return { ready: true, attempts, waitedMs: nowFn() - startedAt, unready: [] };
    }

    const remainingMs = maxWaitMs - (nowFn() - startedAt);
    if (remainingMs <= 0) {
      return { ready: false, attempts, waitedMs: nowFn() - startedAt, unready };
    }
    await sleepFn(Math.min(intervalMs, remainingMs));
  }
}

/**
 * Same contract as `numericFlag` in check-api-surface-invariants.mjs: a
 * non-finite or negative value falls back rather than poisoning the budget.
 * Without this, `--max-wait-secs abc` makes `maxWaitMs` NaN, `remainingMs`
 * NaN, `NaN <= 0` false and `setTimeout(_, NaN)` ~1ms -- an unbounded probe
 * loop in a script whose whole contract is that it is bounded.
 *
 * @param {string[]} args
 * @param {string} flag
 * @param {number} fallback
 * @returns {number}
 */
export function numericFlag(args, flag, fallback) {
  const raw = args.includes(flag) ? Number(args[args.indexOf(flag) + 1]) : NaN;
  return Number.isFinite(raw) && raw >= 0 ? raw : fallback;
}

/**
 * Pure: `--url <u>` starts a target, `--expect <p>` attaches a pattern to the
 * target before it. An `--expect` with no preceding `--url` is ignored.
 *
 * @param {string[]} args
 * @returns {Array<{url: string, pattern?: string}>}
 */
export function parseTargets(args) {
  const targets = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--url" && args[i + 1]) targets.push({ url: args[++i] });
    else if (args[i] === "--expect" && args[i + 1] && targets.length > 0) {
      targets[targets.length - 1].pattern = args[++i];
    }
  }
  return targets;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const targets = parseTargets(args);

  if (targets.length === 0) {
    process.stdout.write("no --url given; nothing to wait for\n");
    process.exit(0);
  }

  const result = await waitForPropagation(targets, {
    maxWaitMs: numericFlag(args, "--max-wait-secs", DEFAULT_MAX_WAIT_MS / 1000) * 1000,
    intervalMs: numericFlag(args, "--interval-secs", DEFAULT_INTERVAL_MS / 1000) * 1000,
  });
  const probes = result.attempts === 1 ? "1 probe" : `${result.attempts} probes`;

  if (result.ready) {
    process.stdout.write(
      `ready after ${probes} (${result.waitedMs}ms waited, ${targets.length} url(s))\n`
    );
  } else {
    process.stdout.write(
      `not ready after ${probes} and ${result.waitedMs}ms: ${result.unready.join(", ")}\n` +
        "continuing anyway -- the probe steps below are the gate\n"
    );
  }
  // Always 0. This step replaces a `sleep`, which cannot fail, so it must
  // not become a new way for these jobs to go red.
  process.exit(0);
}
