import { describe, it, expect, afterEach } from "vitest";
import { readFileSync, writeFileSync, rmSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import {
  IGNORE_FILE_NAME,
  prettierArgs,
  shippedRunIgnoreLines,
  PRETTIER_TARGETS,
} from "../check-prettier.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const PKG = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8"));
const PRETTIER_BIN = resolve(ROOT, "node_modules/.bin/prettier");
const PROBE_PATH = resolve(ROOT, ".claude/rules/__prettier_coverage_probe.md");

// `check:prettier` is a thin wrapper (#9078) that skips shipped pipeline runs;
// the prettier targets it passes are the exported PRETTIER_TARGETS.
const WRAPPER = "scripts/check-prettier.mjs";
const CHECK_SCRIPT = `${PKG.scripts["check:prettier"]} ${prettierArgs()
  .map((a) => `"${a}"`)
  .join(" ")}`;

// Extracts the explicit `.claude` markdown glob target from the effective
// prettier invocation, e.g. `... "<glob>"` -> `<glob>`.
function extractClaudeGlob(script) {
  const match = script.match(/"(\.claude\/[^"]*\.md)"/);
  return match ? match[1] : null;
}

// Guards #5787: `.claude` markdown must be prettier-checked explicitly, not
// left to rely on bare `prettier --check .` traversal.
//
// Measured mechanism (not the one the issue guessed): `prettier --check .`
// DOES traverse into `.claude/` for tracked files — verified directly against
// this repo's prettier 3.9.8 with fresh, non-ignored probe files. The real
// gap is narrower: prettier respects `.gitignore` by default (confirmed with
// a `*.log`-pattern probe outside `.claude/` entirely), and
// `.gitignore`'s `/.claude/improvement-loop/*` rule (everything in that dir
// except `log.md`/`revert-log.md`) is therefore silently exempt from any
// `prettier --check .` run — correctly so, since those are untracked runtime
// artifacts, not instruction surface. An explicit glob target doesn't change
// what gets matched today (it's still subject to the same ignore
// resolution), but it turns ".claude markdown is checked" from an accident of
// traversal into a stated, pinned intent that a future
// `.prettierignore`/`.gitignore` change can't silently defeat without also
// breaking this test.
describe("check:prettier covers .claude/** markdown explicitly", () => {
  afterEach(() => {
    if (existsSync(PROBE_PATH)) rmSync(PROBE_PATH);
  });

  it("pins an explicit .claude/**/*.md target in the check:prettier script", () => {
    expect(PKG.scripts["check:prettier"]).toBe(`node ${WRAPPER}`);
    expect(extractClaudeGlob(CHECK_SCRIPT)).toBe(".claude/**/*.md");
    // Whole repo stays in scope: only shipped-run markdown is ever ignored.
    expect(PRETTIER_TARGETS).toContain(".");
  });

  it("actually catches malformed markdown under .claude/ (RED before GREEN)", () => {
    const claudeGlob = extractClaudeGlob(CHECK_SCRIPT);
    expect(claudeGlob).toBeTruthy();

    // Trailing whitespace is a formatting violation prettier always flags,
    // regardless of surrounding markdown context (unlike bullet-marker style,
    // which prettier can legitimately preserve for list-separation reasons).
    writeFileSync(PROBE_PATH, "# Probe\n\nTrailing whitespace.   \n");

    const result = spawnSync(PRETTIER_BIN, ["--check", claudeGlob], {
      cwd: ROOT,
      encoding: "utf8",
    });

    expect(result.status).not.toBe(0);
    expect(result.stdout + result.stderr).toContain("__prettier_coverage_probe.md");
  });
});

// Guards #9078: shipped runs (a tracked `retro.md`) are skipped; live runs and
// every other markdown file are still checked.
describe("check:prettier skips shipped pipeline runs only (#9078)", () => {
  const SHIPPED_DIR = "docs/features/booking-guest-reuse"; // tracked, has retro.md
  const LIVE_DIR = "docs/features/__prettier_probe_live"; // no retro.md
  // Directly in docs/features, so it is inside the scanned target but inside no
  // run directory: `docs/features` itself has no retro.md, so no ignore glob
  // covers it and it must still be flagged. That is a narrower claim than the
  // former docs/-root probe made, not a weaker one — it proves the ignore is
  // per-run-directory rather than a blanket docs/features/** skip.
  const PLAIN = "docs/features/__probe_plain.md";
  const BAD = "# Probe\n\nTrailing whitespace.   \n";
  const probes = [
    resolve(ROOT, SHIPPED_DIR, "__probe_shipped.md"),
    resolve(ROOT, LIVE_DIR, "__probe_live.md"),
    resolve(ROOT, PLAIN),
  ];

  afterEach(() => {
    rmSync(resolve(ROOT, LIVE_DIR), { recursive: true, force: true });
    for (const p of probes) rmSync(p, { force: true });
  });

  it("builds ignore globs for shipped runs only", () => {
    expect(
      shippedRunIgnoreLines([
        "docs/features/a/retro.md",
        "docs/features/a/prd.md",
        "docs/fixes/b/retro.md",
        "docs/features/live/prd.md",
      ])
    ).toEqual(["docs/features/a/**/*.md", "docs/fixes/b/**/*.md"]);
  });

  it("skips a shipped-run file but still flags live-run and non-run markdown", () => {
    expect(existsSync(resolve(ROOT, SHIPPED_DIR, "retro.md"))).toBe(true);
    mkdirSync(resolve(ROOT, LIVE_DIR), { recursive: true });
    for (const p of probes) writeFileSync(p, BAD);

    // All three probes live under docs/features, so scoping the wrapper's scan
    // to that one target (instead of the whole-repo default) still covers the
    // assertions below while avoiding a full-repo prettier pass per run —
    // that pass alone measured 143s in CI, over this test's own 120s budget
    // under concurrent-worker load (#10381).
    //
    // `docs/features`, not `docs`: the wrapper's `--cache` is cold in the
    // `Test (Node 22, rest)` leg, which restores no node_modules/.cache/prettier
    // (only ci.yml's Build and docs-format jobs do), so this spawn pays a full
    // cold pass every run — measured 12,719 ms of the file's 16,783 ms in CI
    // (job 153704379199), not the ~250 ms a warm cache would cost. Cold, the
    // scanned file count is the whole cost: 789 markdown files under docs/
    // against 310 under docs/features, measured locally at 6.26s → 1.76s.
    const result = spawnSync("node", [resolve(ROOT, WRAPPER), "docs/features"], {
      cwd: ROOT,
      encoding: "utf8",
    });
    const output = result.stdout + result.stderr;

    expect(result.status).not.toBe(0);
    expect(output).toContain("__probe_live.md");
    expect(output).toContain("__probe_plain.md");
    expect(output).not.toContain("__probe_shipped.md");
    // The wrapper's generated ignore file is left in place on purpose -- its
    // name is part of prettier's cache bucket id, and removing it would race a
    // concurrent run's startup read (see check-prettier.mjs). What must still
    // hold is that it does not dirty the tree and leaves no temp file behind.
    expect(existsSync(resolve(ROOT, IGNORE_FILE_NAME))).toBe(true);
    expect(spawnSync("git", ["check-ignore", "-q", IGNORE_FILE_NAME], { cwd: ROOT }).status).toBe(
      0
    );
    expect(readdirSync(ROOT).filter((f) => f.endsWith(".tmp"))).toEqual([]);
    // A whole-repo prettier run: measured 143.8 s on the 2026-11-28 nightly (#10381), past
    // the old 120 s, while the rest of the scripts suite shared the 2-core runner.
  }, 300_000);
});
