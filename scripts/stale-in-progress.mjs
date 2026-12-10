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
 *  - otherwise -> `ready`
 *
 * Pure decision logic with injected `now` and callbacks; the CLI wires it to `gh api`.
 */

import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { AUTOMATION_MARKER } from "./lib/automation-marker.mjs";

const hasLabel = (issue, name) =>
  (issue.labels ?? []).some((l) => (typeof l === "string" ? l : l.name) === name);

/** True if `body` has a GitHub closing keyword followed by `#<number>`. */
export function closesIssue(body, number) {
  if (!body) return false;
  const re = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+#(\d+)\b/gi;
  for (const m of body.matchAll(re)) {
    if (Number(m[1]) === number) return true;
  }
  return false;
}

export function decideStaleInProgress({ issue, prs, now, staleMs }) {
  if (now - new Date(issue.updatedAt).getTime() < staleMs) {
    return { action: "skip", reason: "active" };
  }
  if (hasLabel(issue, "tracking")) return { action: "skip", reason: "tracking" };
  if (prs == null) return { action: "skip", reason: "pr-lookup-failed" };
  const pr = prs.find((p) => closesIssue(p.body, issue.number));
  if (pr) return { action: "has-pr", reason: `open PR #${pr.number}` };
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
}) {
  let prs;
  try {
    prs = await listOpenPrs();
  } catch {
    prs = null;
  }
  const result = { ready: 0, hasPr: 0 };
  for (const issue of issues) {
    const d = decideStaleInProgress({ issue, prs, now, staleMs });
    log(`  #${issue.number} ${d.action} (${d.reason})`);
    if (dryRun) continue;
    if (d.action === "ready") {
      await toReady(issue.number);
      result.ready++;
    } else if (d.action === "has-pr") {
      await toHasPr(issue.number);
      result.hasPr++;
    }
  }
  return result;
}

const log = (msg) => process.stdout.write(`${msg}\n`);

const gh = (args) => execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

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
    listOpenPrs: async () =>
      JSON.parse(
        gh(["api", "--paginate", "--slurp", `repos/${repo}/pulls?state=open&per_page=100`])
      ).flat(),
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
  });
  log(`\nDone. ${res.ready} -> ready, ${res.hasPr} -> has-pr${dryRun ? " (dry run)" : ""}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
