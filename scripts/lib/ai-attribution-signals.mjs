/**
 * Pure signal helpers for `.github/workflows/ai-attribution.yml` (#11771).
 * Kept out of the workflow's inline script so the signals are unit-tested
 * against the repo's real branch names.
 */

// Agent branch prefixes, accepted with either `/` or `-` as the separator.
// `worktree-agent-` and `fix/mbe-` already carry their own separator.
const AGENT_BRANCH_RE =
  /^(?:(?:claude|agent|ai-fix|automation|metrics|conductor|chore\/(?:dependabot|acmm))[/-]|worktree-agent-|fix\/mbe-)/;

/** @param {string | null | undefined} branch */
export function matchesAgentBranch(branch) {
  return AGENT_BRANCH_RE.test(branch ?? "");
}

/**
 * Do any commit messages carry a `Co-Authored-By: Claude` trailer?
 * Do NOT read this as human intervention (#5638).
 * @param {readonly string[]} messages
 */
export function hasClaudeTrailer(messages) {
  return messages.some((m) => /Co-Authored-By:\s*Claude/i.test(m));
}
