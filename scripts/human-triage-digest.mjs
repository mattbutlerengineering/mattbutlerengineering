#!/usr/bin/env node

/**
 * human-triage-digest.mjs — batch open `ready-for-human` issues and
 * `needs-review` PRs into actionable buckets for fast Owner triage (#12863).
 *
 * Ages come exclusively from `.metrics-data/stale-human-blocked.jsonl`'s
 * latest `detected_at` batch (`days_stale`) — NEVER from `updatedAt`, which
 * bot label writes and cross-references bump continuously (#4274, #5816).
 *
 * Pure, zero-dependency Node ESM with REST-only `gh api` calls (no GraphQL
 * subcommands) so it runs both locally and in Claude Code Remote sessions.
 *
 * Usage:
 *   node scripts/human-triage-digest.mjs
 *   node scripts/human-triage-digest.mjs --markdown
 *   node scripts/human-triage-digest.mjs --json
 *   node scripts/human-triage-digest.mjs --stale-file .metrics-data/stale-human-blocked.jsonl
 *   node scripts/human-triage-digest.mjs --update-issue 12861
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { classifyLatestBatch, DEFAULT_TOLERANCE_DAYS } from "./stale-human-blocked-latest.mjs";

const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_STALE_FILE = resolve(DEFAULT_ROOT, ".metrics-data", "stale-human-blocked.jsonl");

/**
 * Canonical triage buckets in Owner review order.
 * @type {ReadonlyArray<{ key: string, label: string }>}
 */
export const BUCKETS = Object.freeze([
  { key: "settings-ops", label: "Settings / Ops" },
  { key: "product-decision", label: "Product Go/No-Go" },
  { key: "local-run", label: "Local Runs / Credentials" },
  { key: "policy-guardrail", label: "Policy / Guardrail" },
  { key: "held-pr", label: "Held PRs" },
  { key: "soak-gate", label: "Soak Gates" },
  { key: "other", label: "Other" },
]);

const BUCKET_MATCHERS = [
  {
    key: "soak-gate",
    re: /\b(soak(?:\s+gate|\s+window|\s+period)?|bake(?:\s+time|\s+period|\s+window)?|shadow\s+mode|canary\s+window|observation\s+window|graduation\s+gate|probation\s+window)\b/i,
  },
  {
    key: "local-run",
    re: /\b(local\s+run|run\s+locally|local\s+machine|local\s+env|credentials?|api\s+key|rotate\s+secret|secret\s+rotation|oauth|2fa|manual\s+trigger|remotetrigger|sync\s+live\s+trigger|live\s+trigger|apply\s+trigger|stripe\s+cli|local\s+verification)\b/i,
  },
  {
    key: "settings-ops",
    re: /\b(repo\s+settings?|branch\s+protection|github\s+settings?|ruleset|dns|auth0|digitalocean|pulumi|sentry|webhook|environment\s+secret|repo\s+secret|org\s+secret|billing|domain\s+verification|cloudflare|resend|twilio|ops|infra(?:structure)?|deploy(?:ment)?\s+config|permissions?\s+setting)\b/i,
  },
  {
    key: "policy-guardrail",
    re: /(?:(?<!\w)\.github\/workflows\b|\b(?:policy|guardrail|governance|claude\.md|agents\.md|reviewed-merge|auto-merge\s+policy|tier-classifier|security\s+control|access\s+control|budget\s+ceiling|exception\s+request|ratchet|allowlist|workflow\s+permission)\b)/i,
  },
  {
    key: "product-decision",
    re: /\b(go\/no-go|product\s+decision|decision\s+needed|choose\s+between|option\s+[ab12]|rfc\b|adr-\d+|design\s+decision|ux\s+decision|scope\s+decision|pricing|copy\s+decision|roadmap|priorit(?:y|ize)|approve\s+direction|sign-?off|confirm\s+approach)\b/i,
  },
];

const EXPLICIT_ASK_RE =
  /^\s*[-*]?\s*(?:\*{2})?(?:action\s+required|ask|decision\s+needed|next\s+step|owner\s+action|blocking)(?:\*{2})?:\s*(?:\*{2})?(.+)$/i;

const METADATA_LINE_RE =
  /^\s*(?:tracking:|depends\s+on:|blocked\s+on:|part\s+of:|parent:|<!--|---+$|```)/i;

/**
 * Normalizes a label list (`["a"]` or `[{ name: "a" }]`) to string names.
 * @param {unknown} labels
 * @returns {string[]}
 */
function normalizeLabels(labels) {
  if (!Array.isArray(labels)) return [];
  return labels
    .map((label) => (typeof label === "string" ? label : label?.name))
    .filter((name) => typeof name === "string" && name.length > 0);
}

/** True when `item` represents a pull request rather than an issue. */
function isPullRequestItem(item) {
  return item?.kind === "pr" || item?.isPullRequest === true || Boolean(item?.pull_request);
}

/** Matches text against ordered bucket patterns; returns bucket key or null. */
function matchBucket(text) {
  for (const { key, re } of BUCKET_MATCHERS) {
    if (re.test(text)) return key;
  }
  return null;
}

/**
 * Pure: classifies an open `ready-for-human` issue or `needs-review` PR into
 * one of the canonical triage buckets.
 *
 * Title is matched before body so incidental mentions in issue context do not
 * override an explicit title category.
 *
 * @param {{
 *   title?: string,
 *   body?: string,
 *   labels?: Array<string | { name?: string }>,
 *   kind?: "issue" | "pr",
 *   isPullRequest?: boolean,
 *   pull_request?: unknown,
 * }} item
 * @returns {"settings-ops"|"product-decision"|"local-run"|"policy-guardrail"|"held-pr"|"soak-gate"|"other"}
 */
export function classifyHumanItem(item) {
  if (isPullRequestItem(item)) return "held-pr";

  const title = typeof item?.title === "string" ? item.title : "";
  const titleMatch = matchBucket(title);
  if (titleMatch) return titleMatch;

  const body = typeof item?.body === "string" ? item.body : "";
  const labels = normalizeLabels(item?.labels).join(" ");
  const bodyMatch = matchBucket(`${body}\n${labels}`);
  if (bodyMatch) return bodyMatch;

  return "other";
}

function tryParseJsonObject(line) {
  try {
    const parsed = JSON.parse(line);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Pure: parses newline-delimited JSON rows, skipping blank or malformed lines.
 * @param {string} text
 * @returns {object[]}
 */
export function parseStaleJsonl(text) {
  if (typeof text !== "string" || text.trim().length === 0) return [];
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parsed = tryParseJsonObject(trimmed);
    if (parsed) rows.push(parsed);
  }
  return rows;
}

/**
 * Pure: extracts `Map<issueNumber, days_stale>` from the latest `detected_at`
 * batch in `stale-human-blocked.jsonl`, enforcing the same freshness window as
 * `scripts/stale-human-blocked-latest.mjs` (`classifyLatestBatch`).
 *
 * Returns an empty map if the newest batch is stale (>9 days old), contains
 * only a clean-pass marker (`pass: true` with no `issue`), or is missing/empty.
 *
 * @param {unknown} rows
 * @param {{ nowMs?: number, toleranceDays?: number }} [opts]
 * @returns {Map<number, number>}
 */
export function extractLatestStaleAges(
  rows,
  { nowMs = Date.now(), toleranceDays = DEFAULT_TOLERANCE_DAYS } = {}
) {
  const ages = new Map();
  if (!Array.isArray(rows) || rows.length === 0) return ages;

  const candidateIssues = [
    ...new Set(rows.map((row) => row?.issue).filter((n) => typeof n === "number")),
  ];
  const verdict = classifyLatestBatch({
    rows,
    openIssues: candidateIssues,
    nowMs,
    toleranceDays,
  });
  if (!verdict.usable) return ages;

  for (const row of verdict.ordered) {
    if (typeof row.issue === "number" && Number.isFinite(row.days_stale)) {
      ages.set(row.issue, Math.max(0, Math.floor(row.days_stale)));
    }
  }

  return ages;
}

/** Collapses whitespace, strips light markdown wrappers, and caps length. */
function cleanOneLine(text, maxLen = 120) {
  const cleaned = String(text ?? "")
    .replace(/\r?\n+/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`]+/g, "")
    .replace(/\|/g, "/")
    .replace(/\s+/g, " ")
    .trim();

  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

/**
 * Pure: derives a concise single-line ask for an issue or PR.
 * @param {{ title?: string, body?: string }} item
 * @returns {string}
 */
export function extractOneLineAsk(item) {
  const body = typeof item?.body === "string" ? item.body : "";
  const lines = body.split(/\r?\n/);

  for (const line of lines) {
    const match = line.match(EXPLICIT_ASK_RE);
    if (match) {
      const cleaned = cleanOneLine(match[1]);
      if (cleaned) return cleaned;
    }
  }

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("#")) continue;
    if (METADATA_LINE_RE.test(trimmed)) continue;
    const cleaned = cleanOneLine(trimmed.replace(/^[-*]\s+/, ""));
    if (cleaned) return cleaned;
  }

  return cleanOneLine(item?.title ?? "");
}

/**
 * Resolves a caller-provided stale-age source (`Map`, plain object, or JSONL
 * rows) into a `Map<number, number>`.
 */
function toStaleAgeMap(staleRows, staleAges, nowMs) {
  if (staleAges instanceof Map) return staleAges;
  if (staleAges && typeof staleAges === "object") {
    const map = new Map();
    for (const [k, v] of Object.entries(staleAges)) {
      const num = Number(k);
      if (Number.isFinite(num) && Number.isFinite(v)) map.set(num, Math.max(0, Math.floor(v)));
    }
    return map;
  }
  return extractLatestStaleAges(staleRows, { nowMs });
}

/**
 * Deterministic oldest-first strict weak order that NEVER reads `updatedAt`.
 *
 * 1. Known `daysStale` descending (oldest untouched first); unknown (`null`) last.
 * 2. Immutable `createdAt` ascending; known `createdAt` before missing/unparseable.
 * 3. Issue/PR `number` ascending.
 */
function compareTriageItems(a, b) {
  const aKnown = a.daysStale !== null;
  const bKnown = b.daysStale !== null;
  if (aKnown && bKnown && a.daysStale !== b.daysStale) {
    return b.daysStale - a.daysStale;
  }
  if (aKnown !== bKnown) return aKnown ? -1 : 1;

  const aCreated = Date.parse(a.createdAt ?? "");
  const bCreated = Date.parse(b.createdAt ?? "");
  const aHasCreated = Number.isFinite(aCreated);
  const bHasCreated = Number.isFinite(bCreated);
  if (aHasCreated && bHasCreated && aCreated !== bCreated) {
    return aCreated - bCreated;
  }
  if (aHasCreated !== bHasCreated) return aHasCreated ? -1 : 1;

  return (a.number ?? 0) - (b.number ?? 0);
}

/**
 * Pure: groups open `ready-for-human` issues and `needs-review` PRs into
 * canonical buckets, merging `days_stale` ages from `stale-human-blocked.jsonl`
 * and sorting oldest-first without ever reading `updatedAt`.
 *
 * @param {{
 *   issues?: object[],
 *   prs?: object[],
 *   staleRows?: object[] | null,
 *   staleAges?: Map<number, number> | Record<string, number> | null,
 *   nowMs?: number,
 * }} input
 */
export function groupHumanBacklog({
  issues = [],
  prs = [],
  staleRows = null,
  staleAges = null,
  nowMs = Date.now(),
}) {
  const ageMap = toStaleAgeMap(staleRows, staleAges, nowMs);
  const seen = new Set();
  const bucketMap = new Map(BUCKETS.map(({ key, label }) => [key, { key, label, items: [] }]));

  const normalizedInputs = [
    ...(issues ?? []).map((item) => ({
      ...item,
      kind: isPullRequestItem(item) ? "pr" : "issue",
    })),
    ...(prs ?? []).map((item) => ({
      ...item,
      kind: "pr",
    })),
  ];

  for (const raw of normalizedInputs) {
    if (typeof raw?.number !== "number") continue;
    const dedupeKey = `${raw.kind}:${raw.number}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const bucket = classifyHumanItem(raw);
    const daysStale = ageMap.has(raw.number) ? ageMap.get(raw.number) : null;
    const entry = {
      number: raw.number,
      kind: raw.kind,
      title: typeof raw.title === "string" ? raw.title : "",
      url: typeof raw.url === "string" ? raw.url : (raw.html_url ?? null),
      labels: normalizeLabels(raw.labels),
      createdAt: raw.createdAt ?? raw.created_at ?? null,
      bucket,
      daysStale,
      ask: extractOneLineAsk(raw),
    };

    bucketMap.get(bucket).items.push(entry);
  }

  const buckets = [];
  const counts = {};
  let total = 0;

  for (const { key } of BUCKETS) {
    const group = bucketMap.get(key);
    group.items.sort(compareTriageItems);
    counts[key] = group.items.length;
    total += group.items.length;
    buckets.push(group);
  }

  return { total, counts, buckets };
}

/**
 * Pure: renders a grouped human backlog into crisp Markdown with a 1-line ask
 * per item. Empty buckets are omitted so the digest stays scannable.
 *
 * @param {ReturnType<typeof groupHumanBacklog>} grouped
 * @param {{ generatedAt?: string }} [opts]
 * @returns {string}
 */
export function renderHumanTriageDigest(grouped, { generatedAt } = {}) {
  const data = Array.isArray(grouped?.buckets) ? grouped : groupHumanBacklog(grouped ?? {});
  const allItems = data.buckets.flatMap((b) => b.items);
  const issueCount = allItems.filter((i) => i.kind === "issue").length;
  const prCount = allItems.filter((i) => i.kind === "pr").length;

  const lines = ["# Human Triage Digest"];
  if (generatedAt) {
    lines.push("", `Generated: ${generatedAt}`);
  }

  if (data.total === 0) {
    lines.push("", "No open `ready-for-human` issues or `needs-review` PRs.", "");
    return lines.join("\n");
  }

  lines.push(
    "",
    `Total: **${data.total}** item(s) (${issueCount} issue(s), ${prCount} PR(s)). Sorted oldest-first by \`stale-human-blocked.jsonl\` age (never \`updatedAt\`).`
  );

  for (const bucket of data.buckets) {
    if (bucket.items.length === 0) continue;
    lines.push("", `## ${bucket.label} (${bucket.items.length})`, "");
    for (const item of bucket.items) {
      const ref = item.url ? `[#${item.number}](${item.url})` : `#${item.number}`;
      const age = item.daysStale !== null ? `${item.daysStale}d stale` : "age unknown";
      const kindTag = item.kind === "pr" ? "PR" : "issue";
      const normalizedTitle = cleanOneLine(item.title);
      const askSuffix = item.ask && item.ask !== normalizedTitle ? ` — ${item.ask}` : "";
      lines.push(`- ${ref} (${kindTag}, ${age}) — **${item.title}**${askSuffix}`);
    }
  }

  lines.push("");
  return lines.join("\n");
}

/* ── CLI helpers (REST-only `gh api`, no GraphQL) ─────────────────────────── */

function parseJsonLines(output) {
  return output
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line));
}

function fetchOpenItemsByLabel(label) {
  const items = [];
  const encodedLabel = encodeURIComponent(label);
  for (let page = 1; ; page += 1) {
    // Explicit page=N paging instead of `--paginate`: the Claude Code Remote
    // proxy rejects Link-header pagination with HTTP 403.
    const output = execFileSync(
      "gh",
      [
        "api",
        "-X",
        "GET",
        `repos/{owner}/{repo}/issues?state=open&labels=${encodedLabel}&per_page=100&page=${page}`,
        "--jq",
        ".[] | {number: .number, title: .title, body: .body, url: .html_url, labels: [.labels[].name], createdAt: .created_at, isPullRequest: (.pull_request != null)}",
      ],
      { encoding: "utf-8" }
    );
    const batch = parseJsonLines(output);
    items.push(...batch);
    if (batch.length < 100) break;
  }
  return items;
}

/**
 * Pure: parses CLI arguments, validating `--update-issue` strictly.
 * @param {string[]} argv
 */
export function parseCliArgs(argv) {
  const getValue = (flag) => {
    const idx = argv.indexOf(flag);
    return idx === -1 ? undefined : argv[idx + 1];
  };

  let updateIssue;
  const updateIdx = argv.indexOf("--update-issue");
  if (updateIdx !== -1) {
    const raw = argv[updateIdx + 1];
    if (!raw || raw.startsWith("-") || !/^[1-9]\d*$/.test(raw)) {
      throw new Error(
        `--update-issue requires a positive integer issue number, got ${JSON.stringify(raw)}`
      );
    }
    updateIssue = raw;
  }

  return {
    json: argv.includes("--json"),
    markdown: argv.includes("--markdown"),
    staleFile: getValue("--stale-file") ?? DEFAULT_STALE_FILE,
    updateIssue,
  };
}

function run() {
  const opts = parseCliArgs(process.argv.slice(2));
  const rawHuman = fetchOpenItemsByLabel("ready-for-human");
  const rawReview = fetchOpenItemsByLabel("needs-review");

  const issues = rawHuman.filter((item) => !item.isPullRequest);
  const prs = rawReview.filter((item) => item.isPullRequest);

  let staleRows = null;
  if (opts.staleFile && existsSync(opts.staleFile)) {
    staleRows = parseStaleJsonl(readFileSync(opts.staleFile, "utf-8"));
  }

  const grouped = groupHumanBacklog({ issues, prs, staleRows });
  const generatedAt = new Date().toISOString().slice(0, 10);
  const markdown = renderHumanTriageDigest(grouped, { generatedAt });

  if (opts.updateIssue !== undefined) {
    execFileSync(
      "gh",
      ["api", "-X", "PATCH", `repos/{owner}/{repo}/issues/${opts.updateIssue}`, "-F", "body=@-"],
      { input: markdown, encoding: "utf-8", stdio: ["pipe", "ignore", "inherit"] }
    );
  }

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(grouped, null, 2)}\n`);
  } else {
    process.stdout.write(markdown);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    run();
  } catch (err) {
    process.stderr.write(`[human-triage-digest] Error: ${err.message}\n`);
    process.exit(1);
  }
}
