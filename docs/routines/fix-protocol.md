# Routine fix protocol

Shared protocol for every `mbe-*` routine that finds problems. The routines
read this file from their own checkout, so an edit here takes effect on the
next fire with no change to the live triggers. Pinned by
`scripts/__tests__/routine-fix-protocol.test.mjs`.

**Rule (Owner, 2026-11-27, #9947): fix it, don't ticket it.** A routine that
finds a problem it can root-cause fixes that problem in a pull request. If it
files an issue for it, it fixes that issue in the same fire (section 4).

## 1. Is the finding in context?

A finding is in context when you can name all three of these from evidence
you gathered this fire:

- **What** is wrong: the failing check, the wrong output, the false claim.
- **Where** it is: the file and line, the workflow run, the metric row.
- **Why** it happens: the cause, not the symptom. "Test X times out" is a
  symptom. "Test X waits on a real network call that the runner blocks" is a
  cause.

Reproduce it or cite the exact evidence before you change anything. If you
cannot reach the cause this fire, the finding is not in context. Go to
section 4.

## 2. Fix it

1. Before you start, search open pull requests for one that already touches
   the same files or the same issue. If one exists, leave the finding to it.
   This search cannot see a competitor that merges while you work, so step 7
   checks again. Before working an issue you did not file in this fire, run
   `node scripts/issue-author-trust.mjs check <N>`; exit 1 (outside author, not
   approved by the Owner) is final, and you never add `maintainer-approved`.
2. Branch off a fresh `origin/main` as `fix/<routine>-<slug>`. Run
   `pnpm install --frozen-lockfile` once per fire, in its own Bash call.
3. Use TDD. Write one failing test that encodes the fix and confirm it fails.
   Write the minimum change that makes it pass and confirm it passes. A
   docs-only fix needs no test, but verify every claim against the source.
4. Keep the scope surgical. Touch only what the root cause needs, match the
   surrounding style, and make no drive-by refactors.
5. Run the gates from inside each affected package directory: `pnpm lint`,
   `pnpm typecheck` and `pnpm test`. Vitest does not typecheck, so typecheck
   is mandatory. If you touched `package.json`, `pnpm-lock.yaml` or a
   generated artifact, run `pnpm build --filter @mbe/cli... && pnpm regen` and
   commit the output. A change to published rialto source under
   `packages/rialto/src` needs a `.changeset/*.md`.
6. Stage files by explicit path, never `git add -A`, and confirm with
   `git diff --cached --stat`. Use a Conventional Commits message. If an issue
   already tracks the finding, put `Closes #<N>` in the commit body.
7. Immediately before you open the pull request, check again for a competing
   pull request, open or merged (#10195). A pull request that merged while you
   worked is no longer open, so the search in step 1 misses it. Key the check
   on the paths your diff touches, not on issue numbers or titles: a
   competitor can close a different issue under an unrelated title.

   ```bash
   git diff --name-only origin/main...HEAD
   git fetch origin main
   git log --format='%h %s' HEAD..origin/main -- <your paths>
   gh api 'repos/mattbutlerengineering/mattbutlerengineering/pulls?state=open&per_page=100&page=1' --jq '.[].number'
   gh api 'repos/mattbutlerengineering/mattbutlerengineering/pulls/<N>/files?per_page=100&page=1' --jq '.[].filename'
   ```

   The `git log` call covers merged work with no API call. Every merge here is
   a squash commit whose subject ends `(#N)`, so each line it prints names a
   pull request that merged into your paths after your branch left `main`. Run the last
   call for every open pull request and compare its paths with yours. For
   either `gh api` call, request `page=2` and onward while a page returns 100
   rows. Do not follow a `Link` header: the cloud proxy answers it with 403.

   Your branch can hold several findings (step 8), so apply the rules below to
   each finding. Where a rule says to open no pull request or discard the
   branch, drop only that finding's commit and keep the rest; open no pull
   request only when no finding remains.

   - An open pull request shares a path: read its diff with
     `gh api 'repos/mattbutlerengineering/mattbutlerengineering/pulls/<N>' -H 'Accept: application/vnd.github.diff'`.
     If it makes the same fix, open no pull request, discard your branch and
     leave the finding to it. Otherwise continue to step 8.
   - `git log` prints a commit: run `git rebase origin/main`, then read
     `git diff origin/main...HEAD` in full. `git diff --stat` cannot show
     whether what remains is comments-only. If the diff is now empty or
     comments-only, the substance has already landed. Open no pull request,
     discard the branch and name the pull request that landed the fix in your
     report. If a real change remains, re-run the gates in step 5 on the
     rebased branch and continue to step 8.
   - The rebase conflicts, because the competitor edited the same lines: run
     `git rebase --abort`, then read the competitor's diff with
     `git show <its commit>`. If it makes the same fix, open no pull request
     and name it in your report. Otherwise branch fresh off `origin/main`,
     re-apply the remaining change, re-run the gates in step 5 and continue to
     step 8.

8. Open one pull request per fire against `main` (the separate ones of section 4
   aside), holding every finding you fixed this fire (#10188: many small PRs saturate the CI queue). Each root
   cause is its own commit, with its own test and its own `Closes #<N>` where
   an issue tracks it. Keep the total diff under about 400 lines; a finding
   beyond that gets its own pull request (section 4). The title summarises the batch and ends with
   ` (<routine name>)`, for example
   `fix(scripts): two stale-detector fixes (mbe-auditor)`. The body has one
   section per finding: its root cause, evidence and fix. Verify the base is
   `main`.
9. Never open a second pull request while your routine already has one open;
   finish or hand off the open one first. The separate pull requests of
   section 4 and the `needs-review` ones below are the exceptions. A PR that will get only one push
   opens ready, not as a draft. A batched PR opens as a draft (`--draft`;
   drafts skip CI) while you add commits, and is marked ready once, before the
   review in section 3, only after its draft-stage `ci.yml` run exists
   (`gh run list --branch <branch> --event pull_request`). Mark it ready with
   `gh api -X POST repos/mattbutlerengineering/mattbutlerengineering/pulls/<N>/ccr/ready_for_review`;
   a GraphQL-backed pull-request subcommand answers HTTP 403 in a cloud
   routine session, so none of them is a route here. `ready_for_review` is a
   Claude Code Remote proxy route, not public GitHub REST, so you will not
   find it in GitHub's docs; posting to a bogus `.../ccr/<name>` returns a
   404 that enumerates the real ones. Never send that call in
   the same second the draft opens, because the `CI Gate` can then read
   `BLOCKED` with a green real run (#10282). Recovery:
   `gh api -X PUT repos/mattbutlerengineering/mattbutlerengineering/pulls/<N>/update-branch`.
   After that, push once per review round. Never
   push to a pull request whose CI is queued or running, because each push
   cancels that run. A non-draft PR opened while the CI queue is saturated is
   blocked by `scripts/pr-budget.mjs`.

Never bundle a finding that section 3 holds for the Owner (security, policy, or
a guardrail path) with fixes `merge-queue.yml` (`reviewed-merge` job) can merge: give it its own
`needs-review` pull request, which does not count against rule 8.

If one finding's gates cannot go green, drop its commit and keep the rest.
If none can, open no pull request. Discard the branch and treat each finding
under section 4, with what you learned in the issue body.

## 3. Review, then hand off

1. Run the `reviewer` agent (`.claude/agents/reviewer.md`; see
   `docs/routines/agent-neutral.md`) with the diff, the finding, its evidence and the gate output.
2. Post one PR comment whose first line is exactly
   `reviewer-verdict: <pass|flag> (score <N>, threshold 7) at <head SHA>`, with the findings
   below it. The queueEfficiency sensor counts a PR as reviewed only from this
   line, and `merge-guard.mjs` rejects a pass line that names any SHA other
   than the head (#11661).
3. On a flag or a score below 7, fix what it found, re-run the gates and
   review once more. Before you push that fix, follow "Before every later
   push" below. If it is still flagged, label the PR `needs-review` and move
   on.
4. On a pass with a score of 7 or higher, post a second PR comment whose
   first line is exactly
   `reviewed-merge: <head SHA, all 40 characters> PASS <score>/10`, then add
   the `reviewed` label. `merge-queue.yml` (`reviewed-merge` job) merges the PR once `CI Gate` is
   green on that SHA. Do not push to the branch after this comment, because
   the verdict names the head SHA.
5. Never call the merge endpoint yourself and never enable auto-merge. The
   cloud auto-mode classifier denies merges from routine sessions (#6125), and
   `merge-queue.yml` (`reviewed-merge` job) is the merge path.

**Before every later push, confirm the PR is still open (#10184).** Someone
else can merge or close the PR while the review runs, and a merge deletes its
head branch. `git push` to a deleted branch does not fail. It recreates the
branch and prints `* [new branch]`, exactly as a first push does, so the
commit sits on a branch that no PR reads.

- Before the push, run
  `gh api 'repos/mattbutlerengineering/mattbutlerengineering/pulls/<N>' --jq '"\(.state) \(.merged)"'`.
  Push only when it prints `open false`.
- After the push, run the same call with `--jq '"\(.state) \(.head.sha)"'`. It
  must print `open` and the SHA that `git rev-parse HEAD` prints. The API's
  `.head.sha` can lag a push by a few seconds, so on a mismatch run the call
  once more after 10 seconds. If it still does not print `open` and your SHA,
  or if the push printed `* [new branch]` for a branch that already had a PR,
  the fix did not reach the PR: run the before-the-push call again and follow
  the `closed true` or `closed false` route below.
- If the call prints `closed true`, the PR merged. Do not push to its branch.
  Run `git fetch origin main`, branch `fix/<routine>-<slug>-followup` off
  `origin/main`, apply the fix there, and open a follow-up pull request under
  section 2 that names the merged PR. Review it under this section.
- If the call prints `closed false`, the PR was closed without merging. Do not
  push and do not reopen it. Say so in your report.
- If the call still prints `open false`, the PR is open but your push did not
  become its head. Label the PR `needs-review`, report the fix as not shipped,
  and do not push again.
- "Pushed to the branch" is not "reachable from `main`". Report a fix as
  shipped only when all three of these hold. Run
  `gh api 'repos/mattbutlerengineering/mattbutlerengineering/pulls/<N>' --jq '"\(.merged) \(.head.sha) \(.merge_commit_sha)"'`.
  - `.merged` is `true`.
  - `.head.sha` equals the SHA you pushed, the one `git rev-parse HEAD`
    printed at push time. A PR that merged before your push keeps its older
    head, so a merged PR alone proves nothing about your fix.
  - After `git fetch origin main`,
    `git merge-base --is-ancestor <.merge_commit_sha> origin/main` exits 0.
    Merges here are squashed, so test the PR's merge commit, not the SHA you
    pushed.

**Hold these for the Owner.** Label the PR `needs-review` and do not add the
`reviewed` label when the PR does any of these:

- fixes a security problem;
- encodes a product or policy decision;
- changes the automation's own guardrails, meaning anything that instructs
  agents or decides whether a PR is reviewed or merged: `.github/**`,
  `.claude/**` (settings, hooks, rules, agents, skills), `docs/routines/**`,
  the root `CLAUDE.md` or `AGENTS.md`, `scripts/reviewed-merge.mjs`,
  `scripts/merge-guard.mjs`, `scripts/parallel-pr-review.mjs`,
  `scripts/fast-path-decision.mjs`, `scripts/merge-queue-eligibility.mjs`,
  `scripts/issue-author-trust.mjs`, `scripts/pr-branch-trust.mjs`,
  `scripts/lib/merge-review-evidence.mjs`, `scripts/lib/guardrail-paths.mjs` or
  `packages/agent-core/src/pr-risk-classifier.ts`. A reviewer must never be
  the only check on an edit to its own rules.

`merge-queue.yml` (`reviewed-merge` job) refuses every PR that touches one of those
guardrail paths or a gate path (`docs/adr/**`, `docs/design/**`, any `prd.md` or
`architecture.md`), and every PR from a fork. Gate paths need no extra step; a
guardrail PR still needs the `needs-review` label, or nobody picks it up.

Use `gh api` REST (`repos/mattbutlerengineering/mattbutlerengineering/issues/<N>/comments`
and `.../labels`) for comments and labels whenever a GraphQL-backed `gh`
subcommand answers HTTP 403 — the built-in GitHub MCP tools are retired in CCR.
End every comment with the hidden marker `<!-- mbe-automation -->` on its own
last line.

## 4. When you file an issue, fix it in the same fire

**Rule (Owner, 2026-12-09, #11615).** When a fire files an issue, or is about
to, fix it in that same fire. This section overrides any routine prompt that
says to file an issue instead of fixing, or that caps the fixes per fire.

- A finding past the routine's cap, or one that would push the batched pull
  request past about 400 lines, gets a separate pull request with
  `Closes #<N>`. Review it under section 3.
- A policy-neutral fix to a guardrail path gets a separate `needs-review` pull
  request.
- Open at most 2 separate pull requests per fire, and none while 2 from your
  routine are already open. File the rest as `ready`.
- A separate `needs-review` pull request waits for the Owner, so end its title
  with ` (<routine name> held)`. That keeps it out of the routine's open-PR
  limit. Open none while 3 of them are open.
- A security problem you can fix gets a `needs-review` pull request and no
  issue. No pull request limit applies to it, so never file it as `ready`.
  Leave exploit detail out of that pull request's title and body.
  For one you cannot fix, follow the routine's own security rule and leave out
  exploit detail.
- Label an issue you are fixing `in-progress`, never `ready`, so no other
  routine takes it. Move it to `has-pr` when the pull request opens. If you
  abandon the fix, remove `in-progress` and label it `ready`.

Leave an issue unfixed only when one of these is true:

- You could not establish the root cause this fire.
- The fix needs a human: a credential, account access, spending money, or a
  product or policy decision.
- The gates could not go green. (A fix the reviewer flagged twice stays open
  as a `needs-review` PR, per section 3; do not also file an issue.)
- The fire or the routine has reached a pull request limit above.

Fix several issues in one fire when it makes sense (Owner, 2026-12-09): they
share a cause, a file or a package, or each is small. Batch them as section 2
step 8 says, one commit and one `Closes #<N>` each.

A `feature-proposal` from the ideate skill is not covered: it waits out its veto
window.

Deduplicate first: search open and recently closed issues, and skip anything
labeled `vetoed`, `deferred` or `wontfix`. Write self-contained acceptance
criteria and include the evidence and any partial root cause you found, so the
next agent does not start from zero. Label an unfixed issue `ready` when an
agent can fix it, or `ready-for-human` when only the Owner can act.

## 4b. Close the class, not just the instance

A fix that only repairs this one instance lets the same defect return. After
each root-caused fix, ask what would have stopped it, and add the cheapest
mechanism that does, in the same PR (a separate commit is fine). Pick the
first row that fits:

| The defect was...                                       | Add                                                                                        |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| A code pattern a regex or AST can spot                  | An ESLint rule (`eslint.config.js`) or an ADR `prohibited_patterns` entry for `check-adr`  |
| An import crossing a module boundary                    | A `.dependency-cruiser.cjs` rule                                                           |
| A doc, table or config that drifted from its source     | A `scripts/__tests__/*.test.mjs` test that reads both and compares them                    |
| A design choice with a reason future agents will reopen | An ADR in `docs/adr/` (status `active`), with a `prohibited_patterns` entry when checkable |
| A trap with no mechanical check                         | A one-line `.claude/rules/gotchas*.md` entry, only if no test or lint rule can pin it      |
| A slow or flaky step                                    | A budget or guard in the existing metric script, not a new script                          |

Rules:

- The mechanism must fail on the original defect. Revert your fix locally and
  confirm the new rule or test goes red, then restore the fix. When the fix
  already merged (the mechanism-backlog case), check out the parent of the fix
  commit in a scratch worktree instead and confirm the rule goes red there and
  green on current `main`.
- Run the new rule over the whole repo. If it fires on existing code you did
  not touch, scope it to the paths you fixed or add the hits to the rule's
  baseline. Do not widen the PR to fix them.
- Prefer a test or lint rule over prose. Prose in an instruction file loads
  into every session and has a size budget (`scripts/check-instruction-budget.mjs`).
- One mechanism per root cause. No speculative rules for defects you did not
  see.
- A routine barred from guardrail paths (`.github/**`, `.claude/**`, `docs/adr/**`
  and the like) picks a row that needs none, or files the rest as an issue.
- If no mechanism fits, that is a valid outcome, but the PR body must say it
  in this form: `Mechanism: none. Considered <row>: <why it cannot catch this>`
  for every row of the table that could plausibly apply, with what you ran or
  searched to decide. A bare "none added", or a reason that would hold for any
  defect ("it is semantic"), is not an answer. A test that cannot fail or a
  test that asserts nothing is a lint-rule candidate: check for an existing
  rule in the repo's lint config before you decide none fits.

A CI failure fix is stricter (ADR-082): the guard is required, and the PR body
carries both lines below. `scripts/merge-guard.mjs` refuses the merge without them.

```
ci-root-cause: <one sentence>
ci-guard: <repo path changed in this PR>
```

With no possible guard, write `ci-guard: none - <external|judgment>: <reason>`.

## 5. Report

The routine's log entry, report or heartbeat note names each PR opened and
each issue filed, and says which findings were fixed and which were ticketed
and why.

Each fixed finding also names the mechanism added under section 4b (rule,
test, ADR or gotcha, with its path) or the one-line reason none fit.
