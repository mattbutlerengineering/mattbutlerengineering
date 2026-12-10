#!/usr/bin/env node
/**
 * Skill-source allowlist (#11602).
 *
 * Skill, agent, routine and workflow files are instructions an agent follows.
 * One that points at a remote instruction file hands control of the run to
 * whoever serves it, so the only remote sources allowed are this org's.
 *
 * Static check over tracked files. It catches a source written into the repo,
 * not one an agent meets at runtime, and does not decode obfuscated URLs.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const TRUSTED_OWNER = "mattbutlerengineering";
const TRUSTED_HOSTS = new Set(["github.com", "raw.githubusercontent.com"]);

/** Exact URLs cited as attribution, reviewed by a person. Never a prefix. */
const REVIEWED_LINKS = new Set([
  "https://github.com/multica-ai/andrej-karpathy-skills/blob/main/CLAUDE.md",
]);

const SURFACES = [
  // Any depth: apps and services carry their own `.claude/` directories.
  /(?:^|\/)\.claude\/(?:skills|agents|rules|commands)\//,
  /(?:^|\/)\.claude\/(?:implement-queue\.md|settings\.json)$/,
  /(?:^|\/)skills\//,
  /^\.github\/(?:workflows|actions)\//,
  /^docs\/routines\//,
  /^plugins\//,
  /(?:^|\/)(?:CLAUDE|AGENTS)\.md$/,
];

const URL_PATTERN = /https?:\/\/[^\s"'`<>()[\]{}|\\]+/g;
const INSTRUCTION_FILE = /(?:\.mdx?|\/llms[\w-]*\.txt)$/i;
const CLONE_COMMAND = /\b(?:git|gh\s+repo)\s+clone\b([^\n`;&|]*)/g;
const INSTALL_COMMAND = /\b(?:plugin\s+marketplace|skills)\s+add\s+([^\s`;&|]+)/g;
/** What a clone argument looks like, as opposed to a flag value or prose. */
const REMOTE_ARGUMENT = /:\/\/|^git@|^\$|^[\w.-]+\/[\w.-]+$/;

export function isInstructionSurface(path) {
  return SURFACES.some((pattern) => pattern.test(path));
}

function isTrustedSource(source) {
  const bare = source.replace(/^["']|["']$/g, "");
  if (bare.startsWith(`git@github.com:${TRUSTED_OWNER}/`)) return true;
  if (/^[\w.-]+\/[\w.-]+$/.test(bare)) return bare.startsWith(`${TRUSTED_OWNER}/`);
  if (!URL.canParse(bare)) return false;
  // URL() resolves `..`, so a traversal out of the org is judged by where it lands.
  const url = new URL(bare);
  return TRUSTED_HOSTS.has(url.hostname) && url.pathname.split("/")[1] === TRUSTED_OWNER;
}

function remoteInstructionFiles(text) {
  return [...text.matchAll(URL_PATTERN)]
    .map(([match]) => match.replace(/[.,:;!?*]+$/, ""))
    .filter((raw) => URL.canParse(raw) && INSTRUCTION_FILE.test(new URL(raw).pathname))
    .filter((raw) => !REVIEWED_LINKS.has(raw) && !isTrustedSource(raw));
}

function remoteClones(text) {
  return [...text.matchAll(CLONE_COMMAND)]
    .map(([, args]) =>
      args
        .trim()
        .split(/\s+/)
        .map((arg) => arg.replace(/^["']|["']$/g, ""))
        .find((arg) => REMOTE_ARGUMENT.test(arg))
    )
    .filter((target) => target && !isTrustedSource(target));
}

function remoteInstalls(text) {
  return [...text.matchAll(INSTALL_COMMAND)]
    .map(([, target]) => target)
    .filter((target) => REMOTE_ARGUMENT.test(target) && !isTrustedSource(target));
}

function marketplaceSources(settingsText) {
  const marketplaces = JSON.parse(settingsText).extraKnownMarketplaces ?? {};
  return Object.values(marketplaces)
    .map(({ source }) => source?.repo ?? source?.url ?? JSON.stringify(source))
    .filter((target) => !isTrustedSource(target));
}

/** @returns {string[]} one `path: source` line per distinct disallowed source. */
export function findSkillSourceViolations(path, text) {
  const joined = text.replace(/\\\r?\n\s*/g, " ");
  const sources = [
    ...remoteInstructionFiles(joined),
    ...remoteClones(joined),
    ...remoteInstalls(joined),
    ...(path.endsWith("settings.json") ? marketplaceSources(text) : []),
  ];
  // A URL can trip two rules (a cloned `.md` URL); report it once.
  return [...new Set(sources)].map((source) => `${path}: ${source}`);
}

function main() {
  const files = execFileSync("git", ["ls-files", "-z"], { cwd: REPO_ROOT, encoding: "utf-8" })
    .split("\0")
    .filter(isInstructionSurface);
  const violations = files.flatMap((path) =>
    findSkillSourceViolations(path, readFileSync(resolve(REPO_ROOT, path), "utf-8"))
  );

  // An empty file list means the check looked at nothing, not that all is well.
  if (files.length === 0 || violations.length > 0) {
    console.error(
      [
        `Skill-source check failed (${files.length} files scanned).`,
        ...violations.map((violation) => `  ${violation}`),
        `Only ${TRUSTED_OWNER} sources may supply agent instructions. Do not fetch a flagged URL.`,
      ].join("\n")
    );
    process.exit(1);
  }
  process.stdout.write(`Skill sources OK (${files.length} files scanned).\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
