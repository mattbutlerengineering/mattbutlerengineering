import { describe, it, expect } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  lintKb,
  checkKbDrift,
  checkKb,
  renderIndex,
  INDEX_BEGIN,
  INDEX_END,
  INDEX_BUDGET,
  SUMMARY_CAP,
} from "../check-kb.mjs";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "check-kb.mjs");
const SHA = "0123456789abcdef0123456789abcdef01234567";
const SHA_2 = "abcdef0123456789abcdef0123456789abcdef01";

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), "check-kb-"));
}

function writeFiles(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
}

function initGitRepo(files) {
  const dir = makeTempDir();
  writeFiles(dir, files);
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
    });
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "initial");
  const head = git("rev-parse", "HEAD").trim();
  return { dir, git, head };
}

function pageContent({ summary, sources, verified, related = "", body = "Body text." }) {
  return [
    "---",
    `summary: ${summary}`,
    `sources: ${sources}`,
    `verified: ${verified}`,
    `related:${related ? ` ${related}` : ""}`,
    "---",
    "",
    body,
    "",
  ].join("\n");
}

function syncedBlock(entries) {
  return renderIndex(entries);
}

function stubGit({
  shallow = false,
  missing = false,
  ancestor = true,
  onMain = true,
  changed = [],
} = {}) {
  return (args) => {
    const cmd = args.slice(2); // strip -C <root>
    if (cmd[0] === "rev-parse" && cmd[1] === "--is-shallow-repository") {
      return shallow ? "true\n" : "false\n";
    }
    if (cmd[0] === "rev-parse" && cmd[1] === "--verify") {
      if (missing) throw new Error("missing commit");
      return `${SHA}\n`;
    }
    if (cmd[0] === "merge-base" && cmd[1] === "--is-ancestor") {
      if (cmd[3] === "origin/main" && !onMain) throw new Error("not on main");
      if (!ancestor) throw new Error("not ancestor");
      return "";
    }
    if (cmd[0] === "diff" && cmd.includes("--name-only")) {
      return changed.length ? `${changed.join("\0")}\0` : "";
    }
    return "";
  };
}

describe("lintKb", () => {
  it("skips cleanly when docs/kb/ does not exist", () => {
    const dir = makeTempDir();
    try {
      writeFiles(dir, { "CLAUDE.md": "# Claude\n" });
      const result = lintKb(dir, { git: stubGit() });
      expect(result).toEqual({ skipped: true, problems: [], warnings: [] });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("passes cleanly for a valid KB with synced CLAUDE.md and AGENTS.md", () => {
    const dir = makeTempDir();
    try {
      const summary = "Short durable fact about foo.";
      const block = syncedBlock([{ path: "docs/kb/alpha.md", summary }]);
      writeFiles(dir, {
        "src/foo.ts": "export const foo = 1;\n",
        "docs/kb/alpha.md": pageContent({
          summary,
          sources: "src/foo.ts",
          verified: SHA,
          body: "See [foo](../../src/foo.ts).",
        }),
        "CLAUDE.md": `# Claude\n\n${block}\n`,
        "AGENTS.md": `# Agents\n\n${block}\n`,
      });
      const result = lintKb(dir, { git: stubGit() });
      expect(result.skipped).toBe(false);
      expect(result.problems).toEqual([]);
      expect(result.warnings).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects a verified commit that exists outside HEAD history", () => {
    const dir = makeTempDir();
    try {
      const summary = "Fact verified on an unmerged branch.";
      const block = syncedBlock([{ path: "docs/kb/branch-only.md", summary }]);
      writeFiles(dir, {
        "src/foo.ts": "export const foo = 1;\n",
        "docs/kb/branch-only.md": pageContent({
          summary,
          sources: "src/foo.ts",
          verified: SHA,
        }),
        "CLAUDE.md": `# Claude\n\n${block}\n`,
      });

      const { problems } = lintKb(dir, { git: stubGit({ ancestor: false }) });

      expect(problems).toContain(
        "kb: docs/kb/branch-only.md verified 0123456 is not in HEAD's history — re-verify against a commit on it"
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects a verified commit that only this branch has, because a squash-merge drops it (#14231)", () => {
    const dir = makeTempDir();
    try {
      const summary = "Fact verified against a commit on this branch.";
      const block = syncedBlock([{ path: "docs/kb/branch-commit.md", summary }]);
      writeFiles(dir, {
        "src/foo.ts": "export const foo = 1;\n",
        "docs/kb/branch-commit.md": pageContent({
          summary,
          sources: "src/foo.ts",
          verified: SHA,
        }),
        "CLAUDE.md": `# Claude\n\n${block}\n`,
      });

      const { problems } = lintKb(dir, { git: stubGit({ onMain: false }) });
      expect(problems).toEqual([
        "kb: docs/kb/branch-commit.md verified 0123456 is only on this branch and a squash-merge drops it — use `git merge-base origin/main HEAD`",
      ]);

      const shallow = lintKb(dir, { git: stubGit({ onMain: false, shallow: true }) });
      expect(shallow.problems).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("says how to clear a stale page whose stamp is already the merge base (#14231)", () => {
    const dir = makeTempDir();
    try {
      const summary = "Fact whose source changed again.";
      const block = syncedBlock([{ path: "docs/kb/again.md", summary }]);
      writeFiles(dir, {
        "src/foo.ts": "export const foo = 1;\n",
        "docs/kb/again.md": pageContent({ summary, sources: "src/foo.ts", verified: SHA }),
        "CLAUDE.md": `# Claude\n\n${block}\n`,
      });
      const { problems } = lintKb(dir, { git: stubGit({ changed: ["src/foo.ts"] }) });
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain("re-verify it (if the stamp does not change, edit the page)");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reports missing frontmatter, missing required fields, and YAML block scalars", () => {
    const dir = makeTempDir();
    try {
      const block = syncedBlock([
        { path: "docs/kb/no-fm.md", summary: "" },
        { path: "docs/kb/missing-fields.md", summary: "Has summary only." },
        { path: "docs/kb/block-scalar.md", summary: "" },
      ]);
      writeFiles(dir, {
        "docs/kb/no-fm.md": "# No frontmatter\n",
        "docs/kb/missing-fields.md": "---\nsummary: Has summary only.\n---\n",
        "docs/kb/block-scalar.md": [
          "---",
          "summary: |",
          "  line one",
          "  line two",
          `sources: src/a.ts`,
          `verified: ${SHA}`,
          "related:",
          "---",
        ].join("\n"),
        "src/a.ts": "",
        "CLAUDE.md": `# Claude\n\n${block}\n`,
      });
      const { problems } = lintKb(dir, { git: stubGit() });
      expect(
        problems.some((p) => p.includes("no-fm.md") && p.includes("no frontmatter block"))
      ).toBe(true);
      expect(
        problems.some(
          (p) =>
            p.includes("missing-fields.md") && p.includes("missing frontmatter field 'sources'")
        )
      ).toBe(true);
      expect(
        problems.some((p) => p.includes("block-scalar.md") && p.includes("YAML block scalar"))
      ).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("enforces the 200-byte summary cap and 2048-byte managed index budget", () => {
    const dir = makeTempDir();
    try {
      const longSummary = "a".repeat(SUMMARY_CAP + 1);
      const entries = Array.from({ length: 14 }, (_, i) => ({
        path: `docs/kb/p${i}.md`,
        summary: "x".repeat(160),
      }));
      const files = {
        "src/a.ts": "",
        "CLAUDE.md": `# Claude\n\n${syncedBlock([{ path: "docs/kb/long.md", summary: longSummary }, ...entries])}\n`,
      };
      files["docs/kb/long.md"] = pageContent({
        summary: longSummary,
        sources: "src/a.ts",
        verified: SHA,
      });
      for (const e of entries) {
        files[e.path] = pageContent({
          summary: e.summary,
          sources: "src/a.ts",
          verified: SHA,
        });
      }
      writeFiles(dir, files);
      const { problems } = lintKb(dir, { git: stubGit() });
      expect(problems.some((p) => p.includes(`over its ${SUMMARY_CAP}-byte cap`))).toBe(true);
      expect(problems.some((p) => p.includes(`over its ${INDEX_BUDGET}-byte budget`))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("flags missing sources, outside-repo sources, broken related slugs, and broken body links", () => {
    const dir = makeTempDir();
    try {
      const summary = "Link check page.";
      const block = syncedBlock([{ path: "docs/kb/links.md", summary }]);
      writeFiles(dir, {
        "docs/kb/links.md": pageContent({
          summary,
          sources: "src/missing.ts, ../escape.ts",
          verified: SHA,
          related: "ghost-page",
          body: "See [missing](../../src/nope.md) and [ok](https://example.com).",
        }),
        "CLAUDE.md": `# Claude\n\n${block}\n`,
      });
      const { problems } = lintKb(dir, { git: stubGit() });
      expect(
        problems.some((p) => p.includes("'src/missing.ts'") && p.includes("does not exist"))
      ).toBe(true);
      expect(
        problems.some((p) => p.includes("'../escape.ts'") && p.includes("outside the repo"))
      ).toBe(true);
      expect(problems.some((p) => p.includes("'ghost-page'") && p.includes("not a page"))).toBe(
        true
      );
      expect(
        problems.some((p) => p.includes("'../../src/nope.md'") && p.includes("does not exist"))
      ).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("validates symbol-scoped sources in .py files and rejects non-.py or empty symbols", () => {
    const dir = makeTempDir();
    try {
      const summary = "Symbol check page.";
      const block = syncedBlock([{ path: "docs/kb/sym.md", summary }]);
      writeFiles(dir, {
        "tools/mod.py": "class Worker:\n    def run(self):\n        return 1\n",
        "src/mod.ts": "export function run() {}\n",
        "docs/kb/sym.md": pageContent({
          summary,
          sources:
            "tools/mod.py#Worker.run, tools/mod.py#Worker.gone, tools/mod.py#, src/mod.ts#run",
          verified: SHA,
        }),
        "CLAUDE.md": `# Claude\n\n${block}\n`,
      });
      const { problems } = lintKb(dir, { git: stubGit() });
      expect(problems.some((p) => p.includes("Worker.run"))).toBe(false);
      expect(problems.some((p) => p.includes("Worker.gone") && p.includes("does not exist"))).toBe(
        true
      );
      expect(problems.some((p) => p.includes("empty symbol"))).toBe(true);
      expect(problems.some((p) => p.includes("supports .py files only"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("detects orphan pages, ghost index entries, out-of-date summaries, and missing markers", () => {
    const dir = makeTempDir();
    try {
      const staleBlock = [
        INDEX_BEGIN,
        "## Knowledge base",
        "",
        "Non-inferable project knowledge, one page per line. Read a page before changing what its line names.",
        "",
        "- docs/kb/alpha.md: Old summary.",
        "- docs/kb/ghost.md: Gone.",
        INDEX_END,
      ].join("\n");
      writeFiles(dir, {
        "src/a.ts": "",
        "docs/kb/alpha.md": pageContent({
          summary: "New summary.",
          sources: "src/a.ts",
          verified: SHA,
        }),
        "docs/kb/orphan.md": pageContent({
          summary: "Orphan.",
          sources: "src/a.ts",
          verified: SHA,
        }),
        "CLAUDE.md": `# Claude\n\n${staleBlock}\n`,
        "AGENTS.md": "# Agents without KB block\n",
      });
      const { problems } = lintKb(dir, { git: stubGit() });
      expect(problems.some((p) => p.includes("orphan.md") && p.includes("is an orphan"))).toBe(
        true
      );
      expect(
        problems.some((p) => p.includes("docs/kb/ghost.md") && p.includes("does not exist"))
      ).toBe(true);
      expect(problems.some((p) => p.includes("AGENTS.md has no knowledge-base index"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("deduplicates symlinked target files", () => {
    const dir = makeTempDir();
    try {
      const summary = "One fact.";
      const block = syncedBlock([{ path: "docs/kb/a.md", summary }]);
      writeFiles(dir, {
        "src/a.ts": "",
        "docs/kb/a.md": pageContent({ summary, sources: "src/a.ts", verified: SHA }),
        "AGENTS.md": `# Agents\n\n${block}\n`,
      });
      symlinkSync(join(dir, "AGENTS.md"), join(dir, "CLAUDE.md"));
      const { problems } = lintKb(dir, { git: stubGit() });
      expect(problems).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("validates ADR-0125 outside-check age fields offline", () => {
    const dir = makeTempDir();
    try {
      const summary = "Aged fact.";
      const block = syncedBlock([
        { path: "docs/kb/stale-age.md", summary },
        { path: "docs/kb/fresh-age.md", summary },
      ]);
      writeFiles(dir, {
        "src/a.ts": "",
        "docs/kb/stale-age.md": [
          "---",
          `summary: ${summary}`,
          "sources: src/a.ts",
          `verified: ${SHA}`,
          "related:",
          "checked-against: upstream docs",
          "checked: 2026-01-01",
          "max-age: 30d",
          "---",
        ].join("\n"),
        "docs/kb/fresh-age.md": [
          "---",
          `summary: ${summary}`,
          "sources: src/a.ts",
          `verified: ${SHA}`,
          "related:",
          "checked-against: upstream docs",
          "checked: 2026-12-20",
          "max-age: 30d",
          "---",
        ].join("\n"),
        "CLAUDE.md": `# Claude\n\n${block}\n`,
      });
      const { problems } = lintKb(dir, { git: stubGit(), today: "2026-12-24" });
      expect(
        problems.some((p) => p.includes("stale-age.md") && p.includes("past its declared age"))
      ).toBe(true);
      expect(problems.some((p) => p.includes("fresh-age.md"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reports stale sources (blob-free --no-renames), non-SHA verified, and handles shallow clones gracefully", () => {
    const dir = makeTempDir();
    try {
      const summary = "Staleness check.";
      const block = syncedBlock([{ path: "docs/kb/a.md", summary }]);
      writeFiles(dir, {
        "docs/kb/a.md": pageContent({
          summary,
          sources: "src/old.ts",
          verified: SHA,
        }),
        "CLAUDE.md": `# Claude\n\n${block}\n`,
      });

      const calls = [];
      const trackingGit = (args) => {
        calls.push(args);
        return stubGit({ changed: ["src/old.ts"] })(args);
      };
      const stale = lintKb(dir, { git: trackingGit });
      expect(stale.problems.some((p) => p.includes("src/old.ts changed since verified"))).toBe(
        true
      );
      const diffCalls = calls.filter((args) => args.includes("diff"));
      expect(diffCalls.length).toBeGreaterThan(0);
      for (const args of diffCalls) {
        expect(args).toContain("--no-renames");
        expect(args).toContain("--");
      }

      const shallowMissing = lintKb(dir, {
        git: stubGit({ shallow: true, missing: true }),
      });
      expect(shallowMissing.problems.filter((p) => p.includes("shallow"))).toEqual([]);
      expect(shallowMissing.warnings.some((w) => w.includes("shallow clone"))).toBe(true);

      const nonShallowMissing = lintKb(dir, {
        git: stubGit({ shallow: false, missing: true }),
      });
      expect(
        nonShallowMissing.problems.some((p) => p.includes("is not a commit in this repository"))
      ).toBe(true);

      writeFiles(dir, {
        "src/old.ts": "",
        "docs/kb/a.md": pageContent({
          summary,
          sources: "src/old.ts",
          verified: "main",
        }),
      });
      const badSha = lintKb(dir, { git: stubGit() });
      expect(badSha.problems.some((p) => p.includes("is not a commit sha"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("checkKbDrift", () => {
  it("flags dangling paths, interpreter script args, links, slash commands, table drift, and undocumented surfaces", () => {
    const dir = makeTempDir();
    try {
      writeFiles(dir, {
        ".gitignore": "dist/\n",
        ".claude/skills/alpha/SKILL.md": "---\nname: alpha\ndescription: A\n---\n",
        ".claude/skills/beta/SKILL.md": "---\nname: beta\ndescription: B\n---\n",
        ".claude/hooks/one.sh": "",
        ".claude/hooks/two.sh": "",
        "scripts/real.mjs": "",
        "CLAUDE.md": [
          "# Claude",
          "",
          "See `scripts/missing.mjs`, `dist/generated.js`, and [dead](docs/missing.md).",
          "Run `/nonexistent` or `/tmp` or `/tdd`.",
          "Ignored: `scripts/excused.mjs` <!-- drift-ignore: scripts/excused.mjs -->",
          "",
          "```bash",
          "node scripts/missing-cmd.mjs",
          "node scripts/real.mjs",
          "```",
          "",
          "| Skill | Purpose |",
          "| --- | --- |",
          "| `alpha` | ok |",
          "| `ghost` | absent |",
          "",
        ].join("\n"),
      });

      const { findings } = checkKbDrift(dir);
      const msgs = findings.map((f) => f.message);
      expect(msgs.some((m) => m.includes("'scripts/missing.mjs'"))).toBe(true);
      expect(msgs.some((m) => m.includes("'dist/generated.js'"))).toBe(false);
      expect(msgs.some((m) => m.includes("'docs/missing.md'"))).toBe(true);
      expect(msgs.some((m) => m.includes("scripts/excused.mjs"))).toBe(false);
      expect(msgs.some((m) => m.includes("'scripts/missing-cmd.mjs'"))).toBe(true);
      expect(msgs.some((m) => m.includes("'scripts/real.mjs'"))).toBe(false);
      expect(msgs.some((m) => m.includes("/nonexistent"))).toBe(true);
      expect(msgs.some((m) => m.includes("/tmp"))).toBe(false);
      // /tdd is in check-skill-references.mjs DECLARED_NON_REPO_REFERENCES
      expect(msgs.some((m) => m.includes("/tdd"))).toBe(false);
      expect(msgs.some((m) => m.includes("lists skill 'ghost'"))).toBe(true);
      expect(msgs.some((m) => m.includes("skill 'beta'") && m.includes("no skill table"))).toBe(
        true
      );
      expect(msgs.some((m) => m.includes(".claude/hooks/ holds 2 entries"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("ratchets allowlist entries so stale entries fail", () => {
    const dir = makeTempDir();
    try {
      const summary = "Clean page.";
      const block = syncedBlock([{ path: "docs/kb/a.md", summary }]);
      writeFiles(dir, {
        "src/a.ts": "",
        "docs/kb/a.md": pageContent({ summary, sources: "src/a.ts", verified: SHA }),
        "CLAUDE.md": `# Claude\n\n${block}\n`,
        "scripts/kb-drift-allowlist.json": JSON.stringify({
          "dangling-path": { "CLAUDE.md": ["scripts/fixed-already.mjs"] },
        }),
      });
      const result = checkKb(dir, { git: stubGit() });
      expect(result.staleAllowlist).toEqual([
        { rule: "dangling-path", file: "CLAUDE.md", identifier: "scripts/fixed-already.mjs" },
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("check-kb CLI", () => {
  it("exits 0 with a skip message when docs/kb/ is missing", () => {
    const dir = makeTempDir();
    try {
      writeFiles(dir, { "CLAUDE.md": "# Claude\n" });
      const res = spawnSync("node", [CLI, dir], { encoding: "utf8" });
      expect(res.status).toBe(0);
      expect(res.stdout).toMatch(/SKIP.*docs\/kb\//);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exits 0 cleanly on a valid git repo with synced KB and exits 1 when a cited source changes or vanishes", () => {
    const { dir, git, head } = initGitRepo({
      "src/service.ts": "export const x = 1;\n",
      "docs/kb/svc.md": pageContent({
        summary: "Service fact.",
        sources: "src/service.ts",
        verified: SHA_2,
      }),
      "CLAUDE.md": "# Claude\n",
    });
    try {
      const block = syncedBlock([{ path: "docs/kb/svc.md", summary: "Service fact." }]);
      writeFiles(dir, {
        "docs/kb/svc.md": pageContent({
          summary: "Service fact.",
          sources: "src/service.ts",
          verified: head,
        }),
        "CLAUDE.md": `# Claude\n\n${block}\n`,
      });
      git("add", "-A");
      git("commit", "-q", "-m", "add kb");

      const pass = spawnSync("node", [CLI, dir], { encoding: "utf8" });
      expect(pass.status).toBe(0);
      expect(pass.stdout).toContain("PASS:");

      // Mutate cited source -> stale commit check fails closed.
      writeFiles(dir, { "src/service.ts": "export const x = 2;\n" });
      git("add", "-A");
      git("commit", "-q", "-m", "modify service");
      const stale = spawnSync("node", [CLI, dir], { encoding: "utf8" });
      expect(stale.status).toBe(1);
      expect(stale.stdout).toContain("src/service.ts changed since verified");

      // Delete cited source -> missing source fails closed.
      rmSync(join(dir, "src/service.ts"));
      const missing = spawnSync("node", [CLI, dir], { encoding: "utf8" });
      expect(missing.status).toBe(1);
      expect(missing.stdout).toContain("does not exist");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("stays green on main when two PRs stamp the same page from the same base (#14820)", () => {
    const summary = "Service fact.";
    const page = (verified) => pageContent({ summary, sources: "src/service.ts", verified });
    const {
      dir,
      git,
      head: oldBase,
    } = initGitRepo({ "src/service.ts": "export const x = 1;\n", "src/other.ts": "1;\n" });
    const run = () => spawnSync("node", [CLI, dir], { encoding: "utf8" });
    const commit = (message, files) => {
      writeFiles(dir, files);
      git("add", "-A");
      git("commit", "-q", "-m", message);
      return git("rev-parse", "HEAD").trim();
    };
    const setOriginMain = (sha) => git("update-ref", "refs/remotes/origin/main", sha);
    try {
      const block = syncedBlock([{ path: "docs/kb/svc.md", summary }]);
      const base = commit("add kb", {
        "docs/kb/svc.md": page(oldBase),
        "CLAUDE.md": `# Claude\n\n${block}\n`,
      });

      // The first PR's squash stamps the page with the base both PRs started from.
      setOriginMain(commit("first PR", { "docs/kb/svc.md": page(base) }));
      // The second PR stamped it the same way, so its squash only holds the source change.
      const squash = commit("second PR", { "src/service.ts": "export const x = 2;\n" });
      setOriginMain(squash);

      const onMain = run();
      expect(onMain.stdout).toContain("PASS:");
      expect(onMain.status).toBe(0);
      expect(onMain.stderr).toContain("src/service.ts changed since verified");

      // A later PR is not blamed for it either...
      commit("unrelated PR", { "src/other.ts": "2;\n" });
      expect(run().status).toBe(0);

      // ...but one that changes the source itself still has to re-verify the page.
      commit("source PR", { "src/service.ts": "export const x = 3;\n" });
      const stale = run();
      expect(stale.status).toBe(1);
      expect(stale.stdout).toContain("src/service.ts changed since verified");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("advances diff base when the KB page is updated alongside a cited source (squash-merge safe)", () => {
    const {
      dir,
      git,
      head: baseSha,
    } = initGitRepo({
      "src/service.ts": "export const x = 1;\n",
      "docs/kb/svc.md": pageContent({
        summary: "Service fact.",
        sources: "src/service.ts",
        verified: SHA_2,
      }),
      "CLAUDE.md": "# Claude\n",
    });
    try {
      const block = syncedBlock([{ path: "docs/kb/svc.md", summary: "Service fact." }]);
      writeFiles(dir, {
        "docs/kb/svc.md": pageContent({
          summary: "Service fact.",
          sources: "src/service.ts",
          verified: baseSha,
        }),
        "CLAUDE.md": `# Claude\n\n${block}\n`,
      });
      git("add", "-A");
      git("commit", "-q", "-m", "add kb");

      // Source edited without touching the KB page -> stale.
      writeFiles(dir, { "src/service.ts": "export const x = 2;\n" });
      git("add", "-A");
      git("commit", "-q", "-m", "edit source only");
      const stale1 = spawnSync("node", [CLI, dir], { encoding: "utf8" });
      expect(stale1.status).toBe(1);
      expect(stale1.stdout).toContain("src/service.ts changed since verified");

      // Source edited AND KB page updated in the same commit (verified stays at baseSha) -> PASS.
      writeFiles(dir, {
        "src/service.ts": "export const x = 3;\n",
        "docs/kb/svc.md": pageContent({
          summary: "Service fact.",
          sources: "src/service.ts",
          verified: baseSha,
          body: "Updated for x = 3.",
        }),
      });
      git("add", "-A");
      git("commit", "-q", "-m", "co-update source and kb");
      const coUpdateSha = git("rev-parse", "HEAD").trim();
      const coUpdated = spawnSync("node", [CLI, dir], { encoding: "utf8" });
      expect(coUpdated.status).toBe(0);
      expect(coUpdated.stdout).toContain("PASS:");

      // Follow-up commit edits source without touching KB page -> stale against coUpdateSha.
      writeFiles(dir, { "src/service.ts": "export const x = 4;\n" });
      git("add", "-A");
      git("commit", "-q", "-m", "edit source after co-update");
      const stale2 = spawnSync("node", [CLI, dir], { encoding: "utf8" });
      expect(stale2.status).toBe(1);
      expect(stale2.stdout).toContain(
        `src/service.ts changed since verified ${coUpdateSha.slice(0, 7)}`
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // #13797: #13752, #13766 and #13749 each made the page edit #13747 had already
  // merged. Squash dropped their page hunk and kept the source change.
  it("fails a branch whose identical page edit already merged, once it takes main", () => {
    const page = (verified) =>
      pageContent({ summary: "Service fact.", sources: "src/a.ts, src/b.ts", verified });
    const { dir, git, head } = initGitRepo({
      "src/a.ts": "export const a = 1;\n",
      "src/b.ts": "export const b = 1;\n",
    });
    const commit = (files, message) => {
      writeFiles(dir, files);
      git("add", "-A");
      git("commit", "-q", "-m", message);
    };
    const lint = () => spawnSync("node", [CLI, dir], { encoding: "utf8" });
    try {
      const block = syncedBlock([{ path: "docs/kb/svc.md", summary: "Service fact." }]);
      commit({ "docs/kb/svc.md": page(head), "CLAUDE.md": `# Claude\n\n${block}\n` }, "add kb");
      const reverified = git("rev-parse", "HEAD").trim();
      const main = git("rev-parse", "--abbrev-ref", "HEAD").trim();

      git("checkout", "-q", "-b", "second");
      commit(
        { "src/b.ts": "export const b = 2;\n", "docs/kb/svc.md": page(reverified) },
        "second pr"
      );
      expect(lint().status).toBe(0);

      git("checkout", "-q", main);
      commit(
        { "src/a.ts": "export const a = 2;\n", "docs/kb/svc.md": page(reverified) },
        "first pr"
      );

      // Update the branch, then build what CI tests: a merge whose first parent is main.
      git("checkout", "-q", "second");
      git("merge", "-q", "--no-edit", main);
      git("checkout", "-q", "-b", "merge-ref", main);
      git("merge", "-q", "--no-ff", "--no-edit", "second");
      const updated = lint();
      expect(updated.status).toBe(1);
      expect(updated.stdout).toContain("src/b.ts changed since verified");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
