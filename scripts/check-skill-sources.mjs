#!/usr/bin/env node
/**
 * Skill-source allowlist (#11602).
 *
 * Skill, agent, routine and workflow files are instructions an agent follows.
 * One that points at a remote instruction file hands control of the run to
 * whoever serves it, so the only remote sources allowed are this org's.
 *
 * Plugins are held to one more rule (#14209): each comes from a reviewed commit,
 * so a source that turns malicious later is not picked up. Moving a pin is a
 * reviewed change to `.claude/settings.json` or `.claude-plugin/marketplace.json`.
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
/** Moves only through a reviewed pull request, so its marketplace needs no pin. */
const OWN_REPO = `${TRUSTED_OWNER}/mattbutlerengineering`;
const FULL_SHA = /^[0-9a-f]{40}$/;
const SETTINGS_FILE = /(?:^|\/)\.claude\/settings\.json$/;
const MARKETPLACE_FILE = /(?:^|\/)\.claude-plugin\/marketplace\.json$/;
const TRUSTED_HOSTS = new Set(["github.com", "raw.githubusercontent.com"]);

/** Exact URLs cited as attribution, reviewed by a person. Never a prefix. */
const REVIEWED_LINKS = new Set([
  "https://github.com/multica-ai/andrej-karpathy-skills/blob/main/CLAUDE.md",
]);

const SURFACES = [
  // Any depth: apps and services carry their own `.claude/` directories.
  /(?:^|\/)\.claude\/(?:skills|agents|rules|commands)\//,
  /(?:^|\/)\.claude\/implement-queue\.md$/,
  SETTINGS_FILE,
  MARKETPLACE_FILE,
  /(?:^|\/)skills\//,
  /^\.github\/(?:workflows|actions)\//,
  /^docs\/routines\//,
  /^plugins\//,
  /(?:^|\/)(?:CLAUDE|AGENTS)\.md$/,
];

const URL_PATTERN = /https?:\/\/[^\s"'`<>()[\]{}|\\]+/gi;
const INSTRUCTION_FILE = /(?:\.mdx?|\/llms[\w-]*\.txt)$/i;
const GIT_CLONE_COMMAND = /\bgit\s+clone\b([^\n`;&|]*)/g;
const GH_CLONE_COMMAND = /\bgh\s+repo\s+clone\b([^\n`;&|]*)/g;
const INSTALL_COMMAND = /\b(?:plugin\s+marketplace|skills(?:@[\w.-]+)?)\s+add\b([^\n`;&|]*)/g;

/** `owner/repo`, optionally pinned with `@skill` or `#ref`. */
const SHORTHAND = /^[\w.-]+\/[\w.-]+(?:[@#]\S*)?$/;
/** A URL, an scp-style address or a variable. `git` reads a bare `a/b` as a local path. */
const GIT_REMOTE = /:\/\/|^[\w.-]+@[\w.-]+:|^\$/;
/** `git clone` flags whose next argument is a value, not the repository. */
const CLONE_VALUE_FLAGS = new Set(
  [
    "-b --branch -c --config -j --jobs -o --origin -u --upload-pack --depth --filter",
    "--reference --reference-if-able --separate-git-dir --server-option",
    "--shallow-exclude --shallow-since --template",
  ].flatMap((flags) => flags.split(" "))
);

export function isInstructionSurface(path) {
  return SURFACES.some((pattern) => pattern.test(path));
}

// GitHub owner names are case-insensitive.
function isTrustedOwner(owner) {
  return owner?.toLowerCase() === TRUSTED_OWNER;
}

function unquote(arg) {
  return arg.replace(/^["']|["']$/g, "");
}

function isTrustedSource(source) {
  const bare = unquote(source);
  if (bare.toLowerCase().startsWith(`git@github.com:${TRUSTED_OWNER}/`))
    return !bare.includes("..");
  if (SHORTHAND.test(bare)) return isTrustedOwner(bare.split("/")[0]);
  if (!URL.canParse(bare)) return false;
  // URL() resolves `..`, so a traversal out of the org is judged by where it lands.
  const url = new URL(bare);
  return TRUSTED_HOSTS.has(url.hostname) && isTrustedOwner(url.pathname.split("/")[1]);
}

function remoteInstructionFiles(text) {
  return [...text.matchAll(URL_PATTERN)]
    .map(([match]) => match.replace(/[.,:;!?*]+$/, ""))
    .filter((raw) => URL.canParse(raw) && INSTRUCTION_FILE.test(new URL(raw).pathname))
    .filter((raw) => !REVIEWED_LINKS.has(raw) && !isTrustedSource(raw));
}

function gitCloneTarget(args) {
  return args.find((arg, i) => !CLONE_VALUE_FLAGS.has(args[i - 1]) && GIT_REMOTE.test(arg));
}

function isRemoteInstall(arg) {
  return GIT_REMOTE.test(arg) || SHORTHAND.test(arg);
}

/**
 * With flags, the first remote-looking argument is the target, since a flag may
 * take a value. Without them only the first argument is, so prose is not read.
 */
function commandTarget(args) {
  if (args[0].startsWith("-")) return args.find(isRemoteInstall);
  return isRemoteInstall(args[0]) ? args[0] : undefined;
}

function untrustedTargets(text, command, pickTarget) {
  return [...text.matchAll(command)]
    .map(([, rest]) => pickTarget(rest.trim().split(/\s+/).map(unquote)))
    .filter((target) => target && !isTrustedSource(target));
}

/** Only `github` and `git` marketplaces honour `ref`; a `url` one follows its file. */
function isReviewedMarketplace(source) {
  const target = { github: source?.repo, git: source?.url }[source?.source];
  if (!target || !isTrustedSource(target)) return false;
  // Our own marketplace changes only through a pull request, so its default file needs no pin.
  if (target === OWN_REPO) return !source.ref && !source.path;
  return FULL_SHA.test(source.ref);
}

function settingsViolations(settingsText) {
  const { extraKnownMarketplaces = {}, enabledPlugins = {} } = JSON.parse(settingsText);
  const marketplaces = Object.entries(extraKnownMarketplaces)
    .filter(([, marketplace]) => !isReviewedMarketplace(marketplace?.source))
    .map(([name]) => `marketplace ${name} (not a trusted source pinned to a full commit SHA)`);
  const plugins = Object.entries(enabledPlugins)
    .filter(([, enabled]) => enabled)
    .map(([plugin]) => plugin)
    .filter((plugin) => !Object.hasOwn(extraKnownMarketplaces, plugin.split("@").at(-1)))
    .map((plugin) => `${plugin} (marketplace not pinned here)`);
  return [...marketplaces, ...plugins];
}

/** The plugin source types that honour `sha`. */
const SHA_PINNED_TYPES = new Set(["github", "url", "git-subdir"]);

/** A reviewed plugin may come from any owner, but only at a fixed commit or from this repo. */
function isReviewedPlugin(source) {
  if (typeof source === "string") return source.startsWith("./") && !source.includes("..");
  return SHA_PINNED_TYPES.has(source?.source) && FULL_SHA.test(source.sha);
}

function marketplaceViolations(marketplaceText) {
  return JSON.parse(marketplaceText)
    .plugins.filter(({ source }) => !isReviewedPlugin(source))
    .map(({ name }) => `plugin ${name} (not pinned to a full commit SHA)`);
}

/** @returns {string[]} one `path: source` line per distinct disallowed source. */
export function findSkillSourceViolations(path, text) {
  const joined = text.replace(/\\\r?\n\s*/g, " ");
  const sources = [
    ...remoteInstructionFiles(joined),
    ...untrustedTargets(joined, GIT_CLONE_COMMAND, gitCloneTarget),
    ...untrustedTargets(joined, GH_CLONE_COMMAND, commandTarget),
    ...untrustedTargets(joined, INSTALL_COMMAND, commandTarget),
    ...(SETTINGS_FILE.test(path) ? settingsViolations(text) : []),
    ...(MARKETPLACE_FILE.test(path) ? marketplaceViolations(text) : []),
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
        `Only ${TRUSTED_OWNER} sources may supply agent instructions, and plugins must be pinned to a`,
        "reviewed commit. Do not fetch a flagged URL.",
      ].join("\n")
    );
    process.exit(1);
  }
  process.stdout.write(`Skill sources OK (${files.length} files scanned).\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
