import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROLES = ["hospitality-regression-review", "hospitality-test-coverage-review"];
const REPO = "mattbutlerengineering/mattbutlerengineering";
const MAX_AGE = 30 * 24 * 60 * 60 * 1000;

function isReviewComment(comment, number, sha, now) {
  const date = Date.parse(comment.created_at);
  if (
    date < now - MAX_AGE ||
    date > now ||
    !Number.isFinite(date) ||
    !["OWNER", "MEMBER", "COLLABORATOR"].includes(comment.author_association)
  ) {
    return false;
  }
  const body = comment.body?.split(/\r?\n/) ?? [];
  if (!body.includes(`acmm-multi-agent-v1: #${number} ${sha} ${ROLES.join(" ")}`)) return false;
  if (new RegExp(`^reviewer-verdict: (?:pass|flag) .+ at ${sha}$`).test(body[0])) return true;
  return (
    body[0] === "## ACMM two-agent pilot" &&
    ROLES.every((role) => {
      const heading = body.indexOf(`### ${role}`);
      const findings = body.slice(heading + 1).find((line) => line.trim());
      return heading >= 0 && findings && !findings.startsWith("#");
    })
  );
}

export function checkReviewEvidence(cwd, opts = {}) {
  const run = opts.execFileSyncFn ?? execFileSync;
  const now = opts.now ?? Date.now();
  const request = (args) =>
    JSON.parse(
      run("gh", ["api", ...args], {
        cwd,
        encoding: "utf8",
        timeout: 8_000,
        stdio: ["ignore", "pipe", "pipe"],
      })
    );
  const readHead = (number) => request([`repos/${REPO}/pulls/${number}`]).head?.sha;
  const completed = (number, sha) => ({
    passed: true,
    evidence: `two review roles completed on PR #${number} at ${sha}`,
  });
  try {
    // An explicit pilot reference makes a first run verifiable before search
    // indexing. GitHub still decides ownership, timestamp, and current head.
    const path = join(cwd, "docs/acmm/review-pilots.json");
    const pilots =
      opts.pilotRecords ?? (existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : []);
    for (const { pr, comment } of pilots) {
      if (!Number.isSafeInteger(pr) || !Number.isSafeInteger(comment)) continue;
      let record;
      try {
        record = request([`repos/${REPO}/issues/comments/${comment}`]);
      } catch {
        // An unavailable pilot must not suppress discovery of regular reviews.
        continue;
      }
      if (record.issue_url !== `https://api.github.com/repos/${REPO}/issues/${pr}`) continue;
      const sha = readHead(pr);
      if (/^[a-f0-9]{40}$/.test(sha) && isReviewComment(record, pr, sha, now)) {
        return completed(pr, sha);
      }
    }

    const cutoff = new Date(now - MAX_AGE).toISOString().slice(0, 10);
    const search = request([
      "search/issues",
      "--method",
      "GET",
      "-f",
      `q=repo:${REPO} is:pr in:comments "acmm-multi-agent-v1" updated:>=${cutoff}`,
      "-f",
      "per_page=10",
    ]);
    for (const { number } of search.items) {
      if (!Number.isSafeInteger(number)) continue;
      const sha = readHead(number);
      if (!/^[a-f0-9]{40}$/.test(sha)) continue;
      const comments = request([
        `repos/${REPO}/issues/${number}/comments`,
        "--method",
        "GET",
        "-f",
        "sort=created",
        "-f",
        "direction=desc",
        "-f",
        "per_page=30",
      ]);
      if (comments.some((comment) => isReviewComment(comment, number, sha, now))) {
        return completed(number, sha);
      }
    }
    return { passed: false, evidence: "no recent completed multi-agent review on the PR head" };
  } catch {
    return { passed: false, evidence: "could not verify recent multi-agent reviews on GitHub" };
  }
}
