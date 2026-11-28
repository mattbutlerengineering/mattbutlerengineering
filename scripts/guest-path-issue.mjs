#!/usr/bin/env node
/**
 * scripts/guest-path-issue.mjs
 *
 * Files, comments on, or closes the issue for the synthetic guest booking-path
 * check (#10442), mirroring the `health-check` job's open/auto-close behavior.
 *
 * `decideGuestPathIssueActions()` is the pure decision: check JSON + open issues
 * in, a list of create / comment / close actions out. The dedupe key is
 * route + failure shape (e.g. `dates:http-401`), carried in a body marker, and
 * never a run id or SHA (#5084, #5236).
 *
 * Usage: node scripts/guest-path-issue.mjs <check-result.json>
 * A missing or unparseable result file is treated as a failed check, never a pass.
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const GUEST_PATH_LABEL = "auto-guest-path";
const UNKNOWN_KEY = "check:unknown";

export const keyMarker = (key) => `<!-- guest-path-key: ${key} -->`;

const SHAPES = [
  [/^HTTP (\d{3})\b/, (m) => `http-${m[1]}`],
  [/^timed out/, () => "timeout"],
  [/^empty body/, () => "empty-body"],
  [/^body is not JSON/, () => "not-json"],
  [/^body has no data array/, () => "no-data-array"],
  [/^no open date/, () => "no-open-date"],
];

/** "dates: HTTP 401" -> route `dates`, shape `http-401`, key `dates:http-401`. */
export function classifyFailure(failure) {
  const match = /^(dates|slots): (.+)$/s.exec(String(failure));
  if (!match)
    return { route: "check", shape: "unknown", reason: String(failure), key: UNKNOWN_KEY };
  const [, route, reason] = match;
  const shape = SHAPES.map(([re, make]) => {
    const m = re.exec(reason);
    return m ? make(m) : null;
  }).find(Boolean);
  const resolved = shape ?? "network-error";
  return { route, shape: resolved, reason, key: `${route}:${resolved}` };
}

const hasKey = (issue, key) => String(issue.body ?? "").includes(keyMarker(key));

function buildBody({ classified, result, now, runUrl }) {
  return [
    `## Guest booking path failing`,
    ``,
    `**Route:** \`${classified.route}\``,
    `**Failure:** ${classified.reason}`,
    `**Detected:** ${now.toISOString()}`,
    ...(runUrl ? [`**Run:** ${runUrl}`] : []),
    ``,
    `Check output (\`scripts/check-guest-booking-path.mjs\`):`,
    ``,
    "```json",
    JSON.stringify(result),
    "```",
    ``,
    `*Auto-filed by synthetic monitoring. It closes itself when a later run passes.*`,
    keyMarker(classified.key),
  ].join("\n");
}

/**
 * @param {{
 *   result: {ok: boolean, failures?: string[]} | null,
 *   openIssues: Array<{number: number, title?: string, body?: string}>,
 *   now: Date,
 *   runUrl?: string,
 * }} input
 * @returns {Array<{type: "create"|"comment"|"close", key?: string, number?: number, title?: string, body: string}>}
 */
export function decideGuestPathIssueActions({ result, openIssues, now, runUrl }) {
  if (result?.ok === true) {
    return openIssues.map((issue) => ({
      type: "close",
      number: issue.number,
      body: `Auto-closed: the guest booking path passed at ${now.toISOString()}.`,
    }));
  }

  const failures = result?.failures?.length ? result.failures : ["check produced no result"];
  const byKey = new Map(failures.map(classifyFailure).map((c) => [c.key, c]));
  const raw = result ?? { ok: false, failures };

  return [...byKey.values()].map((classified) => {
    const prior = openIssues.find((issue) => hasKey(issue, classified.key));
    const body = buildBody({ classified, result: raw, now, runUrl });
    if (prior) return { type: "comment", key: classified.key, number: prior.number, body };
    return {
      type: "create",
      key: classified.key,
      title: `Guest booking path failing: ${classified.route} (${classified.reason})`,
      body,
    };
  });
}

function gh(args) {
  return execFileSync("gh", args, { encoding: "utf-8", timeout: 30_000 }).trim();
}

function readResult(path) {
  try {
    return JSON.parse(readFileSync(path, "utf-8").trim().split("\n").pop());
  } catch {
    return null;
  }
}

function apply(action) {
  if (action.type === "close") {
    gh(["issue", "close", String(action.number), "--comment", action.body]);
  } else if (action.type === "comment") {
    gh(["issue", "comment", String(action.number), "--body", action.body]);
  } else {
    gh([
      "label",
      "create",
      GUEST_PATH_LABEL,
      "--force",
      "--description",
      "Guest booking-path alert",
    ]);
    const url = gh([
      "issue",
      "create",
      "--title",
      action.title,
      "--body",
      action.body,
      "--label",
      GUEST_PATH_LABEL,
      "--label",
      "ci-fix",
      "--label",
      "ready",
    ]);
    console.info(`created ${url}`);
  }
  console.info(`${action.type} ${action.key ?? `#${action.number}`}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = readResult(process.argv[2]);
  const openIssues = JSON.parse(
    gh([
      "issue",
      "list",
      "--state",
      "open",
      "--label",
      GUEST_PATH_LABEL,
      "--json",
      "number,title,body",
    ])
  );
  const actions = decideGuestPathIssueActions({
    result,
    openIssues,
    now: new Date(),
    runUrl: process.env.RUN_URL,
  });
  if (actions.length === 0) console.info("noop");
  for (const action of actions) apply(action);
}
