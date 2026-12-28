/**
 * Pins the "fix it, don't ticket it" protocol (#9947). Routines that find a
 * problem they can root-cause must fix it in a reviewed PR handed to
 * merge-queue.yml reviewed-merge job, and file an issue only when they cannot.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseVerdict } from "../reviewed-merge.mjs";
import { readTablesDoc } from "../check-claude-md-table-drift.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel) => readFileSync(resolve(ROOT, rel), "utf8");
const PROTOCOL = "docs/routines/fix-protocol.md";
const SHA = "0123456789abcdef0123456789abcdef01234567";

/** Routines that used to end in a ticket and now follow the protocol. */
const FIXING_ROUTINES = [
  "mbe-auditor",
  "mbe-learning-loop",
  "mbe-evening",
  "mbe-weekly-improve",
  "mbe-weekly-retro",
  "mbe-monthly-meta-audit",
  "mbe-doc-rot",
  "mbe-ui-quality",
  "mbe-dev-speed",
  "mbe-hourly-fix",
  "mbe-bug-hunt",
];

const promptOf = (name) => {
  const fence = /```text\n([\s\S]*?)\n```/.exec(read(`docs/routines/${name}.md`));
  if (!fence) throw new Error(`docs/routines/${name}.md has no \`\`\`text prompt block`);
  return fence[1];
};

describe("fix protocol (#9947)", () => {
  const protocol = read(PROTOCOL);

  it("hands a passing fix to merge-queue.yml reviewed-merge job with a verdict the workflow parses", () => {
    const template = /`(reviewed-merge: <[^`]*> PASS <score>\/10)`/.exec(protocol);
    expect(template, "verdict template").not.toBeNull();
    const filled = template[1].replace(/<[^>]*SHA[^>]*>/, SHA).replace("<score>", "8");
    expect(parseVerdict(filled)).toMatchObject({ sha: SHA, score: 8, fastPath: false });
    expect(protocol).toContain("`reviewed` label");
  });

  it("records the reviewer verdict the queueEfficiency sensor counts", () => {
    expect(protocol).toContain("reviewer-verdict: <pass|flag> (score <N>, threshold 7)");
  });

  it("never merges from the session and holds security fixes for the Owner", () => {
    expect(protocol).toMatch(/Never call the merge endpoint/);
    expect(protocol).not.toContain("gh pr merge");
    const hold = /\*\*Hold these for the Owner\.\*\*([\s\S]*?)\n\n`merge-queue\.yml`/.exec(
      protocol
    );
    expect(hold, "hold section").not.toBeNull();
    expect(hold[1]).toContain("`needs-review`");
    expect(hold[1]).toMatch(/security/);
    for (const path of [".github/**", ".claude/**", "scripts/reviewed-merge.mjs", "CLAUDE.md"]) {
      expect(hold[1]).toContain(path);
    }
  });

  it("fixes an issue in the same fire that files it (#11615)", () => {
    const section = /## 4\. ([\s\S]*?)\n## 5\./.exec(protocol);
    expect(section, "section 4").not.toBeNull();
    expect(section[1]).toMatch(/fix it in that same fire/);
    expect(section[1]).toMatch(/overrides any routine prompt/);
    expect(section[1]).toContain("`in-progress`");
    expect(section[1]).toMatch(/Leave an issue unfixed only when/);
    expect(section[1]).toMatch(/Fix several issues in one fire when it makes sense/);
    // Bounded, or one fire could saturate CI (#10188).
    expect(section[1]).toMatch(/at most 2 separate pull requests per fire/);
    expect(section[1]).toMatch(/For one you cannot fix/);
    expect(section[1]).toMatch(/No pull request limit applies to it/);
    expect(section[1]).toMatch(/title\s+and\s+body/);
    expect(section[1]).toContain("(<routine name> held)");
    expect(section[1]).toMatch(/reached a pull request limit/);
    expect(section[1]).toContain("`has-pr`");
    // An over-size fix used to end in a ticket; it now gets its own PR.
    expect(protocol).not.toMatch(/beyond that go to section 4/);
    expect(protocol).not.toMatch(/or file it\s+under section 4/);
  });

  it("re-checks open and merged PRs by touched path right before opening the PR (#10195)", () => {
    const fix = /## 2\. Fix it([\s\S]*?)\n## 3\./.exec(protocol);
    expect(fix, "section 2").not.toBeNull();
    expect(fix[1]).toMatch(/Immediately before you open the pull request/);
    expect(fix[1]).toContain("git diff --name-only origin/main...HEAD");
    expect(fix[1]).toContain("pulls?state=open");
    // Merged work is read from git, not the closed-PR list: 50 rows of that
    // list covered under 3 of the 6 hours when measured (#10195 review).
    expect(fix[1]).not.toContain("pulls?state=closed");
    // HEAD..origin/main, not a time window: a window also prints commits the
    // branch is already built on, and a shallow clone's boundary commit.
    expect(fix[1]).toContain("git log --format='%h %s' HEAD..origin/main --");
    expect(fix[1]).not.toContain("--since=");
    // #10188 batches several findings into one PR per fire, so a competitor
    // for one finding must not discard the others.
    expect(fix[1]).toContain("drop only that finding's commit");
    expect(fix[1]).toContain("only when no finding remains");
    expect(fix[1]).toContain("pulls/<N>/files?per_page=100&page=1");
    expect(fix[1]).toMatch(/`page=2`/);
    expect(fix[1]).toMatch(/not on issue numbers or titles/);
    expect(fix[1]).toMatch(/already landed/);
    expect(fix[1]).toMatch(/comments-only/);
    expect(fix[1]).toContain("`git diff origin/main...HEAD`");
    expect(fix[1]).toContain("git rebase --abort");
    expect(fix[1]).toMatch(/[Oo]therwise continue to step 8/);
  });

  it("never follows a Link header, which the cloud proxy answers with 403", () => {
    expect(protocol).not.toContain("--paginate");
  });

  it("never pushes a review-driven fix to a PR that has closed or merged (#10184)", () => {
    const review = /## 3\. Review, then hand off([\s\S]*?)\n## 4\./.exec(protocol);
    expect(review, "section 3").not.toBeNull();
    expect(review[1]).toMatch(/confirm the PR is still open/);
    expect(review[1]).toContain("pulls/<N>' --jq");
    expect(review[1]).toContain("`open false`");
    // Every output of the state call has a route, including a PR that is
    // still open after a push that did not reach it (no re-push loop).
    expect(review[1]).toContain("If the call still prints `open false`");
    expect(review[1]).toContain("do not push again");
    expect(review[1]).toContain(".head.sha");
    expect(review[1]).toMatch(/follow-up pull request/);
    // Captured verbatim from the push that lost e9c6431 (#10184): a push to a
    // deleted branch succeeds and reads exactly like a first push.
    expect(review[1]).toContain("`* [new branch]`");
    expect(review[1]).toContain("git merge-base --is-ancestor");
    expect(review[1]).toContain("origin/main");
    // "Shipped" needs all three: #10176 was merged and on main, yet the lost
    // fix was never its head.
    expect(review[1]).toContain(String.raw`--jq '"\(.merged) \(.head.sha) \(.merge_commit_sha)"'`);
    expect(review[1]).toMatch(/`\.head\.sha` equals the SHA you pushed/);
    expect(review[1]).toMatch(/after 10 seconds/);
  });

  // Every `gh pr`/`gh issue` subcommand is GraphQL-backed and answers
  // "HTTP 403: GitHub GraphQL is not available from Claude Code sessions" in
  // every cloud routine session (measured 2026-12-01 on `gh pr ready`,
  // `gh pr update-branch`, `gh pr list`, `gh issue list`, `gh label list`).
  // Matching only `list`/`view` let `gh pr ready` and `gh pr update-branch`
  // ship into step 9, so match the whole family instead of an allowlist of
  // subcommand names.
  it("gives routines no GraphQL-backed gh call, which answers 403 in cloud sessions", () => {
    const blocked = [
      ...protocol.matchAll(/gh (?:pr|issue|label|search|release|repo) [a-z-]+/g),
    ].map((m) => m[0]);
    expect(blocked).toEqual([]);
  });

  // Banning the porcelain is only half the pin: step 9 must still name a
  // working replacement, or a future edit could drop the draft-to-ready step
  // entirely and this file would stay green. Both routes were probed in a
  // cloud routine session (2026-12-01):
  //
  //   POST .../pulls/10810/ccr/ready_for_review   -> 200 {"draft":false}
  //   POST .../pulls/10810/ccr/zzz_not_a_route    -> 404 "No such CCR
  //        pull-request route. The routes are: ... ccr/ready_for_review ..."
  //   PUT  .../pulls/10810/update-branch          -> 422 "expected head sha
  //        didn't match current head ref." (route exists; no update ran)
  //
  // ready_for_review is a Claude Code Remote proxy route, so it is absent
  // from the public GitHub REST docs; the 404 control above is what proves
  // it is real. update-branch is documented GitHub REST.
  it("names a ready-for-review call that works in a cloud session", () => {
    const step9 = /^9\. ([\s\S]*?)(?=\n\nNever bundle)/m.exec(protocol);
    expect(step9, "step 9").not.toBeNull();
    expect(step9[1]).toContain("/ccr/ready_for_review");
    expect(step9[1]).toContain("/update-branch");
    // Both must be `gh api` calls, not a bare path in prose.
    expect(step9[1]).toMatch(/gh api -X POST [^\s]*\/ccr\/ready_for_review/);
    expect(step9[1]).toMatch(/gh api -X PUT [^\s]*\/update-branch/);
  });

  it.each(FIXING_ROUTINES)("%s's prompt points at the protocol", (name) => {
    expect(promptOf(name)).toContain(PROTOCOL);
  });

  it("mbe-auditor is no longer read-only", () => {
    const prompt = promptOf("mbe-auditor");
    expect(prompt).not.toMatch(/READ-ONLY/);
    expect(prompt).not.toMatch(/Never commit, push, or open PRs/);
  });
});

/**
 * The labels table in docs/claude-reference.md is the loop's vocabulary. Every
 * label the fix protocol tells an agent to set or skip on must have a row, so
 * `reviewed` (the label that ships code) cannot go undocumented (#10816).
 */
describe("labels table covers the protocol's labels (#10816)", () => {
  const protocol = read(PROTOCOL);
  const reference = readTablesDoc(ROOT);
  const protocolLabels = new Set([
    ...[...protocol.matchAll(/`([a-z][a-z-]*)` label\b/g)].map((m) => m[1]),
    ...[...protocol.matchAll(/labeled ((?:`[a-z-]+`(?:, | or )?)+)/g)].flatMap((m) =>
      [...m[1].matchAll(/`([a-z-]+)`/g)].map((x) => x[1])
    ),
  ]);

  it("finds the labels the protocol names", () => {
    for (const l of ["reviewed", "vetoed", "deferred", "wontfix"])
      expect(protocolLabels).toContain(l);
  });

  it.each([...protocolLabels])("documents `%s` in a labels table row", (label) => {
    expect(reference).toMatch(new RegExp(`^\\| \`${label}\`\\s+\\|`, "m"));
  });
});

describe("fix protocol closes the class of defect", () => {
  const protocol = read(PROTOCOL);

  it("asks every fix for a prevention mechanism with a named menu", () => {
    const sec = /## 4b\. Close the class([\s\S]*?)\n## 5\./.exec(protocol);
    expect(sec).not.toBeNull();
    for (const kind of [
      "ESLint rule",
      "prohibited_patterns",
      ".dependency-cruiser.cjs",
      "docs/adr/",
      "gotchas",
    ]) {
      expect(sec[1]).toContain(kind);
    }
  });

  it("makes the mechanism prove it fails on the original defect", () => {
    expect(protocol).toMatch(/Revert your fix locally and\s+confirm the new rule or test goes red/);
  });

  it("reports the mechanism in section 5", () => {
    expect(/## 5\. Report([\s\S]*)$/.exec(protocol)[1]).toMatch(
      /names the mechanism added under section 4b/
    );
  });
});

describe("routine prompts apply the prevention step", () => {
  it("mbe-auditor carries unused lens budget forward and adds a mechanism commit", () => {
    const prompt = promptOf("mbe-auditor");
    expect(prompt).toMatch(/carry the unused budget to the next lens/);
    expect(prompt).toMatch(/section 4b/);
  });

  it("mbe-hourly-fix falls back to the mechanism backlog and respects guardrail paths", () => {
    const prompt = promptOf("mbe-hourly-fix");
    expect(prompt).toMatch(/mechanism backlog/);
    expect(prompt).toMatch(/section 4b/);
    expect(prompt).toMatch(/cannot touch guardrail paths/);
  });
});

describe("section 4b closes its loopholes", () => {
  const protocol = read(PROTOCOL);

  it("proves a backlog mechanism against the parent of the already-merged fix", () => {
    expect(protocol).toMatch(/already\s+merged \(the mechanism-backlog case\)/);
    expect(protocol).toMatch(/parent of the fix\s+commit/);
  });

  it("rejects a bare 'none added' and demands the rows considered", () => {
    expect(protocol).toMatch(/Mechanism: none\. Considered <row>/);
    expect(protocol).toMatch(/A bare "none added"/);
  });
});
