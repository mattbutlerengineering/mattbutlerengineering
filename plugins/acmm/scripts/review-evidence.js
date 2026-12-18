import { execFileSync } from "node:child_process";

const ROLES = ["hospitality-regression-review", "hospitality-test-coverage-review"];
const PILOT_HEADING = "## ACMM two-agent pilot";
const MAX_AGE = 30 * 24 * 60 * 60 * 1000;

export function checkReviewEvidence(cwd, opts = {}) {
  const run = opts.execFileSyncFn ?? execFileSync;
  const now = opts.now ?? Date.now();
  const repo = "mattbutlerengineering/mattbutlerengineering";
  const request = (args) =>
    JSON.parse(
      run("gh", ["api", ...args], {
        cwd,
        encoding: "utf8",
        timeout: 8_000,
        stdio: ["ignore", "pipe", "pipe"],
      })
    );
  try {
    const cutoff = new Date(now - MAX_AGE).toISOString().slice(0, 10);
    const search = request([
      "search/issues",
      "--method",
      "GET",
      "-f",
      `q=repo:${repo} is:pr in:comments "acmm-multi-agent-v1" updated:>=${cutoff}`,
      "-f",
      "per_page=10",
    ]);
    for (const { number } of search.items) {
      if (!Number.isSafeInteger(number)) continue;
      const pr = request([`repos/${repo}/pulls/${number}`]);
      const sha = pr.head?.sha;
      if (!/^[a-f0-9]{40}$/.test(sha)) continue;
      const comments = request([
        `repos/${repo}/issues/${number}/comments`,
        "--method",
        "GET",
        "-f",
        "sort=created",
        "-f",
        "direction=desc",
        "-f",
        "per_page=30",
      ]);
      const found = comments.find((comment) => {
        const date = Date.parse(comment.created_at);
        const body = comment.body?.split(/\r?\n/) ?? [];
        const reviewerVerdict = new RegExp(`^reviewer-verdict: (?:pass|flag) .+ at ${sha}$`).test(
          body[0]
        );
        const pilot =
          body[0] === PILOT_HEADING &&
          ROLES.every((role) => {
            const heading = body.indexOf(`### ${role}`);
            return (
              heading >= 0 &&
              body
                .slice(heading + 1)
                .find((line) => line.trim())
                ?.match(/^[^#]/)
            );
          });
        return (
          date >= now - MAX_AGE &&
          date <= now &&
          ["OWNER", "MEMBER", "COLLABORATOR"].includes(comment.author_association) &&
          (reviewerVerdict || pilot) &&
          body.includes(`acmm-multi-agent-v1: #${number} ${sha} ${ROLES.join(" ")}`)
        );
      });
      if (found)
        return { passed: true, evidence: `two review roles completed on PR #${number} at ${sha}` };
    }
    return { passed: false, evidence: "no recent completed multi-agent review on the PR head" };
  } catch {
    return { passed: false, evidence: "could not verify recent multi-agent reviews on GitHub" };
  }
}
