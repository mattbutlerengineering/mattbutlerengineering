#!/usr/bin/env node

/**
 * issue-author-trust.mjs — may an agent start work on this issue? (#14076)
 *
 * The repo is public, and a plausible bug report can lead an agent to write an
 * exploitable patch (arXiv:2612.26660). An issue is cleared when its author is
 * OWNER/MEMBER/COLLABORATOR or a trusted bot, or when the repository owner put
 * `maintainer-approved` on it. Anything unreadable is not cleared.
 *
 * Usage:
 *   node scripts/issue-author-trust.mjs check <N>   # exit 0 cleared, 1 held
 *   node scripts/issue-author-trust.mjs gate <event.json>   # issue-author-gate.yml
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const TRUSTED_ASSOCIATIONS = ["OWNER", "MEMBER", "COLLABORATOR"];
/** Workflows file the repo's own audit/health issues with `GITHUB_TOKEN`. */
export const TRUSTED_BOTS = ["github-actions[bot]"];
export const APPROVAL_LABEL = "maintainer-approved";
const WORK_LABELS = ["ready", "in-progress"];
const HUMAN_LABEL = "ready-for-human";

const labelNames = (issue) =>
  (issue?.labels ?? []).map((l) => (typeof l === "string" ? l : l?.name));

/** Owner login from the REST issue's `repository_url`; `null` when unknown. */
const ownerLogin = (issue) =>
  /\/repos\/([^/]+)\/[^/]+$/.exec(issue?.repository_url ?? "")?.[1]?.toLowerCase() ?? null;

const isOwner = (issue, login) => {
  const owner = ownerLogin(issue);
  return owner !== null && login?.toLowerCase() === owner;
};

/** @param {object} issue REST issue object */
export function isTrustedAuthor(issue) {
  if (TRUSTED_ASSOCIATIONS.includes(issue?.author_association)) return true;
  return issue?.user?.type === "Bot" && TRUSTED_BOTS.includes(issue.user.login);
}

/** True when the label is present and its latest add was made by the owner. */
function isApproved(issue, events) {
  if (!labelNames(issue).includes(APPROVAL_LABEL)) return false;
  const last = (events ?? [])
    .filter((e) => e?.label?.name === APPROVAL_LABEL)
    .filter((e) => e.event === "labeled" || e.event === "unlabeled")
    .at(-1);
  return (
    last?.event === "labeled" && last.actor?.type === "User" && isOwner(issue, last.actor.login)
  );
}

/** @returns {{ cleared: boolean, reason: string }} */
export function evaluateIssueTrust(issue, events) {
  if (isTrustedAuthor(issue)) return { cleared: true, reason: "trusted author" };
  if (isApproved(issue, events)) return { cleared: true, reason: "approved by the owner" };
  return {
    cleared: false,
    reason: `author is ${issue?.author_association ?? "unknown"} and the owner has not added \`${APPROVAL_LABEL}\``,
  };
}

const runGh = (args) =>
  execFileSync("gh", args, {
    encoding: "utf8",
    timeout: 30_000,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });

const issuePath = (number) => `repos/{owner}/{repo}/issues/${number}`;

const listEventsWith = (gh) => (number) =>
  JSON.parse(
    gh(["api", "--paginate", "--slurp", `${issuePath(number)}/events?per_page=100`])
  ).flat();

/** Events cost a call each, so only an outsider's issue reads them. */
function trustOf(issue, listEvents) {
  try {
    const events = isTrustedAuthor(issue) ? [] : listEvents(issue.number);
    return evaluateIssueTrust(issue, events);
  } catch (error) {
    return { cleared: false, reason: `lookup failed: ${error.message.split("\n")[0]}` };
  }
}

export function checkIssue(number, gh = runGh) {
  try {
    const issue = JSON.parse(gh(["api", issuePath(number)]));
    return trustOf(issue, listEventsWith(gh));
  } catch (error) {
    return { cleared: false, reason: `lookup failed: ${error.message.split("\n")[0]}` };
  }
}

/** Splits REST issues into the ones an agent may work and the ones it may not. */
export function splitByAuthorTrust(issues, listEvents = listEventsWith(runGh)) {
  const results = (issues ?? []).map((issue) => ({ issue, ...trustOf(issue, listEvents) }));
  return {
    cleared: results.filter((r) => r.cleared).map((r) => r.issue),
    held: results.filter((r) => !r.cleared).map(({ issue, reason }) => ({ issue, reason })),
  };
}

/**
 * Pure: the label changes the gate workflow makes for one `issues` event. An
 * approval covers the text the owner read, so a non-owner edit revokes it.
 */
export function decideGate({ action, issue, sender, events, changes }) {
  if (isTrustedAuthor(issue)) return { remove: [], add: [] };
  const present = labelNames(issue);
  const rewritten = action === "edited" && Boolean(changes?.title || changes?.body);
  const revoked = rewritten && present.includes(APPROVAL_LABEL) && !isOwner(issue, sender?.login);
  if (!revoked && isApproved(issue, events)) return { remove: [], add: [] };
  const handOff = revoked || action === "opened" || action === "reopened";
  return {
    remove: [
      ...(revoked ? [APPROVAL_LABEL] : []),
      ...WORK_LABELS.filter((l) => present.includes(l)),
    ],
    add: handOff && !present.includes(HUMAN_LABEL) ? [HUMAN_LABEL] : [],
  };
}

function runGate(eventPath) {
  const payload = JSON.parse(readFileSync(eventPath, "utf8"));
  const { number } = payload.issue;
  const issue = JSON.parse(runGh(["api", issuePath(number)]));
  const events = isTrustedAuthor(issue) ? [] : listEventsWith(runGh)(number);
  const { action, sender, changes } = payload;
  const { remove, add } = decideGate({ action, issue, sender, events, changes });
  for (const label of remove) {
    runGh(["api", "-X", "DELETE", `${issuePath(number)}/labels/${label}`]);
  }
  for (const label of add) {
    runGh(["api", "-X", "POST", `${issuePath(number)}/labels`, "-f", `labels[]=${label}`]);
  }
  process.stdout.write(`#${number}: removed [${remove.join(", ")}], added [${add.join(", ")}]\n`);
}

// realpath: Node resolves symlinks in import.meta.url, and a miss here would exit 0 unchecked.
// argv[1] is "-" when a stdin script imports this module, so it need not be a file.
function isEntryPoint(path) {
  return (
    Boolean(path) && existsSync(path) && import.meta.url === pathToFileURL(realpathSync(path)).href
  );
}

if (isEntryPoint(process.argv[1])) {
  const [command, arg] = process.argv.slice(2);
  if (command === "gate" && arg) runGate(arg);
  else if (command === "check" && /^[1-9]\d*$/.test(arg ?? "")) {
    const { cleared, reason } = checkIssue(Number(arg));
    process.stdout.write(`#${arg} ${cleared ? "cleared" : "held"}: ${reason}\n`);
    process.exitCode = cleared ? 0 : 1;
  } else {
    process.stderr.write(
      "Usage: node scripts/issue-author-trust.mjs check <N> | gate <event.json>\n"
    );
    process.exitCode = 1;
  }
}
