/**
 * collect-shipped-features.mjs — pure core of the "shipped by the factory"
 * snapshot generator (#6900, feature shipped-stories).
 *
 * Walks proposal -> closed `tracking` issue -> child issues -> merged PRs and
 * derives the snapshot shape defined by `apps/marketing/src/data/shipped-features.ts`.
 * No network and no filesystem here; the `gh` I/O wrapper is a separate issue.
 * Every input is an untrusted REST payload, so malformed entries are ignored
 * rather than thrown on. Node builtins and sibling modules only
 * (scripts/check-workflow-deps.mjs).
 */

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { extractClosedIssue } from "./collect-queue-telemetry-from-github.mjs";
import { decodeHtmlEntities } from "./lib/decode-html-entities.mjs";

const TASK_LINE_RE = /^\s*[-*]\s+\[[ xX]\]\s+#(\d+)\b/;
const PROPOSAL_RE = /\bproposal(?:\s+issue)?\s+#(\d+)/i;

const HOSPITALITY_PREFIX = "apps/hospitality/src/";
/** Hospitality feature directory (under components/) -> staff route. Unlisted directories stay unlinked. */
const HOSPITALITY_DIR_ROUTES = {
  availability: "availability",
  "booking-widget": "booking-widget",
  crm: "guests",
  dashboard: "dashboard",
  "floor-plan": "floor-plans",
  menus: "menus",
  reservations: "reservations",
  timeline: "timeline",
  "venue-profile": "profile",
  waitlist: "waitlist",
};
/** Hospitality page module (pages/<Name>.tsx) -> staff route. */
const HOSPITALITY_PAGE_ROUTES = {
  AdminPage: "admin",
  AvailabilityPage: "availability",
  BookingWidgetDemoPage: "booking-widget",
  BriefingPage: "briefing",
  ChatPage: "chat",
  FloorPlanEditorPage: "floor-plans",
  FloorPlansPage: "floor-plans",
  GuestsPage: "guests",
  MenusPage: "menus",
  ProfilePage: "profile",
  ReservationsPage: "reservations",
  SettingsPage: "settings",
  TimelinePage: "timeline",
  WaitlistPage: "waitlist",
};
export const HOSPITALITY_ROUTES = [
  ...new Set([...Object.values(HOSPITALITY_DIR_ROUTES), ...Object.values(HOSPITALITY_PAGE_ROUTES)]),
].map((r) => `/hospitality/${r}`);

const kebab = (name) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1-$2")
    .toLowerCase();

/** Showcase component ids (non-"coming soon", non-example) declared in the rialto-web page registry. */
export function loadRialtoIds(
  registryPath = resolve(
    dirname(fileURLToPath(import.meta.url)),
    "../apps/rialto-web/src/data/page-registry.ts"
  )
) {
  const ids = new Set();
  for (const m of readFileSync(registryPath, "utf8").matchAll(/\{\s*id:\s*"([^"]+)"[^}]*\}/g)) {
    if (/category:\s*"Examples"/.test(m[0]) || /comingSoon/.test(m[0])) continue;
    ids.add(m[1]);
  }
  return ids;
}

function hospitalityRoute(p) {
  if (!p.startsWith(HOSPITALITY_PREFIX)) return null;
  const rest = p.slice(HOSPITALITY_PREFIX.length).split("/");
  let route;
  if (rest[0] === "components" && rest.length > 2) route = HOSPITALITY_DIR_ROUTES[rest[1]];
  else if (rest[0] === "pages" && rest.length === 2)
    route =
      HOSPITALITY_PAGE_ROUTES[rest[1].replace(/(\.[a-z]+)+$/, "").replace(/\.(test|a11y)$/, "")];
  return route ? `/hospitality/${route}` : null;
}

function rialtoRoute(p, ids) {
  let name = null;
  const lib = /^packages\/rialto\/src\/components\/([^/]+)\/./.exec(p);
  const page = /^apps\/rialto-web\/src\/pages\/[^/]+\/([A-Za-z0-9]+)Page\.tsx$/.exec(p);
  if (lib) name = lib[1];
  else if (page) name = page[1];
  const id = name ? kebab(name) : null;
  return id && ids.has(id) ? `/rialto/components/${id}` : null;
}

/**
 * Demo surfaces, in tie-break order. `route(path, ctx)` resolves a changed file
 * to a specific deep link or null; `root` is only used where the app root is
 * itself the honest destination (the marketing site).
 */
const SURFACES = [
  {
    matches: (p) => p.startsWith("apps/hospitality/"),
    route: (p) => hospitalityRoute(p),
  },
  {
    matches: (p) => p.startsWith("apps/rialto-web/") || p.startsWith("packages/rialto/"),
    route: (p, ctx) => rialtoRoute(p, ctx.rialtoIds()),
  },
  { matches: (p) => p.startsWith("apps/marketing/"), route: () => "/" },
];

const isObj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const isIssueNumber = (v) => Number.isInteger(v) && v > 0;
const toIso = (v) => {
  if (typeof v !== "string") return null;
  const ms = Date.parse(v);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
};

/** Child issue numbers from `- [ ] #N — title` lines, in order, de-duplicated. @param {unknown} body */
export function parseTaskList(body) {
  if (typeof body !== "string") return [];
  const seen = new Set();
  for (const line of body.split(/\r?\n/)) {
    const m = TASK_LINE_RE.exec(line);
    if (m) seen.add(Number(m[1]));
  }
  return [...seen];
}

/** Originating proposal issue number named in a tracking body, else null. @param {unknown} body */
export function extractProposalIssue(body) {
  if (typeof body !== "string") return null;
  const m = PROPOSAL_RE.exec(body);
  return m ? Number(m[1]) : null;
}

function cleanTitle(title) {
  return decodeHtmlEntities(String(title ?? ""))
    .replace(/^\s*\[Feature\]\s*/i, "")
    .replace(/:\s*tracking issue\s*$/i, "")
    .trim();
}

/** Title shown to visitors, without tracker wording. Slugs keep it: those URLs are published (#14220). */
function displayTitle(title) {
  return cleanTitle(title)
    .replace(/^(?:\[[^\]]+\]|tracking:)\s*/i, "")
    .replace(/\s*\(tracking\)$/i, "");
}

/**
 * An "[Ideation] Batch <date>" tracker groups unrelated proposals and a
 * "[Green Main]" tracker records an incident, so neither title names a feature a
 * visitor could recognise (#14210, #14220). Left out of the snapshot.
 */
function isInternalTracker(tracking) {
  return /^\s*\[(?:Ideation|Green Main)\]/i.test(decodeTitle(tracking.title));
}

function decodeTitle(title) {
  return decodeHtmlEntities(String(title ?? ""));
}

/** Deterministic kebab-case slug, suffixed with the issue number. @param {{number: number, title?: string}} issue */
export function slugFor(issue) {
  const base = cleanTitle(issue.title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base ? `${base}-${issue.number}` : String(issue.number);
}

/**
 * Site-relative deep link on the demo surface with the most changed files: the
 * route most changed files resolve to within it. Null when no route resolves
 * with confidence (an app root would imply more than it delivers).
 * @param {unknown} changedPaths
 * @param {{ rialtoIds?: Set<string> }} [opts] showcase ids; read from the rialto-web registry when omitted
 */
export function liveUrlFor(changedPaths, opts = {}) {
  if (!Array.isArray(changedPaths)) return null;
  let rialtoIds = opts.rialtoIds;
  const ctx = { rialtoIds: () => (rialtoIds ??= loadRialtoIds()) };
  const paths = changedPaths.filter((p) => typeof p === "string");
  let dominant = null;
  let bestCount = 0;
  for (const surface of SURFACES) {
    const count = paths.filter(surface.matches).length;
    if (count > bestCount) {
      dominant = surface;
      bestCount = count;
    }
  }
  if (!dominant) return null;
  const tally = new Map();
  for (const p of paths) {
    if (!dominant.matches(p)) continue;
    const url = dominant.route(p, ctx);
    if (url) tally.set(url, (tally.get(url) ?? 0) + 1);
  }
  let best = null;
  let top = 0;
  for (const [url, n] of tally) {
    if (n > top) {
      best = url;
      top = n;
    }
  }
  return best;
}

function derivePr(raw) {
  if (!isObj(raw) || !isIssueNumber(raw.number) || typeof raw.title !== "string") return null;
  const mergedAt = toIso(raw.merged_at);
  if (!mergedAt || typeof raw.merge_commit_sha !== "string") return null;
  return {
    number: raw.number,
    title: decodeTitle(raw.title),
    mergedAt,
    mergeCommit: raw.merge_commit_sha,
    reviewVerdict:
      raw.reviewVerdict === "pass" || raw.reviewVerdict === "flag" ? raw.reviewVerdict : null,
    ciGate: raw.ciGate === "success" || raw.ciGate === "failure" ? raw.ciGate : null,
    files: Array.isArray(raw.files) ? raw.files.filter((f) => typeof f === "string") : [],
  };
}

const HEADING_LINE_RE = /^#{1,6}(?:\s|$)/;
const HR_LINE_RE = /^(?:-{3,}|\*{3,}|_{3,})$/;
const LIST_ITEM_RE = /^ {0,3}[-*]\s+/;

/** True for a whole-line agent footer such as `_Generated by Claude Code_`. */
function isGeneratedByLine(trimmed) {
  const unwrapped = trimmed
    .replace(/^[*_]+/, "")
    .replace(/[*_]+$/, "")
    .trim();
  return /^Generated by\b/i.test(unwrapped);
}

function dropLeadingHeadings(block) {
  const lines = block.split("\n");
  let i = 0;
  while (i < lines.length && (lines[i].trim() === "" || HEADING_LINE_RE.test(lines[i].trim()))) {
    i += 1;
  }
  return lines.slice(i).join("\n").trim();
}

function isListBlock(block) {
  const first = block.split("\n").find((line) => line.trim() !== "");
  return first !== undefined && LIST_ITEM_RE.test(first);
}

/**
 * Meaningful proposal blocks: horizontal rules and agent footers removed,
 * ATX headings dropped so a heading glued to its paragraph still yields prose.
 * @param {string} body
 */
function proposalBlocks(body) {
  const kept = [];
  for (const line of body.replace(/\r\n?/g, "\n").split("\n")) {
    const trimmed = line.trim();
    if (HR_LINE_RE.test(trimmed) || isGeneratedByLine(trimmed)) continue;
    kept.push(line);
  }
  const blocks = [];
  for (const raw of kept.join("\n").split(/\n\s*\n/)) {
    const content = dropLeadingHeadings(raw);
    if (content) blocks.push(content);
  }
  return blocks;
}

/**
 * Opening excerpt of a proposal issue body. Null when nothing meaningful
 * remains after boilerplate is removed.
 * @param {unknown} body
 * @returns {string | null}
 */
export function proposalExcerpt(body) {
  if (typeof body !== "string") return null;
  const blocks = proposalBlocks(body);
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    if (!block) continue;
    if (!block.trimEnd().endsWith(":")) return block;
    const next = blocks[i + 1];
    if (typeof next === "string" && isListBlock(next)) return `${block}\n\n${next}`;
    return block;
  }
  return null;
}

function deriveFeature(tracking, childIssuesByNumber, prsByIssue, proposalsByNumber) {
  const childNumbers = parseTaskList(tracking.body);
  if (childNumbers.length === 0) return { skip: "noTaskList" };

  const children = [];
  const allFiles = [];
  for (const issue of childNumbers) {
    const child = childIssuesByNumber[issue];
    const rawPrs = prsByIssue[issue];
    const prs = (Array.isArray(rawPrs) ? rawPrs : [])
      .map(derivePr)
      .filter(Boolean)
      .sort((a, b) => Date.parse(a.mergedAt) - Date.parse(b.mergedAt) || a.number - b.number);
    if (prs.length === 0) continue;
    for (const p of prs) allFiles.push(...p.files);
    children.push({
      issue,
      title:
        isObj(child) && typeof child.title === "string" ? decodeTitle(child.title) : `#${issue}`,
      prs: prs.map(({ files: _files, ...pr }) => pr),
    });
  }
  if (children.length === 0) return { skip: "noMergedPrs" };

  const merged = children.flatMap((c) => c.prs.map((p) => Date.parse(p.mergedAt)));
  const firstMs = Math.min(...merged);
  const lastMs = Math.max(...merged);

  const proposalIssue = extractProposalIssue(tracking.body);
  const proposal = proposalIssue === null ? undefined : proposalsByNumber[proposalIssue];
  const proposedAt = isObj(proposal) ? toIso(proposal.created_at) : null;
  const startMs = Date.parse(
    proposedAt ?? toIso(tracking.created_at) ?? new Date(firstMs).toISOString()
  );

  return {
    feature: {
      slug: slugFor(tracking),
      title: displayTitle(tracking.title),
      trackingIssue: tracking.number,
      proposalIssue,
      proposalEvidence: isObj(proposal) ? proposalExcerpt(proposal.body) : null,
      proposedAt,
      firstMergedAt: new Date(firstMs).toISOString(),
      lastMergedAt: new Date(lastMs).toISOString(),
      wallClockHours: Math.round(((lastMs - startMs) / 3_600_000) * 10) / 10,
      liveUrl: liveUrlFor(allFiles),
      children,
    },
  };
}

/**
 * Derive the snapshot. Pure and deterministic: the same input (in any array
 * order) yields byte-identical JSON.
 *
 * @param {object} input
 * @param {Array<object>} input.trackingIssues - Closed `tracking` issues (REST).
 * @param {Record<number, object>} input.childIssuesByNumber
 * @param {Record<number, Array<object>>} input.prsByIssue - Merged-PR records per child issue,
 *   each `{ number, title, merged_at, merge_commit_sha, files?, reviewVerdict?, ciGate? }`.
 * @param {Record<number, object>} input.proposalsByNumber
 * @param {string} input.generatedAt
 * @returns {{ snapshot: {generatedAt: string, features: object[]}, skipped: {noTaskList: number, noMergedPrs: number} }}
 */
export function deriveShippedFeatures(input) {
  const src = isObj(input) ? input : {};
  const trackingIssues = Array.isArray(src.trackingIssues) ? src.trackingIssues : [];
  const childIssuesByNumber = isObj(src.childIssuesByNumber) ? src.childIssuesByNumber : {};
  const prsByIssue = isObj(src.prsByIssue) ? src.prsByIssue : {};
  const proposalsByNumber = isObj(src.proposalsByNumber) ? src.proposalsByNumber : {};

  const skipped = { noTaskList: 0, noMergedPrs: 0 };
  const features = [];
  for (const tracking of trackingIssues) {
    if (!isObj(tracking) || !isIssueNumber(tracking.number)) continue;
    if (isInternalTracker(tracking)) continue;
    const result = deriveFeature(tracking, childIssuesByNumber, prsByIssue, proposalsByNumber);
    if (result.skip) skipped[result.skip] += 1;
    else features.push(result.feature);
  }
  features.sort(
    (a, b) =>
      Date.parse(b.lastMergedAt) - Date.parse(a.lastMergedAt) || b.trackingIssue - a.trackingIssue
  );

  return {
    snapshot: { generatedAt: toIso(src.generatedAt) ?? new Date(0).toISOString(), features },
    skipped,
  };
}

// ---------------------------------------------------------------------------
// I/O layer (#6901). REST only via `gh api` — the GraphQL-backed `gh issue` /
// `gh pr` subcommands are blocked in Claude Code sessions (gotchas.md).
// The `gh` runner is injected: (args: string[]) => string (throws on failure).
// ---------------------------------------------------------------------------

const DEFAULT_OUT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../apps/marketing/src/data/shipped-features.json"
);
const VERDICT_RE = /\bverdict\b[^A-Za-z\n]{0,6}(pass|flag)\b/i;

/** Real runner: execFileSync("gh", args). Throws with gh's stderr on failure. */
export function defaultGh(args) {
  return execFileSync("gh", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
}

/** GET one REST path as parsed JSON. */
function ghJson(gh, path) {
  return JSON.parse(gh(["api", path]));
}

/** GET a paginated REST list, flattened across pages (`--paginate --slurp`). */
function ghList(gh, path) {
  const pages = JSON.parse(gh(["api", "--paginate", "--slurp", path]));
  return Array.isArray(pages) ? pages.flat() : [];
}

function ciGateFor(gh, sha) {
  const runs = ghJson(gh, `repos/{owner}/{repo}/commits/${sha}/check-runs?check_name=CI%20Gate`);
  const run = Array.isArray(runs?.check_runs) ? runs.check_runs[0] : undefined;
  let outcome = run?.conclusion ?? null;
  if (!outcome) {
    const statuses = ghList(gh, `repos/{owner}/{repo}/commits/${sha}/statuses`);
    outcome = statuses.find((s) => s?.context === "CI Gate")?.state ?? null;
  }
  if (outcome === "success") return "success";
  return outcome === "failure" || outcome === "error" ? "failure" : null;
}

function verdictFor(gh, prNumber) {
  const comments = ghList(gh, `repos/{owner}/{repo}/issues/${prNumber}/comments`);
  for (const c of [...comments].reverse()) {
    const m = VERDICT_RE.exec(typeof c?.body === "string" ? c.body : "");
    if (m) return m[1].toLowerCase();
  }
  return null;
}

function mergedPrRecord(gh, prNumber) {
  const pr = ghJson(gh, `repos/{owner}/{repo}/pulls/${prNumber}`);
  if (!pr?.merged_at) return null;
  const files = ghList(gh, `repos/{owner}/{repo}/pulls/${prNumber}/files`).map((f) => f?.filename);
  return {
    number: pr.number,
    title: pr.title,
    merged_at: pr.merged_at,
    merge_commit_sha: pr.merge_commit_sha,
    files,
    ciGate: typeof pr.head?.sha === "string" ? ciGateFor(gh, pr.head.sha) : null,
    reviewVerdict: verdictFor(gh, prNumber),
  };
}

/** Merged PRs that name `issue` with a closing keyword, found via the issue timeline. */
function mergedPrsClosing(gh, issue) {
  const events = ghList(gh, `repos/{owner}/{repo}/issues/${issue}/timeline`);
  const numbers = new Set();
  for (const e of events) {
    const src = e?.event === "cross-referenced" ? e.source?.issue : null;
    if (src?.pull_request && extractClosedIssue(src.body) === issue) numbers.add(src.number);
  }
  return [...numbers]
    .sort((a, b) => a - b)
    .map((n) => mergedPrRecord(gh, n))
    .filter(Boolean);
}

/** Gather everything `deriveShippedFeatures` needs. @param {(args: string[]) => string} gh */
export function gatherShippedFeatureInput(gh, { limit, skipTracking = new Set() } = {}) {
  let trackingIssues = ghList(
    gh,
    "repos/{owner}/{repo}/issues?labels=tracking&state=closed&per_page=100"
  )
    // Internal trackers are dropped by deriveShippedFeatures; skip their walk too.
    .filter((i) => i && !i.pull_request && !isInternalTracker(i))
    .sort((a, b) => b.number - a.number);
  // Closed trackers already in the snapshot are final; refetching their
  // children/PRs is what outgrew the 20 min job timeout.
  trackingIssues = trackingIssues.filter((i) => !skipTracking.has(i.number));
  if (limit !== undefined) trackingIssues = trackingIssues.slice(0, limit);

  const childIssuesByNumber = {};
  const prsByIssue = {};
  const proposalsByNumber = {};
  for (const tracking of trackingIssues) {
    for (const n of parseTaskList(tracking.body)) {
      if (childIssuesByNumber[n]) continue;
      childIssuesByNumber[n] = ghJson(gh, `repos/{owner}/{repo}/issues/${n}`);
      prsByIssue[n] = mergedPrsClosing(gh, n);
    }
    const p = extractProposalIssue(tracking.body);
    if (p !== null && !proposalsByNumber[p]) {
      proposalsByNumber[p] = ghJson(gh, `repos/{owner}/{repo}/issues/${p}`);
    }
  }
  return { trackingIssues, childIssuesByNumber, prsByIssue, proposalsByNumber };
}

/** @param {string[]} argv */
export function parseArgs(argv) {
  const opts = { out: DEFAULT_OUT, limit: undefined, dryRun: false, full: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--full") opts.full = true;
    else if (arg === "--out" && argv[i + 1]) opts.out = resolve(argv[++i]);
    else if (arg === "--limit" && /^[1-9]\d*$/.test(argv[i + 1] ?? ""))
      opts.limit = Number(argv[++i]);
    else throw new Error(`unknown or invalid argument: ${arg}`);
  }
  return opts;
}

function decodeExistingFeature(feature) {
  if (!isObj(feature)) return feature;
  const children = Array.isArray(feature.children)
    ? feature.children.map((child) => {
        if (!isObj(child)) return child;
        const prs = Array.isArray(child.prs)
          ? child.prs.map((pr) =>
              isObj(pr) && typeof pr.title === "string"
                ? { ...pr, title: decodeTitle(pr.title) }
                : pr
            )
          : child.prs;
        return {
          ...child,
          title: typeof child.title === "string" ? decodeTitle(child.title) : child.title,
          prs,
        };
      })
    : feature.children;
  return {
    ...feature,
    title: typeof feature.title === "string" ? decodeTitle(feature.title) : feature.title,
    children,
  };
}

/** Features of the snapshot at `path`; [] when missing or malformed (falls back to a full walk). */
function readExistingFeatures(read, path) {
  try {
    const features = JSON.parse(read(path, "utf8"))?.features;
    return Array.isArray(features)
      ? features.filter((f) => isIssueNumber(f?.trackingIssue)).map(decodeExistingFeature)
      : [];
  } catch {
    return [];
  }
}

/**
 * Run the CLI. Returns the exit code; never writes unless the whole gather and
 * derive succeeded, so a failed fetch cannot clobber a good snapshot.
 * generatedAt is the newest merge time (not "now") so reruns are byte-identical.
 */
export function runCli(
  argv,
  {
    gh = defaultGh,
    read = readFileSync,
    write = writeFileSync,
    log = console.log,
    err = console.error,
  } = {}
) {
  try {
    const opts = parseArgs(argv);
    const existing = opts.full ? [] : readExistingFeatures(read, opts.out);
    const skipTracking = new Set(existing.map((f) => f.trackingIssue));
    const input = gatherShippedFeatureInput(gh, { limit: opts.limit, skipTracking });
    const fresh = deriveShippedFeatures({ ...input, generatedAt: new Date(0).toISOString() });
    // Same ordering as deriveShippedFeatures so a merged run stays deterministic.
    const merged = [...fresh.snapshot.features, ...existing].sort(
      (a, b) =>
        Date.parse(b.lastMergedAt) - Date.parse(a.lastMergedAt) || b.trackingIssue - a.trackingIssue
    );
    const derived = { snapshot: { ...fresh.snapshot, features: merged }, skipped: fresh.skipped };
    const newest = derived.snapshot.features
      .map((f) => f.lastMergedAt)
      .sort()
      .at(-1);
    const snapshot = { ...derived.snapshot, generatedAt: newest ?? derived.snapshot.generatedAt };
    // A self-check that passes on no data is worse than none: an empty result
    // means the collector lost its inputs (#7348), not that nothing shipped.
    if (snapshot.features.length === 0) {
      throw new Error(
        "zero features collected; refusing to overwrite the snapshot with an empty one"
      );
    }
    const { skipped } = derived;
    const json = `${JSON.stringify(snapshot, null, 2)}\n`;
    if (opts.dryRun) log(json.trimEnd());
    else write(opts.out, json);
    log(
      `wrote ${snapshot.features.length} features, skipped ${skipped.noTaskList + skipped.noMergedPrs}${
        opts.dryRun ? " (dry run)" : ""
      }`
    );
    return 0;
  } catch (e) {
    err(
      `collect-shipped-features: failed, snapshot left untouched: ${e instanceof Error ? e.message : e}`
    );
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  process.exitCode = runCli(process.argv.slice(2));
}
