#!/usr/bin/env node
/**
 * security-txt-expiry.mjs — warns before the `Expires` line of the served
 * security.txt lapses (#11333). RFC 9116 treats the file as stale after that
 * date, and the worker's own test only checks the date format.
 *
 * "Now" is an input to the pure check, so no test depends on the calendar.
 * Files one deduplicated issue through the shared `fileIssue()` seam.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createGhClient } from "@mbe/gh-client";

import { fileIssueViaGhClient } from "./lib/issue-filing.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE_PATH = "infrastructure/worker/security-txt.js";

export const EXPIRY_WARN_DAYS = 30;
export const EXPIRY_DEDUPE_KEY = "security-txt-expiry";
const TITLE_PREFIX = "chore(security): renew security.txt Expires";
const DAY_MS = 24 * 60 * 60 * 1000;

/** Pure: epoch ms of the first `Expires:` line, or null when absent or unparsable. */
export function parseExpires(text) {
  const match = String(text).match(/Expires:\s*(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)/);
  if (!match) return null;
  const ms = Date.parse(match[1]);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Pure: classifies the Expires date against `now`.
 * @returns {{status: "ok"|"expiring"|"expired"|"invalid", daysLeft: number|null, expires: string|null}}
 */
export function checkSecurityTxtExpiry(text, now, warnDays = EXPIRY_WARN_DAYS) {
  const expiresMs = parseExpires(text);
  if (expiresMs === null) return { status: "invalid", daysLeft: null, expires: null };
  const daysLeft = Math.floor((expiresMs - now.getTime()) / DAY_MS);
  const expires = new Date(expiresMs).toISOString();
  if (expiresMs <= now.getTime()) return { status: "expired", daysLeft, expires };
  return { status: daysLeft <= warnDays ? "expiring" : "ok", daysLeft, expires };
}

/** Pure: the issue request for a non-ok result. */
export function buildExpiryFinding(result) {
  const state =
    result.status === "invalid"
      ? "has no parsable `Expires` line"
      : result.status === "expired"
        ? `expired on ${result.expires.slice(0, 10)}`
        : `expires on ${result.expires.slice(0, 10)} (${result.daysLeft} days left)`;
  return {
    title: TITLE_PREFIX,
    body: [
      `The served security.txt ${state}.`,
      "",
      `Bump the \`Expires\` line in \`${SOURCE_PATH}\` to a date about a year out.`,
      "",
      "Filed by `scripts/security-txt-expiry.mjs` (#11333).",
    ].join("\n"),
    labels: ["security", "ready"],
    dedupeKey: EXPIRY_DEDUPE_KEY,
  };
}

function main() {
  const result = checkSecurityTxtExpiry(readFileSync(join(ROOT, SOURCE_PATH), "utf8"), new Date());
  process.stdout.write(`security.txt: ${result.status} (${result.expires ?? "no date"})\n`);
  if (result.status === "ok") return;
  const filed = fileIssueViaGhClient(createGhClient(), buildExpiryFinding(result), {
    listArgs: ["--search", `${TITLE_PREFIX} in:title`, "--state", "all", "--json", "number,title"],
    match: (issue) => String(issue?.title ?? "").startsWith(TITLE_PREFIX),
    onSearchError: (err) => console.error(`search failed, proceeding as no-match: ${err.message}`),
  });
  process.stdout.write(`${filed.action} #${filed.issueNumber}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
