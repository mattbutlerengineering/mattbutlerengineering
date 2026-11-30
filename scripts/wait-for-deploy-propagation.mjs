#!/usr/bin/env node
/**
 * scripts/wait-for-deploy-propagation.mjs
 *
 * Bounded readiness wait for post-deploy-check.yml's `smoke-test` and
 * `api-surface-invariants` jobs, replacing a blind `sleep 30` in each.
 *
 * Why: both jobs are triggered by `workflow_run: types: [completed]`, so the
 * deploy that fires them has already finished; the 30s existed only as a
 * cushion for an edge still mid-rollout. Measured on 11 consecutive runs, the
 * sleep is 30s of a 42s and a 39s job -- 71% and 77% of the two jobs -- and
 * the probing that follows it takes ~1s. This script keeps exactly the same
 * cushion when it is needed and stops paying for it when it is not.
 *
 * It is a WAIT, never a GATE: it exits 0 whatever it sees, so the probe steps
 * that follow stay the only thing that can fail these jobs. A url that is
 * unreachable for the whole budget costs the same 30s it costs today and then
 * runs the same probe.
 *
 * Usage:
 *   node scripts/wait-for-deploy-propagation.mjs \
 *     --url https://example.com/ [--url ...] \
 *     [--max-wait-secs 30] [--interval-secs 3]
 */

import { fileURLToPath } from "node:url";
import { checkEndpoint } from "./check-endpoint.mjs";

const DEFAULT_MAX_WAIT_MS = 30_000;
const DEFAULT_INTERVAL_MS = 3_000;

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * `healthy` is deliberately the only ready state, a stricter bar than the
 * smoke test's own `healthy || degraded` pass: anything else keeps waiting,
 * so no classification can make this wait shorter than today's sleep.
 */
const isReady = (result) => result?.status === "healthy";

/**
 * Probe every url until all of them are ready, or until `maxWaitMs` of
 * waiting has been spent. Never throws: a probe that rejects counts as
 * not ready.
 *
 * @param {string[]} urls
 * @param {{
 *   maxWaitMs?: number,
 *   intervalMs?: number,
 *   checkFn?: (url: string) => Promise<{ status: string }>,
 *   sleepFn?: (ms: number) => Promise<void>,
 *   nowFn?: () => number,
 * }} [options]
 * @returns {Promise<{ ready: boolean, attempts: number, waitedMs: number, unready: string[] }>}
 */
export async function waitForPropagation(urls, options = {}) {
  const {
    maxWaitMs = DEFAULT_MAX_WAIT_MS,
    intervalMs = DEFAULT_INTERVAL_MS,
    checkFn = (url) => checkEndpoint("readiness", url),
    sleepFn = defaultSleep,
    nowFn = () => Date.now(),
  } = options;

  const startedAt = nowFn();
  let attempts = 0;

  for (;;) {
    attempts += 1;
    const results = await Promise.all(
      urls.map((url) => checkFn(url).catch(() => ({ status: "unreachable" })))
    );
    const unready = urls.filter((_url, i) => !isReady(results[i]));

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

function readFlags(args) {
  const urls = [];
  let maxWaitSecs = DEFAULT_MAX_WAIT_MS / 1000;
  let intervalSecs = DEFAULT_INTERVAL_MS / 1000;

  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--url" && args[i + 1]) urls.push(args[++i]);
    else if (args[i] === "--max-wait-secs" && args[i + 1]) maxWaitSecs = Number(args[++i]);
    else if (args[i] === "--interval-secs" && args[i + 1]) intervalSecs = Number(args[++i]);
  }
  return { urls, maxWaitSecs, intervalSecs };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { urls, maxWaitSecs, intervalSecs } = readFlags(process.argv.slice(2));

  if (urls.length === 0) {
    process.stdout.write("no --url given; nothing to wait for\n");
    process.exit(0);
  }

  const result = await waitForPropagation(urls, {
    maxWaitMs: maxWaitSecs * 1000,
    intervalMs: intervalSecs * 1000,
  });
  const probes = result.attempts === 1 ? "1 probe" : `${result.attempts} probes`;

  if (result.ready) {
    process.stdout.write(`ready after ${probes} (${result.waitedMs}ms waited)\n`);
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
