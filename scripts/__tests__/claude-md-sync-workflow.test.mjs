import { describe, it, expect, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const WORKFLOW = readFileSync(resolve(ROOT, ".github/workflows/claude-md-sync.yml"), "utf8");

/**
 * The `Create sync issue` step files an issue, which died with
 * `Resource not accessible by integration (createIssue)` on every run that had
 * something to report (2026-09-21, 09-28, 10-12): the workflow-level
 * `permissions:` block never granted `issues: write`. Green runs were only the
 * weeks with nothing to say.
 *
 * Textual parsing, matching ci-docs-format-gate.test.mjs and pulumi-cli-pin.test.mjs.
 */
describe("claude-md-sync.yml", () => {
  it("grants issues: write to the job that files the sync issue", () => {
    expect(WORKFLOW).toMatch(/name: Create sync issue/);
    const block = WORKFLOW.match(/^permissions:\n((?: {2}\S.*\n)+)/m);
    expect(block, "no top-level permissions block").not.toBeNull();
    expect(block[1]).toMatch(/^ {2}issues:\s*write\s*$/m);
    expect(block[1]).toMatch(/^ {2}contents:\s*write\s*$/m);
    expect(block[1]).toMatch(/^ {2}pull-requests:\s*write\s*$/m);
  });

  // A week with no new entries is normal, so the CLAUDE.md reference check must
  // not depend on there being one.
  it("runs the drift check whether or not there are new learnings", () => {
    const step = stepBlock("Check if CLAUDE.md references are current");
    expect(step).not.toMatch(/^\s+if:/m);
    expect(WORKFLOW).not.toMatch(/actions\/setup-node@.*\n\s+if:/);
  });
});

function stepBlock(name) {
  const start = WORKFLOW.indexOf(`- name: ${name}\n`);
  expect(start, `no step named ${name}`).toBeGreaterThan(-1);
  const end = WORKFLOW.indexOf("\n      - ", start + 1);
  return WORKFLOW.slice(start, end === -1 ? undefined : end);
}

/** The shell body of a step's `run: |` block, dedented. */
function runScript(name) {
  const body = stepBlock(name).split(/^ {8}run: \|\n/m)[1];
  expect(body, `step ${name} has no run block`).toBeDefined();
  return body.replace(/^ {10}/gm, "");
}

/**
 * #11311: the scan listed every file *touched* in the window, so one monthly
 * review commit (#11037) that annotated and archived old entries was reported as
 * 14 "new learnings". Runs the real step script against a throwaway repo.
 */
describe("claude-md-sync.yml scan step", () => {
  const repos = [];
  afterEach(() => {
    repos.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
  });

  const OLD_DATE = "2020-01-01T00:00:00Z";
  const lesson = (title) =>
    `# ${title}\n\n${Array.from({ length: 10 }, (_, i) => `${title} line ${i}`).join("\n")}\n`;

  function makeRepo() {
    const dir = mkdtempSync(join(tmpdir(), "claude-md-sync-"));
    repos.push(dir);
    git(dir, ["init", "--quiet"]);
    return dir;
  }

  function git(dir, args, date) {
    // Drop inherited GIT_* so a hook-driven test run cannot redirect these
    // commands at the real repository.
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))
    );
    if (date) Object.assign(env, { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
    const config = ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.hooksPath=/dev/null"];
    execFileSync("git", [...config, ...args], { cwd: dir, env, stdio: "pipe" });
  }

  function write(dir, path, content) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }

  function commit(dir, message, date) {
    git(dir, ["add", "."], date);
    git(dir, ["commit", "--quiet", "-m", message], date);
  }

  function scan(dir) {
    const output = join(dir, ".github-output");
    writeFileSync(output, "");
    execFileSync("bash", ["-e", "-c", runScript("Scan for new reflections and memory entries")], {
      cwd: dir,
      env: { PATH: process.env.PATH, GITHUB_OUTPUT: output },
      stdio: "pipe",
    });
    const text = readFileSync(output, "utf8");
    const files = text.match(/^files<<FILES_EOF\n([\s\S]*?)\nFILES_EOF$/m);
    return {
      hasUpdates: text.includes("has_updates=true"),
      files: files ? files[1].split("\n") : [],
    };
  }

  function repoWithOldEntries() {
    const dir = makeRepo();
    write(dir, ".claude/memory/README.md", lesson("memory readme"));
    write(dir, ".claude/memory/corrections/edited.md", lesson("edited"));
    write(dir, ".claude/memory/corrections/moved.md", lesson("moved"));
    write(dir, ".claude/reflections/RCA-old.md", lesson("rca"));
    write(dir, "docs/reflections/old.md", lesson("docs"));
    commit(dir, "old entries", OLD_DATE);
    return dir;
  }

  it("reports nothing when old entries are only edited or archived", () => {
    const dir = repoWithOldEntries();
    for (const path of [
      ".claude/memory/README.md",
      ".claude/memory/corrections/edited.md",
      ".claude/reflections/RCA-old.md",
      "docs/reflections/old.md",
    ]) {
      write(dir, path, `${readFileSync(join(dir, path), "utf8")}\nVerification note.\n`);
    }
    mkdirSync(join(dir, ".claude/memory/archive/corrections"), { recursive: true });
    git(dir, [
      "mv",
      ".claude/memory/corrections/moved.md",
      ".claude/memory/archive/corrections/moved.md",
    ]);
    commit(dir, "monthly review");

    expect(scan(dir)).toEqual({ hasUpdates: false, files: [] });
  });

  it("reports entries added in the window, from all three directories", () => {
    const dir = repoWithOldEntries();
    write(dir, ".claude/memory/corrections/new.md", lesson("new correction"));
    write(dir, ".claude/reflections/RCA-new.md", lesson("new rca"));
    write(dir, "docs/reflections/new.md", lesson("new reflection"));
    commit(dir, "capture");

    expect(scan(dir)).toEqual({
      hasUpdates: true,
      files: [
        ".claude/memory/corrections/new.md",
        ".claude/reflections/RCA-new.md",
        "docs/reflections/new.md",
      ],
    });
  });

  it("ignores newly added READMEs and files added straight into the archive", () => {
    const dir = repoWithOldEntries();
    write(dir, ".claude/reflections/README.md", lesson("reflections readme"));
    write(dir, "docs/reflections/README.md", lesson("docs readme"));
    write(dir, ".claude/memory/archive/corrections/rewritten.md", lesson("rewritten"));
    commit(dir, "readmes and archive");

    expect(scan(dir)).toEqual({ hasUpdates: false, files: [] });
  });

  // #11338: an entry added and then renamed within the same scan window used
  // to vanish entirely — `--diff-filter=A` matched only the add commit (whose
  // path, `new.md`, no longer exists on disk after the rename), and the
  // rename commit's `R` status was filtered out, so the renamed path
  // (`renamed.md`) was never in the list either.
  it("lists an entry renamed within the same window under its current path", () => {
    const dir = repoWithOldEntries();
    write(dir, ".claude/reflections/added.md", lesson("added then renamed"));
    commit(dir, "add new entry");
    git(dir, ["mv", ".claude/reflections/added.md", ".claude/reflections/renamed.md"]);
    commit(dir, "rename new entry");

    expect(scan(dir)).toEqual({
      hasUpdates: true,
      files: [".claude/reflections/renamed.md"],
    });
  });
});

/**
 * #11338: with drift but no new entries, the filed issue still claimed the
 * scan "found new reflections and memory entries" and told reviewers to
 * merge "captured learnings" that don't exist. Runs the body-generation
 * block of the `Create sync issue` step directly (it only writes a file; no
 * `gh`/`node` call to stub).
 */
describe("claude-md-sync.yml sync issue body", () => {
  function bodyGenerationScript() {
    const step = runScript("Create sync issue");
    const match = step.match(/^\{\n([\s\S]*?)\n\} > \/tmp\/sync-body\.md/m);
    expect(match, "no body-generation block").not.toBeNull();
    return match[1];
  }

  function renderBody({ learnings = "", drift = "", since = "2026-01-01T00:00:00Z" }) {
    const output = execFileSync("bash", ["-e", "-c", bodyGenerationScript()], {
      env: { PATH: process.env.PATH, LEARNINGS: learnings, DRIFT: drift, SINCE: since },
      stdio: "pipe",
    });
    return output.toString("utf8");
  }

  it("does not claim new learnings when only drift was found", () => {
    const body = renderBody({ drift: "- some drift item\n" });

    expect(body).not.toMatch(/found new reflections and memory entries/);
    expect(body).not.toMatch(/captured learnings/);
  });

  it("still claims new learnings when there are some", () => {
    const body = renderBody({ learnings: "- **foo**: bar\n" });

    expect(body).toMatch(/found new reflections and memory entries/);
    expect(body).toMatch(/captured learnings/);
  });
});
