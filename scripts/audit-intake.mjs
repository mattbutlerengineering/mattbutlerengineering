#!/usr/bin/env node
/**
 * Intake gate for daily-site-audit issues (#10425).
 *
 * The external audit's prompt cannot be found, but every issue it files carries the
 * marker line `Found by the daily site audit`. This checks such an issue on arrival:
 *
 *   1. quoted strings (and "<Name> section" phrases) that the live page's source lacks
 *      (#10421 quoted "Scored from 19 sensors"; the page never contained it);
 *   2. open or recently closed issues about the same page with the same claim words
 *      (#10394 and #10395 repeated #9957 and #9959);
 *   3. documented by-design rules: the /shipped Live badge, and the weekly /ai-health
 *      snapshot.
 *
 * The pages are a Vite SPA, so raw HTML holds no copy. The copy lives in the route's
 * lazy chunk (`AiHealthPage-<hash>.js`), which the entry bundle names. Strings that are
 * rendered from runtime data are therefore also "absent"; the comment says so, and the
 * label it applies (`needs-evidence`) only asks for proof, it never closes anything.
 *
 * Decision logic is pure and exported; fetching and `gh` are injected.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const MARKER = "Found by the daily site audit";
export const COMMENT_MARKER = "<!-- audit-intake -->";
export const RECENT_DAYS = 30;
export const SITE = "https://mattbutlerengineering.com";

const STOPWORDS = new Set([
  "still",
  "follow",
  "that",
  "this",
  "with",
  "from",
  "page",
  "daily",
  "audit",
  "audits",
  "have",
  "been",
  "were",
  "also",
  "same",
  "does",
  "into",
  "than",
  "then",
  "when",
  "what",
  "found",
  "site",
  "live",
  "none",
  "like",
  "newest",
  "section",
]);

/** True when the body carries the audit's marker line. */
export function hasMarker(body) {
  return typeof body === "string" && body.includes(MARKER);
}

/** The first page path (`/acmm`) named in the text, or null. */
export function extractPagePath(text) {
  const match = /(?<![\w/.:-])\/[a-z][a-z0-9-]*(?![\w/-])/.exec(text ?? "");
  return match ? match[0] : null;
}

/** Quoted strings plus "<Title Case Name> section" phrases, deduplicated. */
export function extractClaims(body) {
  const text = body ?? "";
  const found = [];
  for (const m of text.matchAll(/"([^"\n]{3,120})"|“([^”\n]{3,120})”/g)) {
    found.push((m[1] ?? m[2]).trim());
  }
  for (const m of text.matchAll(/\b([A-Z][\w-]*(?: [A-Z][\w-]*)+) section\b/g)) {
    found.push(m[1].replace(/^(?:No|The|A|An|This|That) /, ""));
  }
  return [...new Set(found.filter((s) => /[A-Za-z]{3}/.test(s)))];
}

const normalize = (s) =>
  s
    .replace(/&#x27;|&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    // &amp; last, so "&amp;quot;" decodes once to "&quot;", not twice to '"'.
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .toLowerCase();

/** Claims that do not occur in the page source. */
export function findAbsent(claims, pageText) {
  const haystack = normalize(pageText);
  return claims.filter((c) => !haystack.includes(normalize(c)));
}

/**
 * Route chunk paths named by the entry bundle for a page path. `/ai-health` matches
 * `assets/AiHealthPage-<hash>.js`; `/shipped` matches every `Shipped*Page-*.js`.
 */
export function findPageChunks(entryJs, path) {
  const seg = path.slice(1).replace(/-/g, "").toLowerCase();
  const names = new Set();
  for (const m of (entryJs ?? "").matchAll(/assets\/([A-Za-z0-9_]+)-[A-Za-z0-9_-]{6,}\.js/g)) {
    const stem = m[1].toLowerCase();
    if (stem.endsWith("page") && stem.startsWith(seg)) names.add(m[0]);
  }
  return [...names];
}

const RULES = [
  {
    id: "shipped-live-badge",
    rule: "The /shipped Live badge marks only features that have a page. A card without the badge is by design.",
    applies: (path, text) => path === "/shipped" && /\blive\b/i.test(text) && /badge/i.test(text),
  },
  {
    id: "ai-health-weekly-snapshot",
    rule: '/ai-health values such as "PRs Merged (30d)" are a weekly snapshot ("updates weekly"); the header date moving while they hold is expected.',
    applies: (path, text) =>
      path === "/ai-health" &&
      /PRs Merged \(30d\)|Issues Ready|snapshot/i.test(text) &&
      /stale|frozen|unchanged|not updat|still/i.test(text),
  },
];

/** The documented by-design rules this issue appears to contradict. */
export function matchByDesign(path, text) {
  return RULES.filter((r) => r.applies(path, text)).map(({ id, rule }) => ({ id, rule }));
}

function claimWords(text, path) {
  const seg = (path ?? "").slice(1);
  return new Set(
    (text.toLowerCase().match(/[a-z][a-z-]{3,}/g) ?? []).filter(
      (w) => w !== seg && !STOPWORDS.has(w)
    )
  );
}

/**
 * Issues about the same page and claim: explicit `#N` references, plus open or
 * recently closed (RECENT_DAYS) issues naming the path and sharing 3+ claim words.
 */
export function findRelated({ number, title, body, path }, issues, now = new Date()) {
  const text = `${title ?? ""}\n${body ?? ""}`;
  const referenced = new Set([...text.matchAll(/#(\d{3,6})\b/g)].map((m) => Number(m[1])));
  const mine = claimWords(`${title ?? ""} ${(body ?? "").slice(0, 600)}`, path);
  const cutoff = now.getTime() - RECENT_DAYS * 86_400_000;
  const pathRe = path ? new RegExp(`(?<![\\w/-])${path}(?![\\w/-])`) : null;
  const out = [];
  for (const issue of issues) {
    if (issue.number === number) continue;
    const recent =
      issue.state === "OPEN" || (issue.closedAt && Date.parse(issue.closedAt) >= cutoff);
    if (referenced.has(issue.number)) {
      // An old closed reference is context only: it is listed, never a finding.
      out.push({
        number: issue.number,
        title: issue.title,
        state: issue.state,
        why: recent ? "referenced in the body" : "referenced in the body; older, context only",
        counted: Boolean(recent),
      });
      continue;
    }
    if (!recent || !pathRe) continue;
    const candText = `${issue.title}\n${issue.body ?? ""}`;
    // The path must be in the candidate's TITLE: a body mention alone matched
    // unrelated issues (including this feature's own tracker) in the backtest.
    if (!pathRe.test(issue.title)) continue;
    const shared = [...claimWords(candText, path)].filter((w) => mine.has(w));
    if (shared.length >= 3) {
      out.push({
        number: issue.number,
        title: issue.title,
        state: issue.state,
        why: `same page, shared words: ${shared.slice(0, 5).join(", ")}`,
        counted: true,
      });
    }
  }
  return out;
}

/**
 * True when the issue was already checked or a human has acted on the result: it
 * carries `needs-evidence`, or the intake comment exists. A restored `ready` then sticks.
 */
export function shouldSkip({ labels = [], comments = [] }) {
  return labels.includes("needs-evidence") || comments.some((c) => c.includes(COMMENT_MARKER));
}

/**
 * Whole analysis. `fetchPageText(path)` returns the page source text or throws;
 * `listIssues()` returns {number,title,state,closedAt,body}[].
 */
export async function analyze(
  { number, title, body },
  { fetchPageText, listIssues, now = new Date() }
) {
  const text = `${title ?? ""}\n${body ?? ""}`;
  const path = extractPagePath(text);
  const claims = extractClaims(body);
  const result = {
    path,
    claims,
    absent: [],
    liveStatus: "skipped",
    related: [],
    byDesign: [],
    notes: [],
  };
  if (!path) {
    result.notes.push("No page path found in the issue, so the live-page check was skipped.");
  } else {
    try {
      const pageText = await fetchPageText(path);
      if (pageText === null) {
        result.liveStatus = "unlocated";
        result.notes.push(`No page source located for ${path}; quoted strings were not checked.`);
      } else {
        result.liveStatus = "checked";
        result.absent = findAbsent(claims, pageText);
      }
    } catch (err) {
      result.liveStatus = "unreachable";
      result.notes.push(`Live fetch failed (${err.message}); quoted strings were not checked.`);
    }
  }
  try {
    result.related = findRelated({ number, title, body, path }, await listIssues(), now);
  } catch (err) {
    result.notes.push(`Issue search failed (${err.message}); duplicates were not checked.`);
  }
  result.byDesign = path ? matchByDesign(path, text) : [];
  const counted = result.related.filter((r) => r.counted).length;
  result.failed = result.absent.length + counted + result.byDesign.length > 0;
  return result;
}

/** The single comment body. */
export function renderComment(result) {
  const lines = [COMMENT_MARKER, "## Audit intake check", ""];
  if (!result.failed) {
    lines.push(
      "No problems found: quoted strings are present on the page source, no related issues, no by-design rule hit.",
      ""
    );
  }
  if (result.absent.length > 0) {
    lines.push(
      `**Quoted text not found in the source of \`${result.path}\`** (it may be rendered from runtime data, in which case show the rendered text):`
    );
    lines.push(...result.absent.map((s) => `- "${s}"`), "");
  }
  if (result.related.length > 0) {
    lines.push(
      "**Related issues** (open, or closed in the last 30 days; references to older issues are context only):"
    );
    lines.push(
      ...result.related.map(
        (r) => `- #${r.number} (${r.state.toLowerCase()}): ${r.title} (${r.why})`
      ),
      ""
    );
  }
  if (result.byDesign.length > 0) {
    lines.push("**Documented by-design behaviour:**");
    lines.push(...result.byDesign.map((r) => `- ${r.rule}`), "");
  }
  if (result.notes.length > 0) lines.push(...result.notes.map((n) => `_${n}_`), "");
  if (result.failed) {
    lines.push(
      "Labelled `needs-evidence` and removed `ready`, so no worker run is spent on it. Add evidence that the defect is real (rendered text, a screenshot, a command) and restore `ready`.",
      ""
    );
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------- I/O

async function httpText(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.text();
}

/** Fetch the page's route chunk(s) via the entry bundle. Null when none is named. */
export async function fetchPageSource(path, get = httpText) {
  const html = await get(`${SITE}${path}`);
  const entry = /src="(\/assets\/index-[^"]+\.js)"/.exec(html);
  if (!entry) return null;
  const entryJs = await get(`${SITE}${entry[1]}`);
  const chunks = findPageChunks(entryJs, path);
  if (chunks.length === 0) return null;
  const parts = await Promise.all(chunks.map((c) => get(`${SITE}/${c}`)));
  return `${html}\n${parts.join("\n")}`;
}

/** `gh issue list` argument sets: every open issue, plus those closed inside the window. */
export function issueListQueries(now = new Date()) {
  const since = new Date(now.getTime() - RECENT_DAYS * 86_400_000).toISOString().slice(0, 10);
  const fields = ["--json", "number,title,state,closedAt,body"];
  return [
    ["issue", "list", "--state", "open", "--limit", "1000", ...fields],
    [
      "issue",
      "list",
      "--state",
      "closed",
      "--search",
      `closed:>=${since}`,
      "--limit",
      "1000",
      ...fields,
    ],
  ];
}

function ghIssues() {
  return issueListQueries().flatMap((args) =>
    JSON.parse(execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }))
  );
}

function ghComments(number) {
  const out = execFileSync(
    "gh",
    [
      "api",
      `repos/${process.env.GH_REPO}/issues/${number}/comments`,
      "--paginate",
      "--jq",
      ".[].body",
    ],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
  );
  return out ? [out] : [];
}

async function main() {
  const { ISSUE_NUMBER, ISSUE_TITLE, ISSUE_BODY, GITHUB_OUTPUT } = process.env;
  if (!hasMarker(ISSUE_BODY)) {
    process.stdout.write("No audit marker line; nothing to do.\n");
    return;
  }
  const labels = JSON.parse(process.env.ISSUE_LABELS || "[]");
  if (shouldSkip({ labels, comments: ghComments(ISSUE_NUMBER) })) {
    process.stdout.write("Already checked (needs-evidence or intake comment); skipping.\n");
    if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, "failed=false\n");
    return;
  }
  const result = await analyze(
    { number: Number(ISSUE_NUMBER), title: ISSUE_TITLE, body: ISSUE_BODY },
    { fetchPageText: (p) => fetchPageSource(p), listIssues: async () => ghIssues() }
  );
  const comment = renderComment(result);
  writeFileSync("audit-intake-comment.md", comment);
  process.stdout.write(`${comment}\n`);
  if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `failed=${result.failed}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
