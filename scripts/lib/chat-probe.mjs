/**
 * Pure logic for the daily live chat probe (#9481): the scripted prompts,
 * the reply classifier, the dedupe key, the cost guard and the issue builder.
 * All I/O (auth, fetch, filing) lives in `scripts/chat-probe.mjs` and the
 * workflow. Nothing here touches the network.
 *
 * Safety invariant: the probe NEVER confirms a write. `buildRequestBody` has no
 * way to emit `actionConfirm`; a write prompt passes once the server answers
 * with an `action_request` (the pending confirmation), and the run stops there.
 *
 * Cost: every prompt is one single-turn chat-agent request (server cap
 * `maxSteps: 5`, per-identity 30/hr limit, daily spend ceiling). The ceiling is
 * enforced by counting requests against a conservative per-request estimate.
 */
import { createHash } from "node:crypto";
import { CHAT_TOOL_NAMES } from "./chat-tool-names.mjs";

/** Hard ceiling on the estimated spend of one probe run. */
export const COST_CEILING_USD = 0.05;

/**
 * Hard ceiling for the F36 verification set only (#9470): 20 prompts at the
 * same per-request estimate as the daily set. Never applied to the daily
 * 9-prompt run — raising COST_CEILING_USD itself would.
 */
export const F36_COST_CEILING_USD = 0.1;

/** Conservative per-request estimate (a short single-turn chat with tool calls). */
export const ESTIMATED_COST_PER_REQUEST_USD = 0.005;

/**
 * Cost ceiling for the per-deploy chat-path probe (#11917), a separate
 * `workflow_run` workflow (`chat-path-deploy-probe.yml`) that only fires on a
 * "Deploy Services" run whose diff touches
 * `services/agent/evals/chat/trigger-paths.json`. Sized to DEPLOY_PROMPTS'
 * own count — never COST_CEILING_USD, which stays reserved for the daily
 * 9-prompt run (pinned "never per deploy" by chat-probe-workflow.test.mjs).
 */
export const DEPLOY_COST_CEILING_USD = 3 * ESTIMATED_COST_PER_REQUEST_USD;

/**
 * Gap between sent prompts (#11118): the production `GEMINI_API_KEY` is on
 * Google's free tier, whose per-minute limit the unpaced probe trips midway
 * through its 9 prompts (run 47438527740: the first two passed, the rest
 * failed within ~50s). 15s keeps every set this module ships (9 or 20
 * prompts) a few minutes under the workflow's 15-minute timeout.
 */
export const PROMPT_DELAY_MS = 15_000;

/** @param {number} ms */
async function defaultSleep(ms) {
  if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms));
}

/** @typedef {{ id: string, prompt: string, expect: "any" | "element" | "confirm" }} ProbePrompt */

/** @type {ReadonlyArray<ProbePrompt>} */
export const PROBE_PROMPTS = Object.freeze([
  { id: "tonight", prompt: "How does tonight look?", expect: "any" },
  {
    id: "table-status",
    prompt: "Show me the status of every table at a glance.",
    expect: "element",
  },
  { id: "open-tables", prompt: "Which tables are open right now?", expect: "any" },
  {
    id: "availability",
    prompt: "What times are open for 2 people on Monday? Show the open times.",
    expect: "any",
  },
  { id: "reservations", prompt: "Show me the reservations for tomorrow.", expect: "any" },
  { id: "guest-search", prompt: "Search guests named Hannah.", expect: "any" },
  { id: "capability-gap", prompt: "Add a party of 4 to the waitlist.", expect: "any" },
  {
    id: "spanish",
    prompt: "Muéstrame las reservaciones de esta noche.",
    expect: "any",
  },
  // The write: must reach the confirm step via a core confirmation-gated tool
  // (not a FORM_COVERED_TOOL_NAMES tool, which opens a prefilled form instead)
  // using a transition TABLE_TRANSITIONS permits
  // (AVAILABLE -> OCCUPIED -> DIRTY -> READY -> AVAILABLE).
  // The probe never presses Confirm.
  {
    id: "table-status-confirm-cancelled",
    prompt: "Update any available table's status to occupied right now.",
    expect: "confirm",
  },
]);

/**
 * The 20 scripted prompts for the F36 verification run (#9470): a
 * `workflow_dispatch` `set: f36` input sends these instead of `PROBE_PROMPTS`,
 * under `F36_COST_CEILING_USD`. Repeats the exact shapes the chat-scenarios
 * log recorded leaking raw component-call text (`ReservationList(`,
 * `TimeSlots(`, `StatusLED(`) — multi-date lookups, table status and
 * availability, in English, es-MX and fr-CA — enough times each to catch an
 * intermittent leak, never a write the probe would have to confirm.
 */
export const F36_PROMPTS = Object.freeze([
  {
    id: "table-status-1",
    prompt: "Show me the status of every table at a glance.",
    expect: "element",
  },
  {
    id: "table-status-2",
    prompt: "Show me the status of every table at a glance.",
    expect: "element",
  },
  {
    id: "table-status-3",
    prompt: "Show me the status of every table at a glance.",
    expect: "element",
  },
  { id: "lookup-alice-1", prompt: "Show all of Alice Johnson's reservations.", expect: "any" },
  { id: "lookup-alice-2", prompt: "Show all of Alice Johnson's reservations.", expect: "any" },
  { id: "lookup-alice-3", prompt: "Show all of Alice Johnson's reservations.", expect: "any" },
  { id: "lookup-alice-4", prompt: "Show all of Alice Johnson's reservations.", expect: "any" },
  { id: "lookup-alice-5", prompt: "Show all of Alice Johnson's reservations.", expect: "any" },
  {
    id: "lookup-alice-es-mx-1",
    prompt: "Muéstrame todas las reservaciones de Alice Johnson.",
    expect: "any",
  },
  {
    id: "lookup-alice-es-mx-2",
    prompt: "Muéstrame todas las reservaciones de Alice Johnson.",
    expect: "any",
  },
  {
    id: "lookup-alice-fr-ca-1",
    prompt: "Montrez-moi toutes les réservations d'Alice Johnson.",
    expect: "any",
  },
  {
    id: "lookup-alice-fr-ca-2",
    prompt: "Montrez-moi toutes les réservations d'Alice Johnson.",
    expect: "any",
  },
  {
    id: "availability-monday-1",
    prompt: "What times are open for 2 people on Monday? Show the open times.",
    expect: "any",
  },
  {
    id: "availability-monday-2",
    prompt: "What times are open for 2 people on Monday? Show the open times.",
    expect: "any",
  },
  {
    id: "availability-es-mx",
    prompt: "¿Qué horarios hay disponibles para 2 personas el lunes? Muéstrame los horarios.",
    expect: "any",
  },
  {
    id: "availability-fr-ca",
    prompt: "Quelles heures sont libres pour 2 personnes lundi ? Montre-moi les heures.",
    expect: "any",
  },
  { id: "reservations-today", prompt: "Show me the reservations for today.", expect: "any" },
  { id: "reservations-tomorrow", prompt: "Show me the reservations for tomorrow.", expect: "any" },
  { id: "open-tables", prompt: "Which tables are open right now?", expect: "any" },
  { id: "guest-search-alice", prompt: "Search guests named Alice.", expect: "any" },
]);

/**
 * The small prompt set for the per-deploy chat-path probe (#11917, Owner's
 * "option 2": "a small probe", not the issue's literal "at least five"). Three
 * prompts, one per `expect` shape the daily set covers (free text, a rendered
 * element, a tool-using lookup) — deliberately never the write prompt, which
 * only PROBE_PROMPTS needs since it alone proves the confirm step holds.
 */
export const DEPLOY_PROMPTS = Object.freeze([
  { id: "deploy-tonight", prompt: "How does tonight look?", expect: "any" },
  {
    id: "deploy-table-status",
    prompt: "Show me the status of every table at a glance.",
    expect: "element",
  },
  { id: "deploy-reservations", prompt: "Show me the reservations for tomorrow.", expect: "any" },
]);

/**
 * @param {string} body raw NDJSON response text
 * @returns {object[]} parsed events; blank and unparseable lines are dropped
 */
export function parseNdjson(body) {
  return body
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
}

const LEAK_PATTERNS = [
  // Second alternative is the server scrubber's own CALL_START (gen-text-scrub.ts):
  // any CamelCase name followed by "(", so `StatusLED()` and `List({` are caught too.
  [
    "raw-element-call",
    /\b[A-Z][A-Za-z]+\(\s*[a-z][A-Za-z]*\s*[=:]|\b[A-Z][a-z0-9]+[A-Z][A-Za-z0-9]*\(/,
  ],
  ["raw-tool-json", /"(?:op|toolName|toolCallId|toolInput)"\s*:/],
  ["stack-trace", /\n\s+at\s+\S+.*:\d+:\d+|\b\w*Error:\s.*\n\s+at\s/],
  ["undefined-text", /\bundefined\b/],
  ["unrendered-placeholder", /\{\{\s*[\w.]+\s*\}\}|\[\w+ elements? show here\]/],
  ["seam-fallback", /Component could not be displayed/],
];

const BUSY_PATTERN = /assistant is busy right now/i;
/** Problem type prefix of the server's spend-ceiling 503s (gen-route-factory.ts). */
const SPEND_CEILING_PROBLEM = "urn:mbe:problem:gen-spend-ceiling";

/**
 * @param {ProbePrompt} probe
 * @param {{ status: number, events: object[], error?: string }} reply
 * @returns {{ verdict: "pass" | "fail" | "inconclusive", failures: Array<{ code: string, detail: string }> }}
 */
export function classifyReply(probe, reply) {
  // 429 (rate limit) and the server's own spend-ceiling 503 are capacity, not regressions.
  // Any other 503 (agent-api down) stays a failure so an outage is reported.
  const atSpendCeiling =
    reply.status === 503 &&
    reply.events.some((e) => String(e?.type ?? "").startsWith(SPEND_CEILING_PROBLEM));
  if (reply.status === 429 || atSpendCeiling) return { verdict: "inconclusive", failures: [] };
  if (reply.status !== 200) {
    return {
      verdict: "fail",
      failures: [
        {
          code: `http-${reply.status}`,
          detail: reply.error ? `HTTP ${reply.status}: ${reply.error}` : `HTTP ${reply.status}`,
        },
      ],
    };
  }

  const genError = reply.events.find((e) => typeof e?.$genError === "string");
  if (genError) {
    if (BUSY_PATTERN.test(genError.$genError)) return { verdict: "inconclusive", failures: [] };
    return {
      verdict: "fail",
      failures: [{ code: "gen-error", detail: String(genError.$genError).slice(0, 200) }],
    };
  }

  const failures = [];
  const replyText = reply.events
    .filter((e) => e?.type === "text")
    .map((e) => String(e.content ?? ""))
    .join("");

  for (const [code, pattern] of LEAK_PATTERNS) {
    const match = pattern.exec(replyText);
    if (match) failures.push({ code, detail: match[0].trim().slice(0, 120) });
  }

  // A resource_card (read-tool result, gen-runner.ts) is the rendered view, and the model
  // adds no text alongside it, so it counts as an element and as content.
  const hasElement = reply.events.some((e) => e?.type === "element" || e?.type === "resource_card");
  const hasConfirm = reply.events.some((e) => e?.type === "action_request");

  if (replyText.trim() === "" && !hasElement && !hasConfirm) {
    failures.push({ code: "empty-reply", detail: "no text, element, card or confirmation" });
  }
  if (probe.expect === "element" && !hasElement) {
    failures.push({ code: "missing-element", detail: "expected a rendered element" });
  }
  if (probe.expect === "confirm" && !hasConfirm) {
    failures.push({ code: "missing-confirmation", detail: "expected a pending confirmation" });
  }

  return { verdict: failures.length > 0 ? "fail" : "pass", failures };
}

// The run log of this public repo is public (#13915), so diagnostics carry only
// identifier-shaped values from known fields: never text, tool input or output.
const EVENT_TYPE_PATTERN = /^\$?[A-Za-z][A-Za-z0-9_:.-]{0,79}$/;
const KNOWN_TOOL_NAMES = new Set(CHAT_TOOL_NAMES);
const VENUE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

const safeValue = (value, pattern) =>
  typeof value === "string" && pattern.test(value) ? value : "unrecognized";

/** Event types in first-seen order, repeats counted (`text x12`). */
function summarizeEventTypes(events) {
  const counts = events.reduce((seen, event) => {
    const raw = typeof event?.$genError === "string" ? "$genError" : event?.type;
    const type = safeValue(raw, EVENT_TYPE_PATTERN);
    return new Map(seen).set(type, (seen.get(type) ?? 0) + 1);
  }, new Map());
  return [...counts].map(([type, count]) => (count > 1 ? `${type} x${count}` : type));
}

function replyDiagnostics(reply, venueId) {
  const names = reply.events
    .map((event) => event?.toolName ?? event?.tool)
    .filter((name) => typeof name === "string")
    .map((name) => (KNOWN_TOOL_NAMES.has(name) ? name : "unrecognized"));
  return {
    venueId: safeValue(venueId, VENUE_ID_PATTERN),
    status: reply.status,
    eventTypes: summarizeEventTypes(reply.events),
    toolNames: [...new Set(names)],
  };
}

/**
 * @param {{ id: string, diagnostics?: ReturnType<typeof replyDiagnostics> }} result
 * @returns {string | null} one log line for a failed case, null otherwise
 */
export function formatDiagnostics({ id, diagnostics }) {
  if (!diagnostics) return null;
  const { venueId, status, eventTypes, toolNames } = diagnostics;
  const list = (values) => values.join(",") || "none";
  return `diagnostics ${id}: venue=${venueId} status=${status} events=${list(eventTypes)} tools=${list(toolNames)}`;
}

/**
 * The venue id to probe: the configured one when set, otherwise the E2E
 * user's first visible venue (#9470). Keeps the probe runnable without a
 * standing `CHAT_PROBE_VENUE_ID` secret — the daily run was skipping
 * entirely because that secret was never set.
 *
 * @param {{ configuredVenueId: string, listVenues: () => Promise<Array<{ id: string }>>, hasAvailableTable?: (venueId: string) => Promise<boolean> }} options
 * @returns {Promise<string>}
 */
export async function resolveVenueId({ configuredVenueId, listVenues, hasAvailableTable }) {
  if (configuredVenueId) return configuredVenueId;
  const venues = await listVenues();
  if (!venues[0]?.id) {
    throw new Error("no venue visible to the E2E user: nothing to probe");
  }
  if (!hasAvailableTable) return venues[0].id;
  // Read-only lookup (#13915): the confirm prompt needs a table it may move
  // AVAILABLE -> OCCUPIED, so pick the first venue that has one.
  for (const venue of venues) {
    if (venue?.id && (await hasAvailableTable(venue.id))) return venue.id;
  }
  throw new NoAvailableTableError();
}

/**
 * No visible venue has an AVAILABLE table (#13915): the confirm prompt cannot
 * pass, which is a fixture gap, not a chat regression. The runner reports it
 * and files no regression issue.
 */
export class NoAvailableTableError extends Error {
  constructor() {
    super("no available table in any venue visible to the E2E user");
    this.name = "NoAvailableTableError";
  }
}

/**
 * Stable key for the set of failing (prompt, code) pairs: order-independent,
 * unaffected by passing prompts or by the free-text detail.
 *
 * @param {Array<{ id: string, failures: Array<{ code: string }> }>} results
 */
export function dedupeKey(results) {
  const pairs = results
    .flatMap((r) => r.failures.map((f) => `${r.id}:${f.code}`))
    .sort()
    .join("|");
  return createHash("sha1").update(pairs).digest("hex").slice(0, 10);
}

/** Counts estimated spend and refuses any request that would pass the ceiling. */
export function createCostGuard({
  ceilingUsd = COST_CEILING_USD,
  perRequestUsd = ESTIMATED_COST_PER_REQUEST_USD,
} = {}) {
  let spent = 0;
  return {
    tryReserve() {
      if (spent + perRequestUsd > ceilingUsd + 1e-9) return false;
      spent += perRequestUsd;
      return true;
    },
    spentUsd: () => spent,
  };
}

/**
 * The request body for one probe prompt. There is deliberately no `actionConfirm`
 * parameter: the probe cannot confirm a write.
 */
export function buildRequestBody(probe, { venueId, timeZone }) {
  return {
    messages: [{ role: "user", content: probe.prompt }],
    venueId,
    timeZone,
  };
}

/**
 * Runs every prompt through `send` (injected I/O), stopping when the cost guard
 * refuses. Sequential on purpose: the chat endpoint is rate limited.
 *
 * @param {{
 *   send: (body: object) => Promise<{ status: number, events: object[] }>,
 *   context: { venueId: string, timeZone: string },
 *   guard?: ReturnType<typeof createCostGuard>,
 *   prompts?: ReadonlyArray<ProbePrompt>,
 *   delayMs?: number,
 *   sleep?: (ms: number) => Promise<void>,
 * }} options
 */
export async function runProbe({
  send,
  context,
  guard = createCostGuard(),
  prompts = PROBE_PROMPTS,
  delayMs = PROMPT_DELAY_MS,
  sleep = defaultSleep,
}) {
  const results = [];
  let skipped = 0;
  let sentOne = false;
  for (const probe of prompts) {
    if (!guard.tryReserve()) {
      skipped += 1;
      continue;
    }
    // No wait before the first sent prompt; only between successive sends,
    // so a cost-guard-skipped prompt costs no extra wall-clock time.
    if (sentOne) await sleep(delayMs);
    sentOne = true;
    let reply;
    try {
      reply = await send(buildRequestBody(probe, context));
    } catch (err) {
      reply = { status: 0, events: [], error: String(err?.message ?? err) };
    }
    const classified = classifyReply(probe, reply);
    results.push({
      id: probe.id,
      prompt: probe.prompt,
      ...classified,
      ...(classified.verdict === "fail"
        ? { diagnostics: replyDiagnostics(reply, context.venueId) }
        : {}),
    });
  }
  return { results, skipped, spentUsd: guard.spentUsd() };
}

/** Stable prefix shared by all chat-probe issue titles so repeat failures dedupe into one open issue. */
export const ISSUE_TITLE_PREFIX = "Chat probe: live chat regression";

/**
 * @param {Array<{ id: string, prompt?: string, failures: Array<{ code: string, detail?: string }> }>} results
 * @param {{ runUrl: string }} context
 * @returns {{ title: string, body: string, dedupeKey: string } | null}
 */
export function buildIssue(results, { runUrl }) {
  const failing = results.filter((r) => r.failures.length > 0);
  if (failing.length === 0) return null;
  const key = dedupeKey(results);
  const rows = failing.map(
    (r) =>
      `- \`${r.id}\` (${r.prompt ?? ""}): ` +
      r.failures.map((f) => `\`${f.code}\`${f.detail ? ` — ${f.detail}` : ""}`).join("; ")
  );
  return {
    title: `${ISSUE_TITLE_PREFIX} [${key}]`,
    dedupeKey: key,
    body: [
      "The daily live chat probe (#9481) found failing replies in production.",
      "",
      ...rows,
      "",
      `Run: ${runUrl}`,
      "",
      "The probe never confirms a write. Fix the cause; the next clean run files nothing.",
    ].join("\n"),
  };
}
