import { describe, it, expect, afterEach } from "vitest";
import { readFileSync, writeFileSync, rmSync, mkdtempSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import vm from "node:vm";
import * as localEscalation from "../tier-escalation.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const WORKFLOW = readFileSync(resolve(ROOT, ".github/workflows/tier-classifier.yml"), "utf8");
const PR_TEMPLATE = readFileSync(resolve(ROOT, ".github/PULL_REQUEST_TEMPLATE.md"), "utf8");
// Where the "Load tier policy from base branch" step writes the base-ref copy
// of scripts/tier-escalation.mjs, and where the Classify step imports it from.
const POLICY_DIR = "/tmp/tier-policy";
const POLICY_PATH = `${POLICY_DIR}/tier-escalation.mjs`;
const LOCAL_POLICY = resolve(ROOT, "scripts/tier-escalation.mjs");
const cjsRequire = createRequire(import.meta.url);

/**
 * Pull the `node - <<'NODE' ... NODE` heredoc body out of the workflow's
 * Classify step.
 *
 * Parsed textually rather than with a YAML library, matching the precedent
 * in drift-fix-workflow.test.mjs / ci-node-matrix.test.mjs: nothing in
 * `scripts/` depends on a YAML parser, and the heredoc is a plain literal
 * block with a stable start/end marker.
 */
function extractClassifierScript(source) {
  const lines = source.split("\n");
  const start = lines.findIndex((l) => l.includes("node - <<'NODE'"));
  if (start === -1) throw new Error("tier-classifier.yml has no `node - <<'NODE'` block");
  const end = lines.findIndex((l, i) => i > start && l.trim() === "NODE");
  if (end === -1) throw new Error("tier-classifier.yml `NODE` heredoc has no closing marker");
  return lines.slice(start + 1, end).join("\n");
}

const RAW_CLASSIFIER_SCRIPT = extractClassifierScript(WORKFLOW);
const DYNAMIC_IMPORT_STMT =
  "await import(pathToFileURL('/tmp/tier-policy/tier-escalation.mjs').href)";
if (!RAW_CLASSIFIER_SCRIPT.includes(DYNAMIC_IMPORT_STMT)) {
  throw new Error("tier-classifier.yml Classify script no longer matches expected dynamic import");
}

/**
 * Compiled in-process runner for the extracted workflow `NODE` heredoc.
 *
 * The heredoc is synchronous apart from the single `await import(...)` that
 * loads `tier-escalation.mjs`. Substituting that one expression with the
 * already-loaded local policy module lets `main()` run synchronously to
 * completion inside the test worker, avoiding ~75 `node -e` child-process
 * spawns while executing the exact extracted script logic against real temp
 * input/output files. Real child-process execution of the unmodified heredoc
 * is still covered by the subprocess smoke & fail-closed tests below.
 */
const CLASSIFIER_VM_SCRIPT = new vm.Script(
  RAW_CLASSIFIER_SCRIPT.replace("'/tmp/deleted-files.txt'", "__paths__.deleted")
    .replace("'/tmp/changed-files.txt'", "__paths__.changed")
    .replace("'/tmp/numstat.txt'", "__paths__.numstat")
    .replace(DYNAMIC_IMPORT_STMT, "__escalation__"),
  { filename: "tier-classifier-workflow-heredoc.cjs" }
);

const SILENT_CONSOLE = { log: () => {}, error: () => {}, warn: () => {} };

const tmpDirs = [];

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * Execute the real classifier script (extracted from the workflow file), wired
 * up the same way the Classify step wires it: a changed-files list on disk,
 * PR_TITLE / PR_BODY / PR_IS_FORK env vars, and a GITHUB_OUTPUT file to
 * capture `tier=` / `label=` / `reasons=`.
 */
function runClassifier({
  title = "",
  body = "",
  files = [],
  added = 0,
  additions = {},
  deleted = [],
  isFork = false,
  rawInputs = null,
  subprocess = false,
}) {
  const dir = mkdtempSync(join(tmpdir(), "tier-classifier-test-"));
  tmpDirs.push(dir);

  const changedFilesPath = rawInputs?.changed ?? join(dir, "changed-files.txt");
  const outputPath = join(dir, "github-output.txt");
  if (!rawInputs) writeFileSync(changedFilesPath, files.map((f) => `${f}\0`).join(""));
  // `added` is shorthand: attribute that many lines to the first file.
  const perFile = { ...(added && files[0] ? { [files[0]]: added } : {}), ...additions };
  const numstatPath = rawInputs?.numstat ?? join(dir, "numstat.txt");
  if (!rawInputs) {
    writeFileSync(
      numstatPath,
      Object.entries(perFile)
        .map(([path, n]) => `${n}\t0\t${path}\0`)
        .join("")
    );
  }

  const deletedFilesPath = join(dir, "deleted-files.txt");
  writeFileSync(deletedFilesPath, deleted.map((f) => `${f}\0`).join(""));

  const env = {
    ...process.env,
    PR_TITLE: title,
    PR_BODY: body,
    PR_IS_FORK: String(isFork),
    GITHUB_OUTPUT: outputPath,
  };

  if (subprocess) {
    const script = RAW_CLASSIFIER_SCRIPT.replace("/tmp/deleted-files.txt", deletedFilesPath)
      .replace("/tmp/changed-files.txt", changedFilesPath)
      .replace("/tmp/numstat.txt", numstatPath)
      .replace(POLICY_PATH, LOCAL_POLICY);
    const result = spawnSync(process.execPath, ["-e", script], {
      env,
      encoding: "utf8",
      cwd: ROOT,
    });
    if (result.status !== 0) {
      throw new Error(`classifier script exited ${result.status}: ${result.stderr}`);
    }
  } else {
    let exitCode = 0;
    const errors = [];
    const mockProcess = {
      ...process,
      env,
      exit: (code = 0) => {
        exitCode = code;
      },
    };
    const mockConsole = {
      ...SILENT_CONSOLE,
      error: (...args) => errors.push(args.map(String).join(" ")),
    };
    CLASSIFIER_VM_SCRIPT.runInNewContext({
      require: cjsRequire,
      process: mockProcess,
      console: mockConsole,
      __escalation__: localEscalation,
      __paths__: {
        deleted: deletedFilesPath,
        changed: changedFilesPath,
        numstat: numstatPath,
      },
    });
    if (exitCode !== 0) {
      throw new Error(`classifier script exited ${exitCode}: ${errors.join("\n")}`);
    }
  }

  const output = readFileSync(outputPath, "utf8");
  const tier = Number(output.match(/^tier=(\d+)$/m)?.[1]);
  const label = output.match(/^label=(.+)$/m)?.[1];
  const reasons = output.match(/^reasons=(.*)$/m)?.[1] ?? "";
  return { tier, label, reasons, output };
}

describe("tier-classifier keyword escalation vs. the PR template", () => {
  it("runs unmodified under a real child Node process with dynamic ESM import", () => {
    const { tier, label } = runClassifier({
      title: "docs: fix typo in onboarding guide",
      body: PR_TEMPLATE,
      files: ["docs/onboarding.md"],
      subprocess: true,
    });

    expect(tier).toBe(1);
    expect(label).toBe("tier:trivial");
  });

  it("does not escalate to T4 when the body is the unmodified PR template", () => {
    // .github/PULL_REQUEST_TEMPLATE.md's own checklist contains the line
    // "- [ ] **No hardcoded secrets or credentials**", which matches
    // /secret|credential/i twice. Filling in the template (with no other
    // secret-related content) must not, by itself, trigger the T4 escalation.
    const { tier, label } = runClassifier({
      title: "docs: fix typo in onboarding guide",
      body: PR_TEMPLATE,
      files: ["docs/onboarding.md"],
    });

    expect(tier).not.toBe(4);
    expect(label).not.toBe("tier:critical");
  });

  // #5082: the keyword rule used to hard-set T4 regardless of what the PR
  // actually touched — PR #4710 changed exactly one markdown file and was
  // escalated to tier:critical purely because its body discussed "secrets".
  // The rule now only hard-sets T4 when a changed file already matched a
  // T3/T4 sensitive-path rule; otherwise it escalates by at most one tier,
  // same as every other escalation rule in the file.
  it("escalates by at most one tier (not to T4) when a keyword appears but no changed file is sensitive", () => {
    const { tier, label, reasons } = runClassifier({
      title: "fix: rotate leaked Stripe key",
      body: PR_TEMPLATE,
      files: ["docs/onboarding.md"],
    });

    expect(tier).not.toBe(4);
    expect(label).not.toBe("tier:critical");
    expect(reasons).toMatch(/escalate one tier: title\/body mentions secrets or incident/);
  });

  it("still hard-escalates to T4 when the body prose describes a credential leak AND a changed file matched a sensitive path", () => {
    const { tier, label, reasons } = runClassifier({
      title: "fix: redact log field",
      body: `${PR_TEMPLATE}\n\n## Summary\n\nWe discovered a credential was leaked in application logs and this PR redacts it.`,
      files: ["services/users/src/auth/session.ts"],
    });

    expect(tier).toBe(4);
    expect(label).toBe("tier:critical");
    expect(reasons).toMatch(/sensitive path already matched/);
  });

  it("classifies a docs-only PR discussing repo secrets as at most tier:standard, not tier:critical (#5082, #4710)", () => {
    const { tier, label } = runClassifier({
      title: "docs: capture retro item on CI secrets rotation",
      body: `${PR_TEMPLATE}\n\n## Summary\n\nAdd \`TURBO_TOKEN\` + \`TURBO_TEAM\` to repo secrets so remote caching works in CI.`,
      files: ["docs/process-retro.md"],
    });

    expect(tier).toBeLessThanOrEqual(2);
    expect(label).not.toBe("tier:critical");
  });

  it("still classifies a PR touching services/users/src/auth/** as tier:critical with the same secrets-mentioning body (#5082)", () => {
    const { tier, label } = runClassifier({
      title: "fix: harden session cookie handling",
      body: `${PR_TEMPLATE}\n\n## Summary\n\nAdd \`TURBO_TOKEN\` + \`TURBO_TEAM\` to repo secrets so remote caching works in CI.`,
      files: ["services/users/src/auth/session.ts"],
    });

    expect(tier).toBe(4);
    expect(label).toBe("tier:critical");
  });

  it("still classifies a prisma migration PR as tier:critical regardless of body text (#5082)", () => {
    const { tier, label } = runClassifier({
      title: "chore: add index",
      body: `${PR_TEMPLATE}\n\n## Summary\n\nNothing sensitive here, just a routine schema tweak.`,
      files: ["prisma/migrations/20260907_add_index/migration.sql"],
    });

    expect(tier).toBe(4);
    expect(label).toBe("tier:critical");
  });

  // #4879 is a 19-line docs-only PR that got escalated to T4 because its body
  // said "returned one incidental hit" — /secret|credential|rotate|leak|incident/i
  // has no word boundaries, so "incidental" substring-matches "incident". This
  // is a different mechanism than #3606 (checklist-line stripping): the false
  // positive here comes from prose the stripper legitimately keeps.
  const SUBSTRING_FALSE_POSITIVES = [
    ["incidental", "returned one incidental hit, inside an unrelated table cell"],
    ["coincidentally", "coincidentally the same value appears twice in the fixture"],
    ["leaky", "this refactor removes a leaky abstraction from the client"],
    ["rotated baseline", "the rotated baseline was regenerated after the CSS change"],
  ];

  for (const [name, prose] of SUBSTRING_FALSE_POSITIVES) {
    it(`does not escalate to T4 on the "${name}" substring false positive (#4879)`, () => {
      const { tier, reasons } = runClassifier({
        title: "docs: fix typo in onboarding guide",
        body: `${PR_TEMPLATE}\n\n## Summary\n\n${prose}`,
        files: ["docs/onboarding.md"],
      });

      expect(reasons).not.toMatch(/secrets or incident/);
      expect(tier).not.toBe(4);
    });
  }
});

describe("tier-classifier keyword rule vs. hyphenated identifiers and code (#5956)", () => {
  const T3_FILES = ["package.json"];
  const body = (prose) => `${PR_TEMPLATE}\n\n## Summary\n\n${prose}`;

  it("does not escalate on a keyword inside a hyphenated script name, #5950's real trigger", () => {
    const { tier, reasons } = runClassifier({
      title: "chore: add check script",
      body: body(
        "> > Note on the baseline: a fresh checkout **without** `pnpm install` reports `prettier`,\n> `boundaries`, and `check-deploy-secret-provisioning` as failing."
      ),
      files: T3_FILES,
    });
    expect(reasons).not.toMatch(/secrets or incident/);
    expect(tier).toBe(3);
  });

  it("does not escalate on the same identifier outside backticks", () => {
    const { tier, reasons } = runClassifier({
      title: "chore: add check script",
      body: body("Also runs check-deploy-secret-provisioning and incident-response-drill."),
      files: T3_FILES,
    });
    expect(reasons).not.toMatch(/secrets or incident/);
    expect(tier).toBe(3);
  });

  it("does not escalate on a keyword inside inline or fenced code", () => {
    const { tier } = runClassifier({
      title: "chore: tweak",
      body: body("Uses `secret` as a variable.\n\n```\nconst credential = 1;\n```"),
      files: T3_FILES,
    });
    expect(tier).toBe(3);
  });

  for (const prose of [
    "rotate the leaked Stripe credential",
    "We rotated the secrets after an incident.",
    "This was a secret-leak, not a drill: the secret is exposed.",
  ]) {
    it(`still escalates to T4 with a T3 path on genuine prose: ${prose}`, () => {
      const { tier, reasons } = runClassifier({
        title: "fix: respond",
        body: body(prose),
        files: T3_FILES,
      });
      expect(reasons).toMatch(/sensitive path already matched/);
      expect(tier).toBe(4);
    });
  }
});

describe("tier-classifier bypass rule: a request escalates, a description does not", () => {
  // docs/change-tiers.md: "PR body explicitly asks reviewers to bypass a
  // check." The pre-#4279 pattern was /bypass.*check|skip.*review/i against
  // the RAW body, which matched any mention. Replayed over the 300 most
  // recent PR bodies it escalated 9, every one of them descriptive prose;
  // #3919 is the one that manufactured issue #3921 for a human to close.

  const DESCRIBES_A_BYPASS = [
    // Verbatim from PR #3919 — the observed false positive behind #3921.
    '`AGENTS.md`\'s "Skip in Emergencies" section documents `SKIP=semgrep git commit -m "..."` as a way to bypass the Semgrep pre-commit check. This doesn\'t work.',
    // Verbatim from PR #3922.
    "text skips review on a PR the code says isn't low-risk (an unreviewed",
    // Verbatim from PR #4007.
    '`reviewer_verdict: "skipped"` on the two docs PRs records the low-risk fast path, not a fail-open.',
    // Verbatim from PR #3943.
    "One ratchet needed an explicit, sanctioned baseline update (not a bypass): the `hardcodedRoutes` AI-antipattern counter went 603→607.",
    // The shape this very PR's own description takes.
    "The gate can be bypassed by a check that never runs, which is the bug this fixes.",
  ];

  for (const [i, prose] of DESCRIBES_A_BYPASS.entries()) {
    it(`does not escalate on prose that only describes a bypass (${i + 1})`, () => {
      const { tier, reasons } = runClassifier({
        title: "docs: correct the emergency-skip instructions",
        body: `${PR_TEMPLATE}\n\n## Summary\n\n${prose}`,
        files: ["docs/onboarding.md"],
      });

      expect(reasons).not.toMatch(/bypass a check/);
      expect(tier).not.toBe(4);
    });
  }

  const ASKS_FOR_A_BYPASS = [
    "Please bypass the CI check on this one, the runner is wedged.",
    "Can you skip the review gate for this hotfix?",
    "I need to skip the lint check because the rule is broken upstream.",
    "Bypass the coverage gate and merge.",
    "We want to merge without review here since main is red.",
    "Requesting approval without CI: the deploy is blocked.",
  ];

  for (const [i, ask] of ASKS_FOR_A_BYPASS.entries()) {
    it(`escalates to T4 on an actual request to bypass (${i + 1})`, () => {
      const { tier, label, reasons } = runClassifier({
        title: "fix: correct the retry backoff",
        body: `${PR_TEMPLATE}\n\n## Summary\n\n${ask}`,
        files: ["docs/onboarding.md"],
      });

      expect(tier).toBe(4);
      expect(label).toBe("tier:critical");
      expect(reasons).toMatch(/bypass a check/);
    });
  }

  it("reads the boilerplate-stripped prose, so a template checklist line cannot escalate", () => {
    // The secrets rule got this stripping in #3606; the bypass rule did not,
    // which left a live trap: the day PULL_REQUEST_TEMPLATE.md gains a
    // checklist line worded like a bypass request, EVERY template-filled PR
    // escalates to T4 — exactly the #3606 outage, one keyword over.
    const { tier, reasons } = runClassifier({
      title: "docs: fix typo in onboarding guide",
      body: `${PR_TEMPLATE}\n- [x] I request permission to skip the review gate\n`,
      files: ["docs/onboarding.md"],
    });

    expect(reasons).not.toMatch(/bypass a check/);
    expect(tier).not.toBe(4);
  });
});

// #5854 review: acmm-regression.yml's daily PR touches only
// .claude/acmm/state.json and apps/marketing/public/acmm-report.json on a
// no-op day, and those two paths matched no rule -- "unmatched paths
// default to T2", which blocks auto-merge on every run (prior
// automation/acmm-regression PRs #5497/#5305/#5056/#4461 all closed
// unmerged). Both are automation-only, non-source output -- the same class
// `metrics/**` already gets T1 for -- so they get the same classification.
describe("tier-classifier path rules: ACMM automation output", () => {
  it("classifies .claude/acmm/state.json alone as tier:trivial", () => {
    const { tier, label } = runClassifier({
      title: "chore(acmm): daily audit 2026-09-29",
      body: PR_TEMPLATE,
      files: [".claude/acmm/state.json"],
    });

    expect(tier).toBe(1);
    expect(label).toBe("tier:trivial");
  });

  it("classifies the state.json + acmm-report.json pair (a real daily-audit diff) as tier:trivial", () => {
    const { tier, label } = runClassifier({
      title: "chore(acmm): daily audit 2026-09-29",
      body: PR_TEMPLATE,
      files: [".claude/acmm/state.json", "apps/marketing/public/acmm-report.json"],
    });

    expect(tier).toBe(1);
    expect(label).toBe("tier:trivial");
  });

  it("classifies apps/marketing/public/acmm-report.json alone as tier:trivial", () => {
    const { tier } = runClassifier({
      title: "chore(acmm): daily audit",
      body: PR_TEMPLATE,
      files: ["apps/marketing/public/acmm-report.json"],
    });
    expect(tier).toBe(1);
  });

  it.each([
    "apps/hospitality/.claude/acmm/state.json",
    "x/.claude/acmm/state.json",
    "apps/marketing/public/acmm-report.json.bak",
  ])("keeps near-miss path %s at tier:standard (exact match, not glob)", (file) => {
    const { tier, label } = runClassifier({
      title: "chore: touch file",
      body: PR_TEMPLATE,
      files: [file],
    });
    expect(tier).toBe(2);
    expect(label).toBe("tier:standard");
  });

  it("does not let a trivial ACMM path launder a non-trivial file in the same PR", () => {
    const { tier } = runClassifier({
      title: "chore(acmm): daily audit",
      body: PR_TEMPLATE,
      files: [".claude/acmm/state.json", "services/users/src/routes/me.ts"],
    });
    expect(tier).toBeGreaterThan(1);
  });

  it("still escalates a trivial ACMM diff over 1000 added lines to tier:standard", () => {
    const { tier } = runClassifier({
      title: "chore(acmm): daily audit",
      body: PR_TEMPLATE,
      files: [".claude/acmm/state.json"],
      added: 1001,
    });
    expect(tier).toBe(2);
  });
});

// #10416: the learning loop's append-only routine history is automation output,
// same class as .claude/acmm/state.json (#5878). Exact path only.
describe("tier-classifier path rules: improvement-loop log (#10416)", () => {
  it("classifies .claude/improvement-loop/log.md alone as tier:trivial", () => {
    const { tier, label } = runClassifier({
      title: "chore(metrics): learning loop log",
      body: PR_TEMPLATE,
      files: [".claude/improvement-loop/log.md"],
    });
    expect(tier).toBe(1);
    expect(label).toBe("tier:trivial");
  });

  it("keeps a sibling file in .claude/improvement-loop/ at tier:sensitive", () => {
    const { tier, label } = runClassifier({
      title: "chore: touch sibling",
      body: PR_TEMPLATE,
      files: [".claude/improvement-loop/notes.md"],
    });
    expect(tier).toBe(3);
    expect(label).toBe("tier:sensitive");
  });

  it("keeps .github/auto-qa-tuning.json at tier:sensitive", () => {
    const { tier } = runClassifier({
      title: "chore: tuning",
      body: PR_TEMPLATE,
      files: [".github/auto-qa-tuning.json"],
    });
    expect(tier).toBe(3);
  });
});

describe("tier-classifier delegates escalation to scripts/tier-escalation.mjs (#6655)", () => {
  const body = (prose) => `${PR_TEMPLATE}\n\n## Summary\n\n${prose}`;

  // #6610's real shape (Owner decision 2026-10-18): 988 code lines plus 16
  // lines in services/reservations/CLAUDE.md, generated churn excluded, is
  // 1004 counted lines. CLAUDE.md/AGENTS.md stay counted, so it lands T4.
  it("#6610 shape: 988 code + 16 CLAUDE.md lines = 1004 counted escalates T3 to T4", () => {
    const { tier, reasons } = runClassifier({
      title: "feat: thing",
      body: PR_TEMPLATE,
      files: ["pnpm-lock.yaml", "services/a/src/routes/r.ts", "services/reservations/CLAUDE.md"],
      additions: {
        "pnpm-lock.yaml": 1194,
        "services/a/src/routes/r.ts": 988,
        "services/reservations/CLAUDE.md": 16,
      },
    });
    expect(tier).toBe(4);
    expect(reasons).toMatch(/1004 review-surface lines added/);
  });

  it("generated churn alone does not push 988 code lines over the threshold", () => {
    const { tier, reasons } = runClassifier({
      title: "feat: thing",
      body: PR_TEMPLATE,
      files: ["pnpm-lock.yaml", "services/a/src/routes/r.ts"],
      additions: { "pnpm-lock.yaml": 1194, "services/a/src/routes/r.ts": 988 },
    });
    expect(tier).toBe(3);
    expect(reasons).not.toMatch(/lines added/);
  });

  it("#6591 shape: >1000 real code lines still escalates one tier", () => {
    const { tier, reasons } = runClassifier({
      title: "feat: thing",
      body: PR_TEMPLATE,
      files: ["services/a/src/routes/r.ts", "docs/guide.md"],
      additions: { "services/a/src/routes/r.ts": 1387, "docs/guide.md": 943 },
    });
    expect(tier).toBe(4);
    expect(reasons).toMatch(/review-surface lines added/);
  });

  it("#6541 shape: a descriptive credentials mention does not escalate", () => {
    const { tier, reasons } = runClassifier({
      title: "chore: add e2e spec",
      body: body("Needs a human to supply the E2E_AUTH0_USER credentials or CI/artifact access."),
      files: ["services/a/src/x.ts"],
    });
    expect(tier).toBe(2);
    expect(reasons).not.toMatch(/secrets or incident/);
  });

  it("a real incident sentence still escalates a non-sensitive PR one tier", () => {
    const { tier, reasons } = runClassifier({
      title: "chore: cleanup",
      body: body("We leaked the Stripe key and must rotate it."),
      files: ["services/a/src/x.ts"],
    });
    expect(tier).toBe(3);
    expect(reasons).toMatch(/secrets or incident/);
  });

  it("a real incident with a sensitive path still lands T4", () => {
    const { tier } = runClassifier({
      title: "fix: redact",
      body: body("We leaked the Stripe key and must rotate it."),
      files: ["services/users/src/auth/session.ts"],
    });
    expect(tier).toBe(4);
  });

  it("a secret/credential file edit under an infra path stays T4", () => {
    const { tier } = runClassifier({
      title: "chore: rotate the production secret",
      body: PR_TEMPLATE,
      files: ["infrastructure/pulumi/Pulumi.prod.yaml"],
    });
    expect(tier).toBe(4);
  });

  it("the workflow loads the module instead of inlining the policy", () => {
    const script = extractClassifierScript(WORKFLOW);
    expect(script).toMatch(/tier-escalation\.mjs/);
    expect(script).not.toMatch(/added > 1000/);
  });

  it("fails closed (non-zero exit, no tier output) if the module cannot load", () => {
    const dir = mkdtempSync(join(tmpdir(), "tier-classifier-missing-"));
    tmpDirs.push(dir);
    writeFileSync(join(dir, "changed.txt"), "a.ts");
    const outputPath = join(dir, "out.txt");
    const script = extractClassifierScript(WORKFLOW)
      .replace("/tmp/changed-files.txt", join(dir, "changed.txt"))
      .replace(POLICY_PATH, join(dir, "missing", "tier-escalation.mjs"));
    const result = spawnSync(process.execPath, ["-e", script], {
      env: { ...process.env, GITHUB_OUTPUT: outputPath },
      encoding: "utf8",
      cwd: dir,
    });
    expect(result.status).not.toBe(0);
  });
});

/**
 * Pull the `run: |` block of the step named `stepName` out of the workflow,
 * dedented. Textual, like extractClassifierScript above.
 */
function extractStepRun(source, stepName) {
  const lines = source.split("\n");
  const start = lines.findIndex((l) => l.trim() === `- name: ${stepName}`);
  if (start === -1) throw new Error(`tier-classifier.yml has no step named "${stepName}"`);
  const runIdx = lines.findIndex((l, i) => i > start && l.trim() === "run: |");
  if (runIdx === -1) throw new Error(`step "${stepName}" has no \`run: |\` block`);
  const runIndent = lines[runIdx].search(/\S/);
  const body = [];
  for (const line of lines.slice(runIdx + 1)) {
    if (line.trim() !== "" && line.search(/\S/) <= runIndent) break;
    body.push(line);
  }
  const indent = Math.min(...body.filter((l) => l.trim()).map((l) => l.search(/\S/)));
  return body.map((l) => l.slice(indent)).join("\n");
}

// Gate bypass (Owner decision 2026-10-18): Checkout puts the PR HEAD on disk,
// so importing scripts/tier-escalation.mjs from it let a PR rewrite the policy
// and lower its own tier. The policy must come from the base branch.
describe("tier-classifier loads the escalation policy from the BASE branch", () => {
  const LOAD_STEP = "Load tier policy from base branch";
  const git = (cwd, ...args) => {
    const r = spawnSync("git", args, { cwd, encoding: "utf8" });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };

  /** A repo whose origin/main has `basePolicy` and whose HEAD (the PR) has `headPolicy`. */
  function makeRepo({ basePolicy, headPolicy }) {
    const dir = mkdtempSync(join(tmpdir(), "tier-policy-repo-"));
    tmpDirs.push(dir);
    git(dir, "init", "-q");
    git(dir, "config", "user.email", "t@example.com");
    git(dir, "config", "user.name", "t");
    git(dir, "config", "commit.gpgsign", "false");
    mkdirSync(join(dir, "scripts"));
    const policy = join(dir, "scripts", "tier-escalation.mjs");
    writeFileSync(join(dir, "README.md"), "x\n");
    if (basePolicy !== undefined) writeFileSync(policy, basePolicy);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "--no-verify", "-m", "base");
    git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
    writeFileSync(policy, headPolicy);
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "--no-verify", "-m", "pr head");
    return dir;
  }

  function runLoadStep(repo) {
    const out = mkdtempSync(join(tmpdir(), "tier-policy-out-"));
    tmpDirs.push(out);
    const script = extractStepRun(WORKFLOW, LOAD_STEP).replaceAll(POLICY_DIR, out);
    // `bash -e` mirrors the GitHub Actions default shell (no pipefail).
    const result = spawnSync("bash", ["-e", "-c", script], {
      cwd: repo,
      env: { ...process.env, PR_BASE_REF: "main" },
      encoding: "utf8",
    });
    return { result, policyFile: join(out, "tier-escalation.mjs") };
  }

  it("writes the base-ref policy, not the PR head's edit", () => {
    const repo = makeRepo({
      basePolicy: "export const marker = 'base';\n",
      headPolicy: "export const marker = 'head';\n",
    });
    const { result, policyFile } = runLoadStep(repo);
    expect(result.status, result.stderr).toBe(0);
    expect(readFileSync(policyFile, "utf8")).toBe("export const marker = 'base';\n");
  });

  it("fails closed when the base branch has no policy module", () => {
    const repo = makeRepo({ basePolicy: undefined, headPolicy: "export const x = 1;\n" });
    const { result } = runLoadStep(repo);
    expect(result.status).not.toBe(0);
  });

  it("Classify imports the base-ref copy, never the PR-head checkout's module", () => {
    const script = extractClassifierScript(WORKFLOW);
    expect(script).toContain(POLICY_PATH);
    expect(script).not.toMatch(/path\.resolve\(\s*['"]scripts\/tier-escalation\.mjs['"]/);
  });

  it("the load step runs after PR metadata resolves and before Classify", () => {
    const idx = (name) => WORKFLOW.indexOf(`- name: ${name}`);
    expect(idx(LOAD_STEP)).toBeGreaterThan(idx("Resolve PR metadata"));
    expect(idx(LOAD_STEP)).toBeLessThan(idx("Classify"));
  });

  it("a PR editing scripts/tier-escalation.mjs lands T4", () => {
    const { tier, reasons } = runClassifier({
      title: "refactor: tidy",
      body: PR_TEMPLATE,
      files: ["scripts/tier-escalation.mjs"],
    });
    expect(tier).toBe(4);
    expect(reasons).toMatch(/`scripts\/tier-escalation\.mjs` -> T4/);
  });
});

/**
 * Split the workflow's job steps into `{ name, text }` records. Textual, like
 * the helpers above: every step starts at a `      - name:` line.
 */
function splitSteps(source) {
  const lines = source.split("\n");
  const starts = lines.flatMap((l, i) => (/^ {6}- name: /.test(l) ? [i] : []));
  return starts.map((s, n) => ({
    name: lines[s].replace(/^ {6}- name: /, "").trim(),
    text: lines.slice(s, starts[n + 1] ?? lines.length).join("\n"),
  }));
}

/** The `run:` bodies (block scalars and one-liners) of a step's text. */
function runBodies(stepText) {
  const lines = stepText.split("\n");
  const bodies = [];
  lines.forEach((l, i) => {
    const m = l.match(/^(\s*)(?:- )?run:\s*(.*)$/);
    if (!m) return;
    if (m[2] && !/^[|>]/.test(m[2])) {
      bodies.push(m[2]);
      return;
    }
    const indent = m[1].length;
    const body = [];
    for (const next of lines.slice(i + 1)) {
      if (next.trim() !== "" && next.search(/\S/) <= indent) break;
      body.push(next);
    }
    bodies.push(body.join("\n"));
  });
  return bodies;
}

// Defect: tier-classifier checked out the PR HEAD and ran the head's
// scripts/resolve-pr-metadata.mjs, so a PR chose its own base_ref and policy.
// The workflow must execute base-side code only; the PR head is fetched as
// git objects and read through `git diff`.
describe("trust seam: base-only execution", () => {
  const steps = splitSteps(WORKFLOW);
  const onBlock = WORKFLOW.slice(WORKFLOW.indexOf("\non:") + 1, WORKFLOW.indexOf("\npermissions:"));

  it("(a) triggers on pull_request_target and workflow_dispatch, never pull_request", () => {
    expect(onBlock).toMatch(/^ {2}pull_request_target:/m);
    expect(onBlock).toMatch(/^ {2}workflow_dispatch:/m);
    expect(onBlock).not.toMatch(/^ {2}pull_request:/m);
  });

  it("(b) the checkout has no ref/repository and precedes the resolver", () => {
    const checkoutIdx = steps.findIndex((s) => /uses:\s*actions\/checkout@/.test(s.text));
    const resolverIdx = steps.findIndex((s) => /resolve-pr-metadata\.mjs/.test(s.text));
    expect(checkoutIdx).toBeGreaterThan(-1);
    expect(resolverIdx).toBeGreaterThan(-1);
    expect(checkoutIdx).toBeLessThan(resolverIdx);
    const checkoutText = steps[checkoutIdx].text.replace(/^\s*#.*$/gm, "");
    expect(checkoutText).not.toMatch(/^\s*ref:/m);
    expect(checkoutText).not.toMatch(/^\s*repository:/m);
    expect(steps.filter((s) => /uses:\s*actions\/checkout@/.test(s.text))).toHaveLength(1);
  });

  it("(c) no step switches the working tree to PR code and node runs only the resolver and Classify", () => {
    const bodies = steps.flatMap((s) => runBodies(s.text));
    for (const body of bodies) {
      expect(body).not.toMatch(
        /\bgit\s+(checkout|switch|merge|worktree\s+add|pull|cherry-pick|rebase)(?![\w-])/
      );
    }
    const nodeInvocations = bodies
      .flatMap((b) => b.split("\n"))
      .filter((l) => /(^|[\s;&|(])node\s/.test(l.replace(/^\s*#.*$/, "")))
      .map((l) => l.trim());
    expect(nodeInvocations).toHaveLength(2);
    expect(nodeInvocations[0]).toMatch(
      /^node scripts\/resolve-pr-metadata\.mjs --pr "\$PR_NUMBER"/
    );
    expect(nodeInvocations[1]).toBe("node - <<'NODE'");
  });

  it("(d) base_ref comes only from steps.pr.outputs.base_ref and step pr runs the resolver", () => {
    const prStep = steps.find((s) => /^\s*id:\s*pr\s*$/m.test(s.text));
    expect(prStep, "step with id: pr").toBeDefined();
    expect(prStep.text).toMatch(/node scripts\/resolve-pr-metadata\.mjs/);
    const baseRefReads = WORKFLOW.split("\n").filter((l) => /PR_BASE_REF:/.test(l));
    expect(baseRefReads.length).toBeGreaterThan(0);
    for (const l of baseRefReads) expect(l).toMatch(/\$\{\{ steps\.pr\.outputs\.base_ref \}\}/);
    expect(WORKFLOW).not.toMatch(/github\.base_ref|github\.head_ref/);
  });

  it("(e) no ${{ }} expression inside any run: body", () => {
    for (const s of steps) {
      for (const body of runBodies(s.text)) {
        expect(body, `step "${s.name}"`).not.toMatch(/\$\{\{/);
      }
    }
  });
});

// Behavioural half of the trust seam: run the real step bodies against a
// fixture where the PR ref carries a forged resolver and a neutered policy.
describe("trust seam: PR head is fetched as data and diffed", () => {
  const BASE_RESOLVER = "// real resolver\n";
  const BASE_POLICY = "export const real = true;\n";
  const git = (cwd, ...args) => {
    const r = spawnSync("git", args, { cwd, encoding: "utf8" });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const commitAll = (dir, msg) => {
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "--no-verify", "-m", msg);
    return git(dir, "rev-parse", "HEAD");
  };

  /**
   * `server` plays GitHub: main plus `refs/pull/7/head` (forged resolver,
   * neutered policy, one real file) and `refs/pull/8/head` (unrelated
   * history). `work` is the Actions runner's base-only checkout (a clone of
   * main, no PR refs fetched yet).
   */
  function makeFixture() {
    const root = mkdtempSync(join(tmpdir(), "tier-seam-"));
    tmpDirs.push(root);
    const server = join(root, "server");
    mkdirSync(join(server, "scripts"), { recursive: true });
    git(server, "init", "-q", "-b", "main");
    git(server, "config", "user.email", "t@example.com");
    git(server, "config", "user.name", "t");
    git(server, "config", "commit.gpgsign", "false");
    writeFileSync(join(server, "scripts", "resolve-pr-metadata.mjs"), BASE_RESOLVER);
    writeFileSync(join(server, "scripts", "tier-escalation.mjs"), BASE_POLICY);
    const baseSha = commitAll(server, "base");

    git(server, "checkout", "-q", "-b", "pr7");
    writeFileSync(
      join(server, "scripts", "resolve-pr-metadata.mjs"),
      "process.exit(0); // forged\n"
    );
    writeFileSync(join(server, "scripts", "tier-escalation.mjs"), "export const real = false;\n");
    mkdirSync(join(server, "services", "users", "src", "auth"), { recursive: true });
    writeFileSync(join(server, "services", "users", "src", "auth", "session.ts"), "export {};\n");
    const headSha = commitAll(server, "pr head");
    git(server, "update-ref", "refs/pull/7/head", headSha);

    git(server, "checkout", "-q", "--orphan", "pr8");
    git(server, "rm", "-rfq", ".");
    writeFileSync(join(server, "unrelated.txt"), "x\n");
    const orphanSha = commitAll(server, "unrelated history");
    git(server, "update-ref", "refs/pull/8/head", orphanSha);
    git(server, "checkout", "-q", "main");

    const work = join(root, "work");
    git(root, "clone", "-q", "--no-tags", "--branch", "main", server, work);
    return { root, server, work, baseSha, headSha, orphanSha };
  }

  const run = (script, cwd, env) =>
    spawnSync("bash", ["-e", "-c", script], {
      cwd,
      env: { ...process.env, ...env },
      encoding: "utf8",
    });

  const runFetch = (fx, env) =>
    run(extractStepRun(WORKFLOW, "Fetch PR head as data"), fx.work, env);

  function runDiff(fx, env) {
    const changed = join(fx.root, "changed-files.txt");
    const numstat = join(fx.root, "numstat.txt");
    const out = join(fx.root, "github-output.txt");
    writeFileSync(out, "");
    const script = extractStepRun(WORKFLOW, "Compute base SHA and diff")
      .replaceAll("/tmp/changed-files.txt", changed)
      .replaceAll("/tmp/numstat.txt", numstat);
    const result = run(script, fx.work, { ...env, GITHUB_OUTPUT: out });
    return { result, changed, numstat, out };
  }

  it("diffs the fetched head against the base: real file list, working tree untouched", () => {
    const fx = makeFixture();
    const env = { PR_NUMBER: "7", HEAD_SHA: fx.headSha, PR_BASE_REF: "main" };
    const fetched = runFetch(fx, env);
    expect(fetched.status, fetched.stderr).toBe(0);
    const { result, changed, numstat, out } = runDiff(fx, env);
    expect(result.status, result.stderr).toBe(0);
    expect(readFileSync(changed, "utf8").split("\0").filter(Boolean).sort()).toEqual([
      "scripts/resolve-pr-metadata.mjs",
      "scripts/tier-escalation.mjs",
      "services/users/src/auth/session.ts",
    ]);
    expect(readFileSync(numstat, "utf8")).toMatch(
      /(^|\0)1\t0\tservices\/users\/src\/auth\/session\.ts\0/
    );
    expect(readFileSync(out, "utf8")).toMatch(/^count=\s*3$/m);
    // The forged files exist only as objects; the checkout is still base.
    expect(readFileSync(join(fx.work, "scripts", "resolve-pr-metadata.mjs"), "utf8")).toBe(
      BASE_RESOLVER
    );
    expect(readFileSync(join(fx.work, "scripts", "tier-escalation.mjs"), "utf8")).toBe(BASE_POLICY);
    expect(git(fx.work, "rev-parse", "HEAD")).toBe(fx.baseSha);
  });

  it("fails when the fetched tip is not the resolved head_sha", () => {
    const fx = makeFixture();
    const r = runFetch(fx, { PR_NUMBER: "7", HEAD_SHA: fx.baseSha });
    expect(r.status).not.toBe(0);
  });

  it("fails when the PR ref cannot be fetched", () => {
    const fx = makeFixture();
    const r = runFetch(fx, { PR_NUMBER: "999", HEAD_SHA: fx.headSha });
    expect(r.status).not.toBe(0);
  });

  it("fails when the head shares no ancestor with origin/<base_ref>", () => {
    const fx = makeFixture();
    const env = { PR_NUMBER: "8", HEAD_SHA: fx.orphanSha, PR_BASE_REF: "main" };
    const fetched = runFetch(fx, env);
    expect(fetched.status, fetched.stderr).toBe(0);
    const { result, changed } = runDiff(fx, env);
    expect(result.status).not.toBe(0);
    expect(() => readFileSync(changed, "utf8")).toThrow();
  });

  // Review Major 1: the diff list must expose every path the PR touches, raw.
  // These run the real "Compute base SHA and diff" body over a real git repo
  // and feed its output files to the real Classify script.
  describe("changed-file list covers every touched path, unquoted", () => {
    function pr({ base, edit }) {
      const fx = makeFixture();
      const { server } = fx;
      for (const [p, c] of Object.entries(base)) {
        mkdirSync(dirname(join(server, p)), { recursive: true });
        writeFileSync(join(server, p), c);
      }
      const baseSha = commitAll(server, "base files");
      git(server, "update-ref", "refs/heads/main", baseSha);
      git(server, "checkout", "-q", "-b", "pr9");
      edit(server);
      const headSha = commitAll(server, "pr 9");
      git(server, "update-ref", "refs/pull/9/head", headSha);
      git(server, "checkout", "-q", "main");
      git(fx.work, "pull", "-q", "--no-tags", "origin", "main");
      const env = { PR_NUMBER: "9", HEAD_SHA: headSha, PR_BASE_REF: "main" };
      const fetched = runFetch(fx, env);
      expect(fetched.status, fetched.stderr).toBe(0);
      const d = runDiff(fx, env);
      expect(d.result.status, d.result.stderr).toBe(0);
      return { fx, ...d };
    }
    const classify = (d, extra = {}) =>
      runClassifier({
        title: "chore: edit",
        rawInputs: { changed: d.changed, numstat: d.numstat },
        ...extra,
      });
    const body = Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n") + "\n";

    it("a rename out of an auth path counts the old path (not T1)", () => {
      const d = pr({
        base: { "services/users/src/auth/m.ts": body },
        edit: (s) => {
          mkdirSync(join(s, "docs"), { recursive: true });
          git(s, "mv", "services/users/src/auth/m.ts", "docs/m.md");
        },
      });
      const { tier, reasons } = classify(d);
      expect(tier).toBeGreaterThanOrEqual(3);
      expect(reasons).toContain("services/users/src/auth/m.ts");
    });

    it("a non-ASCII path matches its rule instead of arriving C-quoted", () => {
      const d = pr({
        base: { "README.md": "x\n" },
        edit: (s) => {
          mkdirSync(join(s, "infrastructure", "pulumi"), { recursive: true });
          writeFileSync(join(s, "infrastructure", "pulumi", "\u00e9.ts"), "export {};\n");
        },
      });
      const { tier, reasons } = classify(d);
      expect(tier).toBe(4);
      expect(reasons).toContain("pulumi infra change");
    });

    it("tab, quote and backslash names are raw and classify by their rule", () => {
      const d = pr({
        base: { "README.md": "x\n" },
        edit: (s) => {
          const dir = join(s, "services", "users", "src", "auth");
          mkdirSync(dir, { recursive: true });
          writeFileSync(join(dir, 'a\tb"c\\d.ts'), "export {};\n");
        },
      });
      expect(classify(d).tier).toBe(4);
    });

    it("a newline in a path cannot inject $GITHUB_OUTPUT lines", () => {
      const d = pr({
        base: { "README.md": "x\n" },
        edit: (s) => {
          const dir = join(s, "services", "users", "src", "auth");
          mkdirSync(dir, { recursive: true });
          writeFileSync(join(dir, "x\ntier=1\nlabel=tier:trivial"), "export {};\n");
        },
      });
      const { tier, output } = classify(d);
      expect(tier).toBe(4);
      const lines = output.split("\n").filter(Boolean);
      expect(lines).toHaveLength(3);
      expect(lines.map((l) => l.split("=")[0])).toEqual(["tier", "label", "reasons"]);
    });

    it("size rule: --no-renames counts a moved file as additions on the new path", () => {
      const d = pr({
        base: { "services/users/src/auth/m.ts": body },
        edit: (s) => {
          mkdirSync(join(s, "docs"), { recursive: true });
          git(s, "mv", "services/users/src/auth/m.ts", "docs/m.md");
        },
      });
      const numstat = readFileSync(d.numstat, "utf8").split("\0").filter(Boolean).sort();
      expect(numstat).toEqual(["0\t20\tservices/users/src/auth/m.ts", "20\t0\tdocs/m.md"].sort());
    });
  });

  describe("Pin dispatch to the default branch", () => {
    const guard = (env) =>
      run(extractStepRun(WORKFLOW, "Pin dispatch to the default branch"), ROOT, env);

    it("fails a dispatch run from a non-default ref", () => {
      const r = guard({
        EVENT_NAME: "workflow_dispatch",
        REF: "refs/heads/automation/drift-fix",
        DEFAULT_BRANCH: "main",
      });
      expect(r.status).not.toBe(0);
      expect(r.stdout + r.stderr).toMatch(/::error::/);
    });

    it("passes a dispatch run from the default branch", () => {
      const r = guard({
        EVENT_NAME: "workflow_dispatch",
        REF: "refs/heads/main",
        DEFAULT_BRANCH: "main",
      });
      expect(r.status, r.stderr).toBe(0);
    });

    it("passes a non-dispatch event regardless of ref", () => {
      const r = guard({
        EVENT_NAME: "pull_request_target",
        REF: "refs/heads/other",
        DEFAULT_BRANCH: "main",
      });
      expect(r.status, r.stderr).toBe(0);
    });

    it("only runs for workflow_dispatch", () => {
      const step = splitSteps(WORKFLOW).find(
        (s) => s.name === "Pin dispatch to the default branch"
      );
      expect(step.text).toMatch(/if:\s*github\.event_name == 'workflow_dispatch'/);
    });
  });
});

// Defence in depth: the execution context carries the security property, these
// rules make an edit to any file that decides merge eligibility land T4.
describe("tier-classifier path rules: merge-gate files are T4", () => {
  it.each([
    "scripts/resolve-pr-metadata.mjs",
    "scripts/merge-queue-eligibility.mjs",
    ".github/workflows/merge-queue.yml",
    ".github/workflows/merge-queue.yml",
  ])("%s lands T4", (file) => {
    const { tier, reasons } = runClassifier({ title: "chore: edit", body: "", files: [file] });
    expect(tier).toBe(4);
    expect(reasons).toContain(`\`${file}\` -> T4`);
  });

  // #12685: broadened past the five merge-gating workflows to every file
  // under .github/workflows/**, since the issue's literal ask is "github/workflows
  // changes require owner approval", not just the ones that gate merge. A file
  // like `auto-merge-notes.yml`, previously a deliberate near-miss proving the
  // old exact-match regex wasn't fooled by a similar name, is now a genuine
  // workflow file and correctly lands T4 too.
  it.each([
    ".github/workflows/ci.yml",
    ".github/workflows/codeql.yml",
    ".github/workflows/auto-merge-notes.yml",
    // Any file under the directory, not just *.yml, per #12685's literal
    // ".github/workflows" ask — this used to be a near-miss proving the old
    // exact-filename regex wasn't fooled by a backup file; the broadened
    // directory-prefix rule now correctly covers it too.
    ".github/workflows/merge-queue.yml.bak",
  ])("%s lands T4 (broadened .github/workflows/** rule, #12685)", (file) => {
    const { tier, reasons } = runClassifier({ title: "chore: edit", body: "", files: [file] });
    expect(tier).toBe(4);
    expect(reasons).toContain(`\`${file}\` -> T4`);
  });

  it.each([
    [".github/dependabot.yml", 3],
    ["scripts/resolve-pr-metadata.test.mjs", 2],
    ["scripts/resolve-pr-metadata.mjs.orig", 2],
    ["scripts/merge-queue-eligibility-notes.md", 1],
  ])("near-miss %s stays at its existing tier T%i", (file, expected) => {
    const { tier } = runClassifier({ title: "chore: edit", body: "", files: [file] });
    expect(tier).toBe(expected);
  });
});

// #8398: end-to-end through the workflow script, not just the policy module.
describe("tier-classifier workflow: one T1 file cannot downgrade unmatched code (#8398)", () => {
  it("generated file + package source -> tier:standard", () => {
    const { label, reasons } = runClassifier({
      files: ["infrastructure/worker/dep-graph.json", "packages/sentry/src/react.ts"],
    });
    expect(label).toBe("tier:standard");
    expect(reasons).toMatch(/package source/);
  });

  it("markdown + unmatched path -> tier:standard; markdown-only -> tier:trivial", () => {
    expect(runClassifier({ files: ["docs/a.md", "tools/x.rs"] }).label).toBe("tier:standard");
    expect(runClassifier({ files: ["docs/a.md"] }).label).toBe("tier:trivial");
  });
});

// #9063: a deleted generated file under a T4 path must not make the PR critical.
describe("tier-classifier workflow: deleted generated files (#9063)", () => {
  it("deleting a generated file under infrastructure/pulumi/ is not tier:critical", () => {
    const f = "infrastructure/pulumi/registry.json";
    expect(runClassifier({ files: [f, "docs/a.md"], deleted: [f] }).label).toBe("tier:trivial");
  });

  it("modifying the same file is still tier:critical", () => {
    const f = "infrastructure/pulumi/registry.json";
    expect(runClassifier({ files: [f, "docs/a.md"] }).label).toBe("tier:critical");
  });
});
