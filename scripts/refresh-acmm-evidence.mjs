#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { writeFileSync, renameSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { append, read } from "./metrics-store.mjs";
import { verificationSnapshot } from "./process-metrics.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const REPO = "mattbutlerengineering/mattbutlerengineering";
const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;
const KNOWN_LEARNING_CHANGE = "2c0e090a625f4685a2b47b450b92a9035aef850e";

export function instructionChanges(run, cutoff) {
  const commits = run("git", [
    "log",
    "--first-parent",
    `--since=${cutoff}`,
    "--format=%H%x09%cI%x09%s%x09%(trailers:key=Instruction-Learned-From,valueonly,separator=%x20)",
    "--",
    "AGENTS.md",
    "CLAUDE.md",
    ".claude/rules",
    ".claude/skills",
  ]).trim();
  if (!commits) return [];
  return commits.split("\n").flatMap((line) => {
    const [commit, timestamp, subject, source] = line.split("\t");
    const pr = Number(subject.match(/\(#(\d+)\)\s*$/)?.[1]);
    const reference = /^#\d+$/.test(source)
      ? source
      : commit === KNOWN_LEARNING_CHANGE
        ? "#12024"
        : null;
    if (!reference || !Number.isSafeInteger(pr)) return [];
    const files = run("git", ["diff-tree", "--no-commit-id", "--name-only", "-r", commit])
      .trim()
      .split("\n");
    return files
      .filter((file) =>
        /^(?:AGENTS\.md$|CLAUDE\.md$|\.claude\/(?:rules|skills)\/.*\.md$)/.test(file)
      )
      .map((file) => ({ pr, timestamp, file, source: reference, commit }));
  });
}

export function renderWorkLog({ timestamp, issueQueries, attempts, merged }) {
  const search = (query) => `https://github.com/${REPO}/issues?q=${encodeURIComponent(query)}`;
  const issues = issueQueries.map(
    ({ query, count, label }) => `- [${label} issues](${search(query)}) · ${count}`
  );
  const links = (rows, field, type) =>
    [...new Set(rows.map((row) => row[field]))]
      .slice(0, 10)
      .map((number) => `[#${number}](https://github.com/${REPO}/${type}/${number})`)
      .join(", ");
  const recentAttempts = links(attempts, "issue_number", "issues");
  const recentMerges = links(merged, "pr_number", "pull");
  return [
    "# Autonomous work log",
    "",
    `Last successful collection: ${timestamp}`,
    "",
    "Activity over the trailing 30 days. Issue categories can overlap.",
    "",
    ...issues,
    `- Queued fix attempts · ${attempts.length}${recentAttempts ? ` (${recentAttempts})` : ""}`,
    `- Merged queue PRs · ${new Set(merged.map((row) => row.pr_number)).size}${recentMerges ? ` (${recentMerges})` : ""}`,
    "",
  ].join("\n");
}

function collectWorkLog(run, now) {
  const cutoff = new Date(now - THIRTY_DAYS).toISOString();
  const issueQueries = ["sentry", "audit", "ci-fix"].map((label) => {
    const query = `repo:${REPO} is:issue label:${label} author:app/github-actions created:>=${cutoff.slice(0, 10)}`;
    const result = JSON.parse(
      run("gh", ["api", "search/issues", "--method", "GET", "-f", `q=${query}`, "-f", "per_page=1"])
    );
    if (!Number.isSafeInteger(result.total_count) || result.incomplete_results !== false) {
      throw new Error(`GitHub returned an incomplete count for ${label}`);
    }
    return { label, query, count: result.total_count };
  });
  const queue = read("queue-telemetry", { root: ROOT });
  if (!queue?.length) throw new Error("Queue telemetry unavailable");
  const recent = (date) => date >= cutoff && date <= new Date(now).toISOString();
  const attempts = queue
    .filter((row) => Number.isSafeInteger(row.issue_number) && recent(row.claimed_at))
    .sort((a, b) => b.claimed_at.localeCompare(a.claimed_at));
  const merged = queue
    .filter((row) => Number.isSafeInteger(row.pr_number) && row.merged && recent(row.merged_at))
    .sort((a, b) => b.merged_at.localeCompare(a.merged_at));
  const doc = resolve(ROOT, "docs/autonomous-work-log.md");
  writeFileSync(
    `${doc}.tmp`,
    renderWorkLog({ timestamp: new Date(now).toISOString(), issueQueries, attempts, merged })
  );
  renameSync(`${doc}.tmp`, doc);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const run = (command, args) =>
    execFileSync(command, args, {
      cwd: ROOT,
      encoding: "utf8",
      timeout: 15_000,
      stdio: ["ignore", "pipe", "pipe"],
    });
  const now = Date.now();
  append(
    "process-metrics",
    {
      timestamp: new Date(now).toISOString(),
      source: "fix-verification",
      ...verificationSnapshot(now),
    },
    { root: ROOT }
  );
  const recorded = new Set(
    (read("instruction-changes", { root: ROOT }) ?? []).map(({ pr, file }) => `${pr}:${file}`)
  );
  for (const entry of instructionChanges(run, new Date(now - THIRTY_DAYS).toISOString())) {
    const key = `${entry.pr}:${entry.file}`;
    if (recorded.has(key)) continue;
    append("instruction-changes", entry, { root: ROOT });
    recorded.add(key);
  }
  try {
    collectWorkLog(run, now);
  } catch (error) {
    console.warn(`::warning::Autonomous work log retained: ${error.message.split("\n")[0]}`);
  }
}
