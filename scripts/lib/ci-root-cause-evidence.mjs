/**
 * ADR-082: a CI fix names its root cause and adds a guard that stops a repeat.
 * Pure; `merge-guard.mjs` and `check-ci-root-cause.mjs` supply the readers.
 */

const CI_FIX_LABEL = "ci-fix";
const CI_FIX_TITLE = /^(?:fix\(ci\)!?:|ci-fix\b)/i;
const REVERT_TITLE = /^revert\b/i;
const THIS_REPO = "mattbutlerengineering/mattbutlerengineering";
/** `#N`, `owner/repo#N` or the issue URL, for this repository only. */
const CLOSING_REF = new RegExp(
  `\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\\s+(?:(?:${THIS_REPO})?#|https://github\\.com/${THIS_REPO}/issues/)(\\d+)`,
  "gi"
);
const CAUSE_LINE = /^ci-root-cause:[ \t]*(.+)$/im;
const GUARD_LINE = /^ci-guard:[ \t]*(.+)$/im;
const NO_GUARD = /^none\s*-\s*(?:external|judgment):\s*\S/i;
const PLACEHOLDER = /^<.*>$/;
const PROSE = /\.mdx?$/i;

/** The body without HTML comments; an unclosed one hides the rest. */
function visible(body) {
  const [head, ...rest] = String(body ?? "").split("-->");
  return [head, ...rest].map((part) => part.split("<!--")[0]).join("");
}

const refsIn = (text) => [...text.matchAll(CLOSING_REF)].map((m) => Number(m[1]));

/** Issue numbers the body closes. */
export function closingIssueNumbers(body) {
  return refsIn(visible(body));
}

/** Every closing reference, hidden ones too: for a hold, over-matching is safe. */
export function holdCandidateNumbers(body) {
  return refsIn(String(body ?? ""));
}

function isCiFix({ title, labels = [], linkedIssueLabels = [] }) {
  if (REVERT_TITLE.test(title ?? "")) return false;
  return (
    CI_FIX_TITLE.test(title ?? "") ||
    labels.includes(CI_FIX_LABEL) ||
    linkedIssueLabels.includes(CI_FIX_LABEL)
  );
}

const refuse = (reason) => ({ applies: true, ok: false, reason: `ADR-082: ${reason}` });

function guardVerdict(guard, presentFiles) {
  if (/^none\b/i.test(guard)) {
    return NO_GUARD.test(guard)
      ? { applies: true, ok: true, reason: "no guard, with a stated reason" }
      : refuse("write `ci-guard: none - <external|judgment>: <reason>`");
  }
  const path = guard.replace(/`/g, "").trim();
  if (PROSE.test(path)) return refuse(`prose is not a guard: ${path}`);
  if (!presentFiles.includes(path)) return refuse(`guard ${path} is not changed in this PR`);
  return { applies: true, ok: true, reason: `guard: ${path}` };
}

/**
 * @param {{title?: string, body?: string|null, labels?: string[],
 *   linkedIssueLabels?: string[], presentFiles?: string[]}} facts
 *   `presentFiles` are the PR's changed files that it does not remove.
 * @returns {{applies: boolean, ok: boolean, reason: string}}
 */
export function evaluateCiRootCause(facts) {
  if (!isCiFix(facts)) return { applies: false, ok: true, reason: "not a CI fix" };
  const body = visible(facts.body);
  const cause = CAUSE_LINE.exec(body)?.[1].trim();
  if (!cause || PLACEHOLDER.test(cause))
    return refuse("add a `ci-root-cause:` line to the PR body");
  const guard = GUARD_LINE.exec(body)?.[1].trim();
  if (!guard) return refuse("add a `ci-guard:` line to the PR body");
  return guardVerdict(guard, facts.presentFiles ?? []);
}

/** A number that names no issue has no labels. Any other failure propagates. */
export function labelsOf(issue, deps) {
  try {
    return deps.fetchIssueLabels(issue);
  } catch (error) {
    if (/HTTP 404/.test(`${error.message} ${error.stderr ?? ""}`)) return [];
    throw error;
  }
}

/**
 * Fetch only what the decision needs.
 * @param {{title?: string, body?: string|null, labels?: string[]}} pr
 * @param {string} prNumber
 * @param {{fetchIssueLabels: (n: number) => string[],
 *   fetchPresentFiles: (pr: string) => string[]}} deps
 */
export function readCiRootCause(pr, prNumber, deps) {
  // A revert is exempt, so no lookup may hold one back.
  if (REVERT_TITLE.test(pr.title ?? "")) return evaluateCiRootCause(pr);
  const linkedIssueLabels = closingIssueNumbers(pr.body).flatMap((n) => labelsOf(n, deps));
  const facts = { ...pr, linkedIssueLabels };
  if (!isCiFix(facts)) return evaluateCiRootCause(facts);
  return evaluateCiRootCause({ ...facts, presentFiles: deps.fetchPresentFiles(prNumber) });
}

/** `gh`-backed readers. REST only: GraphQL answers 403 in cloud sessions. */
export function makeCiRootCauseReaders(gh) {
  const lines = (args) =>
    gh(["api", ...args])
      .split("\n")
      .filter(Boolean);
  return {
    fetchIssueLabels: (n) => lines([`repos/{owner}/{repo}/issues/${n}`, "--jq", ".labels[].name"]),
    fetchPresentFiles: (pr) =>
      lines([
        "--paginate",
        `repos/{owner}/{repo}/pulls/${pr}/files?per_page=100`,
        "--jq",
        '.[] | select(.status != "removed") | .filename',
      ]),
  };
}
