#!/usr/bin/env node

/**
 * Architecture fitness test: every tracked Dockerfile (`git ls-files
 * '*Dockerfile*'`) follows three container-hardening rules. Decision and
 * rejected alternatives: docs/adr/ADR-060-dockerfile-hygiene-is-a-ratcheted-repo-audit-check.md.
 *
 * Rules:
 *   - from-digest: a `FROM` of a real image (not a reference to an earlier
 *     `AS <alias>` stage in the same file) must pin `@sha256:<64-hex>`. A tag
 *     or branch-like reference (`node:22-alpine`) is mutable upstream.
 *   - non-root-user: the file's final stage must run as a non-root `USER`
 *     by the time its last `CMD`/`ENTRYPOINT` executes (or, if it declares
 *     neither, by the end of the stage) — a container that falls back to
 *     root widens the blast radius of anything that escapes the app.
 *   - add-remote-url: `ADD <http(s) url>` fetches at build time with no
 *     integrity check and no build-context cache; `COPY` + a pinned,
 *     checksum-verified `RUN curl` does both.
 *
 * Existing gaps are tracked in `infrastructure/dockerfile-hygiene-allowlist.json`
 * (per rule, then file, then the exact identifier of the gap) instead of
 * blocking this check on a Dockerfile edit, which is out of scope for the
 * check itself (burn-down is its own issue per file). The allowlist is a
 * ratchet: a gap not in it fails (new violation), and an allowlist entry
 * that no longer matches a real gap also fails (stale entry — delete it
 * instead of letting it mask a fix silently).
 *
 * Complements, not replaces, hadolint (`ci.yml`) and Trivy.
 *
 * Usage: node scripts/check-dockerfile-hygiene.mjs
 * Exit code: 0 when every rule passes or is allowlisted, 1 otherwise
 */

import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck } from "./lib/fitness-check.mjs";

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ALLOWLIST_PATH = "infrastructure/dockerfile-hygiene-allowlist.json";

const FROM_LINE = /^\s*FROM\s+(\S+)(?:\s+AS\s+(\S+))?/i;
const USER_LINE = /^\s*USER\s+(\S+)/i;
const CMD_OR_ENTRYPOINT_LINE = /^\s*(?:CMD|ENTRYPOINT)\b/i;
const ADD_LINE = /^\s*ADD\s+(.+)$/i;
const SHA256_DIGEST = /@sha256:[0-9a-f]{64}$/i;
const REMOTE_URL = /(https?:\/\/\S+)/i;

/** True when a USER value (e.g. "app", "1001:1001", "root", "0") means root. */
function isRootUser(value) {
  const uid = value.split(":")[0].trim().toLowerCase();
  return uid === "root" || uid === "0" || uid === "";
}

/** Splits a Dockerfile's lines into per-stage blocks, each starting at its `FROM`. */
function splitStages(lines) {
  const stages = [];
  lines.forEach((text, index) => {
    const match = FROM_LINE.exec(text);
    if (!match) return;
    stages.push({ imageRef: match[1], alias: match[2] ?? null, startLine: index + 1, lines: [] });
  });
  lines.forEach((text, index) => {
    const lineNumber = index + 1;
    const stage = [...stages].reverse().find((s) => s.startLine <= lineNumber);
    if (stage) stage.lines.push({ text, lineNumber });
  });
  return stages;
}

/** Rule: every real (non-stage-alias) `FROM` is pinned to a sha256 digest. */
function checkFromDigest(stages) {
  const aliases = new Set();
  const errors = [];
  for (const stage of stages) {
    if (!aliases.has(stage.imageRef) && !SHA256_DIGEST.test(stage.imageRef)) {
      errors.push({
        rule: "from-digest",
        line: stage.startLine,
        identifier: stage.imageRef,
        message: `\`FROM ${stage.imageRef}\` is missing an @sha256: digest`,
      });
    }
    if (stage.alias) aliases.add(stage.alias);
  }
  return errors;
}

/** Rule: the final stage is non-root by its last CMD/ENTRYPOINT (or by EOF if it has none). */
function checkNonRootUser(stages) {
  if (stages.length === 0) return [];
  const finalStage = stages[stages.length - 1];
  const identifier = finalStage.alias ?? `stage-${stages.length - 1}`;

  let currentUser = null;
  let lastCmdLine = null;
  for (const { text, lineNumber } of finalStage.lines) {
    const userMatch = USER_LINE.exec(text);
    if (userMatch) currentUser = userMatch[1];
    if (CMD_OR_ENTRYPOINT_LINE.test(text)) lastCmdLine = lineNumber;
  }

  if (currentUser !== null && !isRootUser(currentUser)) return [];

  const line = lastCmdLine ?? finalStage.startLine;
  const reason =
    lastCmdLine !== null
      ? "runs its CMD/ENTRYPOINT as root (no non-root USER set first)"
      : "has no non-root USER set in its final stage";
  return [
    {
      rule: "non-root-user",
      line,
      identifier,
      message: `final stage \`${identifier}\` ${reason}`,
    },
  ];
}

/** Rule: no `ADD` of a remote URL (use COPY + a checksum-verified RUN curl instead). */
function checkAddRemoteUrl(lines) {
  const errors = [];
  lines.forEach((text, index) => {
    const addMatch = ADD_LINE.exec(text);
    if (!addMatch) return;
    const urlMatch = REMOTE_URL.exec(addMatch[1]);
    if (!urlMatch) return;
    errors.push({
      rule: "add-remote-url",
      line: index + 1,
      identifier: urlMatch[1],
      message: `\`ADD ${urlMatch[1]}\` fetches a remote URL at build time`,
    });
  });
  return errors;
}

/** Pure check for one Dockerfile's content — returns findings, never logs or exits. */
export function checkDockerfile(file, content) {
  const lines = content.split("\n");
  const stages = splitStages(lines);
  const errors = [
    ...checkFromDigest(stages),
    ...checkNonRootUser(stages),
    ...checkAddRemoteUrl(lines),
  ].sort((a, b) => a.line - b.line);
  return { file, errors };
}

/** Every Dockerfile git tracks, relative to `root`. */
function listDockerfiles(root = DEFAULT_ROOT) {
  const output = execFileSync("git", ["ls-files", "*Dockerfile*"], {
    cwd: root,
    encoding: "utf-8",
  });
  return output.split("\n").filter(Boolean);
}

/** Raw findings across every tracked Dockerfile — before the allowlist is applied. */
function findRawDockerfileGaps(root = DEFAULT_ROOT) {
  const results = listDockerfiles(root).map((file) =>
    checkDockerfile(file, readFileSync(join(root, file), "utf-8"))
  );
  const findings = results.flatMap((result) =>
    result.errors.map((error) => ({ file: result.file, ...error }))
  );
  return { results, findings };
}

/** Reads the ratchet allowlist; an absent file means no known gaps yet. */
export function loadAllowlist(root = DEFAULT_ROOT) {
  const path = join(root, ALLOWLIST_PATH);
  if (!existsSync(path)) return {};
  const parsed = JSON.parse(readFileSync(path, "utf-8"));
  const { _comment, ...rules } = parsed;
  return rules;
}

/**
 * Splits raw findings into violations that must fail the check (not in the
 * allowlist) and tolerated ones (allowlisted), then separately finds any
 * allowlist entry that no longer matches a real finding (stale).
 */
export function applyAllowlist(findings, allowlist) {
  const allowedSet = new Set();
  for (const [rule, byFile] of Object.entries(allowlist)) {
    for (const [file, identifiers] of Object.entries(byFile)) {
      for (const identifier of identifiers) {
        allowedSet.add(`${rule}\u0000${file}\u0000${identifier}`);
      }
    }
  }

  const matchedKeys = new Set();
  const newViolations = [];
  for (const finding of findings) {
    const key = `${finding.rule}\u0000${finding.file}\u0000${finding.identifier}`;
    if (allowedSet.has(key)) {
      matchedKeys.add(key);
    } else {
      newViolations.push(finding);
    }
  }

  const staleEntries = [];
  for (const [rule, byFile] of Object.entries(allowlist)) {
    for (const [file, identifiers] of Object.entries(byFile)) {
      for (const identifier of identifiers) {
        const key = `${rule}\u0000${file}\u0000${identifier}`;
        if (!matchedKeys.has(key)) {
          staleEntries.push({ rule, file, identifier });
        }
      }
    }
  }

  return { newViolations, staleEntries };
}

/** Full pipeline: raw findings against the real tree, filtered through the real allowlist. */
export function findDockerfileHygieneGaps(root = DEFAULT_ROOT) {
  const { findings } = findRawDockerfileGaps(root);
  const allowlist = loadAllowlist(root);
  return applyAllowlist(findings, allowlist);
}

const isMain = process.argv[1] && process.argv[1].endsWith("check-dockerfile-hygiene.mjs");

if (isMain) {
  const { newViolations, staleEntries } = findDockerfileHygieneGaps();

  const findings = [
    ...newViolations.map((v) => ({ ...v, kind: "violation" })),
    ...staleEntries.map((s) => ({ ...s, kind: "stale" })),
  ];

  process.exit(
    runCheck({
      name: "Dockerfile hygiene",
      findings,
      formatFinding: (f) =>
        f.kind === "violation"
          ? `${f.file}:${f.line}: [${f.rule}] ${f.message}`
          : `${f.file}: [${f.rule}] allowlist entry "${f.identifier}" no longer matches a real gap — remove it`,
      passMessage: "PASS: Every tracked Dockerfile passes hygiene rules or is allowlisted.",
      failMessage:
        "FAIL: Dockerfile hygiene check found issues.\n" +
        "Fix the Dockerfile, or if the gap is pre-existing debt, add it to\n" +
        `${ALLOWLIST_PATH} (per rule and file) and file a burn-down issue.\n` +
        "A stale allowlist entry means the gap is already fixed — delete the entry.",
    })
  );
}
