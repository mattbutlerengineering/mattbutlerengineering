#!/usr/bin/env node
/**
 * stale-in-progress.mjs — decide what to do with `in-progress` issues that went quiet.
 *
 * An issue whose PR is held (`needs-review`, Owner merge) goes quiet, so the old inline
 * workflow script re-queued it as `ready` and a drain implemented it twice (#11713).
 * Rules:
 *  - updated within the threshold -> skip
 *  - `tracking` issue -> never moved
 *  - PR lookup failed -> skip (labels unchanged)
 *  - any open PR that CLOSES the issue (closing keyword; a bare mention does not count),
 *    however old -> `has-pr`
 *  - `ready-for-human` / `needs-human` -> skip (it waits for a person, and `ready` beside
 *    either label fails the build of every open PR, #15010)
 *  - otherwise -> `ready`
 *
 * Pure decision logic with injected `now` and callbacks; the CLI wires it to `gh api`.
 */

import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { HUMAN_BLOCKING_LABELS } from "./check-ready-label-exclusive.mjs";
import { AUTOMATION_MARKER } from "./lib/automation-marker.mjs";

const hasLabel = (issue, name) =>
  (issue.labels ?? []).some((l) => (typeof l === "string" ? l : l.name) === name);

const REF = String.raw`(?:(?:https?://github\.com/)?([\w.-]+/[\w.-]+)(?:#|/issues/)|#)(\d+)\b`;

/** True if `ref` (match groups repo, number) points at issue `number` in `repo` (any repo when unset). */
const sameIssue = (m, number, repo) =>
  Number(m[2]) === number && (!m[1] || !repo || m[1].toLowerCase() === repo.toLowerCase());

/**
 * True if `text` has a GitHub closing keyword followed by `#N`, `owner/repo#N` or an issue URL.
 * `repo` ("owner/name") limits qualified references to that repository.
 */
export function closesIssue(text, number, repo) {
  if (!text) return false;
  const re = new RegExp(
    String.raw`\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+${REF}`,
    "gi"
  );
  return [...text.matchAll(re)].some((m) => sameIssue(m, number, repo));
}

/** True if `text` references the issue at all (`Part of #N`, `Refs owner/repo#N`, URL...). */
export function mentionsIssue(text, number, repo) {
  if (!text) return false;
  return [...text.matchAll(new RegExp(REF, "gi"))].some((m) => sameIssue(m, number, repo));
}

export function decideStaleInProgress({ issue, prs, now, staleMs, repo }) {
  if (now - new Date(issue.updatedAt).getTime() < staleMs) {
    return { action: "skip", reason: "active" };
  }
  if (hasLabel(issue, "tracking")) return { action: "skip", reason: "tracking" };
  if (prs == null) return { action: "skip", reason: "pr-lookup-failed" };
  const text = (p) => `${p.title ?? ""}\n${p.body ?? ""}`;
  const closing = prs.find((p) => closesIssue(text(p), issue.number, repo));
  if (closing) return { action: "has-pr", reason: `open PR #${closing.number}` };
  // A mention-only PR does not close the issue, but one still being driven means a worker is on it.
  const driven = prs.find(
    (p) =>
      mentionsIssue(text(p), issue.number, repo) && now - new Date(p.updatedAt).getTime() < staleMs
  );
  if (driven) return { action: "skip", reason: `PR #${driven.number} mentions it and is recent` };
  const waitsFor = HUMAN_BLOCKING_LABELS.find((label) => hasLabel(issue, label));
  if (waitsFor) return { action: "skip", reason: waitsFor };
  return { action: "ready", reason: "no open closing PR" };
}

export async function runStaleInProgress({
  issues,
  listOpenPrs,
  toReady,
  toHasPr,
  now,
  staleMs,
  dryRun,
  repo,
}) {
  let prs;
  try {
    prs = await listOpenPrs();
  } catch (error) {
    console.error(`PR lookup failed: ${error.message}`);
    prs = null;
  }
  const result = { ready: 0, hasPr: 0, lookupFailed: prs == null };
  for (const issue of issues) {
    const d = decideStaleInProgress({ issue, prs, now, staleMs, repo });
    log(`  #${issue.number} ${d.action} (${d.reason})`);
    if (dryRun) continue;
    if (d.action === "ready") {
      try {
        await toReady(issue.number);
        result.ready++;
      } catch (error) {
        // A held outside-author issue (#14076) must not stop the sweep.
        log(`  #${issue.number} not requeued: ${error.message}`);
      }
    } else if (d.action === "has-pr") {
      await toHasPr(issue.number);
      result.hasPr++;
    }
  }
  return result;
}

const log = (msg) => process.stdout.write(`${msg}\n`);

const gh = (args) => execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

/** Every open PR, with REST's `updated_at` mapped to the `updatedAt` the decision reads. */
export function fetchOpenPrs(run, repo) {
  const pages = run([
    "api",
    "--paginate",
    "--slurp",
    `repos/${repo}/pulls?state=open&per_page=100`,
  ]);
  return JSON.parse(pages)
    .flat()
    .map((p) => ({ number: p.number, title: p.title, body: p.body, updatedAt: p.updated_at }));
}

async function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  const dryRun = process.env.DRY_RUN === "true";
  const staleMs = parseFloat(process.env.STALE_HOURS || "2") * 3_600_000;
  const issues = JSON.parse(
    gh(["api", `repos/${repo}/issues?state=open&labels=in-progress&per_page=100`])
  )
    .filter((i) => !i.pull_request)
    .map((i) => ({ number: i.number, title: i.title, updatedAt: i.updated_at, labels: i.labels }));
  log(`Scanning ${issues.length} in-progress issue(s)\n`);
  const cli = (n, to) =>
    execFileSync(
      "node",
      ["tools/cli/dist/index.js", "issue", "transition", String(n), "--to", to],
      {
        stdio: "inherit",
      }
    );
  const res = await runStaleInProgress({
    issues,
    listOpenPrs: async () => fetchOpenPrs(gh, repo),
    toReady: async (n) => {
      cli(n, "ready");
      gh([
        "api",
        "-X",
        "POST",
        `repos/${repo}/issues/${n}/comments`,
        "-f",
        `body=${AUTOMATION_MARKER}\n**Stale in-progress detected** — no activity and no open PR closing this issue. Moved back to \`ready\` for retry.\n\n---\n*Detected by stale-in-progress at ${new Date().toISOString()}*`,
      ]);
    },
    toHasPr: async (n) => cli(n, "has-pr"),
    now: Date.now(),
    staleMs,
    dryRun,
    repo,
  });
  log(`\nDone. ${res.ready} -> ready, ${res.hasPr} -> has-pr${dryRun ? " (dry run)" : ""}.`);
  if (res.lookupFailed) {
    log("PR lookup failed; no labels changed.");
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
