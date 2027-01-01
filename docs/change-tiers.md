# Change Tiers

Risk classification for pull requests in this monorepo. Used by the `tier-classifier` workflow and by reviewers (human and agent) to decide which scrutiny each change deserves.

> **ACMM L4 governance.** Uniform review on every PR is either too strict (slow trivial work) or too loose (under-scrutinizes risky work). This file makes the policy explicit so the system can route appropriately.

## The tiers

| Tier               | Label            | Routing                                                            | Approval needed                                                                                           |
| ------------------ | ---------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| **T1 — trivial**   | `tier:trivial`   | Auto-mergeable when CI green                                       | Pre-commit hook only                                                                                      |
| **T2 — standard**  | `tier:standard`  | Reviewer agent + human approval                                    | `reviewer` agent + 1 human review                                                                         |
| **T3 — sensitive** | `tier:sensitive` | Reviewer agent + specialist agents + human approval                | `reviewer` + at least one specialist (`adr-compliance-reviewer` or `migration-reviewer`) + 1 human review |
| **T4 — critical**  | `tier:critical`  | All of T3, plus an ADR or `meta-improvement` issue documenting why | Same as T3, plus the user (Matt) personally                                                               |

The classifier assigns the **highest tier** any matched rule produces. T4 wins over T3 wins over T2 wins over T1.

Classification is **per file**, then the PR takes the highest file tier. A file matching **no** rule is T2 (code the table has never heard of needs a human), so generated, test or markdown files in the same diff can never lower a PR below what its other files need. Before #8398 the T2 default applied only when _no_ file in the PR matched, so a single `llms.txt` or `.md` next to real source produced `tier:trivial` (#8378, #8360). `packages/*/src/**` and `scripts/**` (non-test, non-markdown) are explicit T2 rules. The rule table and `classifyPaths` live in `scripts/tier-escalation.mjs`, loaded from the base branch.

## Classification rules

Rules are evaluated against the PR diff. Each rule maps a path glob (or a structural property) to a tier.

### T4 — critical

- Any file under `prisma/migrations/` that drops a column, drops a table, or renames without backfill (semantic check by `migration-reviewer`).
- Any change to `prisma/schema.prisma` that removes or renames a field on a model that has prod data.
- Any change under `infrastructure/pulumi/` that affects the `prod` stack (changes detected by Pulumi preview).
- Any change to `.github/CODEOWNERS`, or any file under `.github/workflows/**` — every workflow file, not just the five that gate merge (#12685 broadened this from `codeql.yml`, `coverage-gate.yml`, `tier-classifier.yml`, `auto-merge.yml` and `merge-queue.yml` to all ~90 workflow files, including `ci.yml` itself, matching the issue's literal ask that ".github/workflows changes require owner approval").
- Any change to `scripts/resolve-pr-metadata.mjs` (supplies the base ref, head SHA, title and body the classifier trusts) or `scripts/merge-queue-eligibility.mjs` (decides auto-merge eligibility from the tier label).
- Any change to `scripts/tier-escalation.mjs`, the escalation policy `tier-classifier` applies. `tier-classifier` runs on `pull_request_target`, so the workflow file and every step run from the base side; the PR head is fetched as git objects and diffed, never checked out or executed, and the policy module is read from the PR's **base** branch. That execution context, not a path rule, is why a PR cannot edit the policy (or the resolver, or the workflow) to lower its own tier; the edit itself lands T4.
- Any change to `services/users/src/auth/`, `packages/auth/src/middleware/`, or files implementing authorization checks.
- Any change to `docs/SECURITY-AI.md` (this file's policy peer).
- Any rotation of secrets, tokens, or API keys via repo changes (env templates, `wrangler.toml` bindings, `pulumi/Pulumi.prod.yaml`).
- Any cross-cutting change touching ≥ 5 services or apps simultaneously (broad blast radius).
- **#12685 out-of-band owner-approval gate** (#12679's threat model: a planted instruction in an issue or test file asking an agent to make one of these changes, which the issue/test author must not be able to authorize): any `.env`/`.env.*` file (including the checked-in `.env.example` templates); any file matching `payment(s)|payout(s)|webhook(s)|deposit(s)|stripe|charge(s)|refund(s)*.{ts,tsx,js,jsx}`, case-insensitively (payment/payout destination code, wherever it lives and however it's cased — not just `services/*/src/routes|middleware`, and not just lowercase filenames like `payoutDestination.ts`); `packages/agent-core/src/sandbox.ts` (the agent sandbox's outbound-host allowlist); every file under `.github/workflows/**` (folded into the T4 bullet above). Deterministic path rules in `scripts/tier-escalation.mjs`, same base-branch execution guarantee as the row above.

### T3 — sensitive

- New routes or middleware in `services/*` (Fastify) — auth, validation, error handling matter.
- Changes to `packages/rialto/src/components/*` that modify exported component contracts (props, behavior, events).
- Changes that modify `package.json` `dependencies` (production deps, including transitive via overrides).
- Changes to `overrides` in `pnpm-workspace.yaml` (CVE pins or version locks).
- Changes to `eslint.config.js`, `tsconfig*.json`, `turbo.json`, or other root-level build/lint config.
- Changes to `scripts/check-*` (the gate-enforcement scripts, any extension: the rule in `scripts/tier-escalation.mjs` is `/^scripts\/check-/`, not limited to `.js`).
- Changes to `.husky/*` (pre-commit hook).
- Changes to files that instruct agents (the automation's own guardrails, #10174): the root `CLAUDE.md` and `AGENTS.md`, their extracted reference docs `docs/claude-reference.md` and `docs/agents-reference.md`, `docs/routines/**`, and `.claude/**` except the automation-only `.claude/acmm/state.json` and `.claude/improvement-loop/log.md`. The authority on which paths count is the hold list in [`docs/routines/fix-protocol.md`](./routines/fix-protocol.md) § 3; the classifier rule is `isAgentInstructionPath()` in `scripts/tier-escalation.mjs`. These are therefore never T1, so no unreviewed merge path can land them on CI signal alone.
- Changes to the remaining fix-protocol hold-list paths (#10215): `.github/**` other than `.github/workflows/**` (all of which is T4 above, #12685) and `.github/CODEOWNERS` (also T4), `scripts/reviewed-merge.mjs`, `scripts/fast-path-decision.mjs` and `packages/agent-core/src/pr-risk-classifier.ts`.
- Changes to `apps/*/wrangler.toml` (Cloudflare Worker config).
- Database migration that _adds_ a column or table (no destructive ops, but still mutates schema).
- Any `*.test.ts` deletion or `it.skip`/`describe.skip` addition (loosens test coverage).

### T2 — standard

- New components in `packages/rialto/` that don't break existing exports.
- New utility functions, hooks, or non-public helpers.
- Changes to existing route handlers that don't alter the auth/validation surface.
- Bug fixes in business logic with accompanying tests.
- Changes to `apps/*/src/` that don't touch the wrangler config or auth.
- New ADRs in `docs/adr/` (status: proposed).
- Changes to `overrides` (`pnpm-workspace.yaml`) for `devDependencies` only.

### T1 — trivial

- Documentation-only changes: `*.md` outside `docs/SECURITY-AI.md`, `docs/change-tiers.md`, `docs/review-criteria.md`, active ADRs, and the agent-instruction files listed under T3.
- Comment changes, JSDoc updates, README typo fixes.
- Test-only additions (no production code change in the diff): `*.test.ts|tsx|js|jsx`. `*.test.mjs`/`.cjs` under `scripts/` are T2 (`repo script`) by design.
- Changeset additions (`.changeset/*.md`) that don't modify code.
- Editor config: `.editorconfig`, `.vscode/*`, `.cursorrules` updates.
- `metrics/*.jsonl` appends (these are append-only logs).
- Auto-generated files: `package.json` `exports` regeneration after `pnpm build` in rialto.
- `.claude/acmm/state.json`, `apps/marketing/public/acmm-report.json`, `apps/marketing/public/metrics.json`, `apps/marketing/public/sensor-report.json`, `apps/marketing/public/ai-health-trends.json` — automation-only ACMM/sensor-report audit output, same class as `metrics/**` above.
- `.claude/improvement-loop/log.md` — the learning loop's append-only routine history (#10416); exact path only, so other files in `.claude/improvement-loop/` stay T3. `.github/auto-qa-tuning.json` stays T3 (it changes what auto-QA lets through).

## Modifiers (escalate or de-escalate)

These signals can shift a PR's tier independent of file paths.

**Always escalate to T4:**

- PR title or body contains "secret", "credential", "rotate", "leak", "incident" **as an incident signal**, or a changed file already matched a T3/T4 path rule. Policy lives in `scripts/tier-escalation.mjs` (`decideKeywordEscalation`): a keyword in the title, or in a body sentence that also carries an incident cue (leaked / exposed / compromised / breached / revoked / "rotate the…" / incident report|response|review / security incident), escalates one tier (or to T4 with a sensitive path). A descriptive mention elsewhere in the body (e.g. "needs the E2E credentials") does not escalate (#6655, #6541). Code spans and hyphenated identifiers never count.
- PR body explicitly asks reviewers to bypass a check — a **request**, not a
  mention. `tier-classifier.yml` requires a request cue (please / can you /
  I need / requesting) in the same sentence as the bypass phrase, or a
  line-leading imperative ("Bypass the coverage gate and merge"). Prose that
  describes or critiques a bypass does not escalate: replayed over the 300
  most recent PR bodies, the old mention-matching pattern escalated 9, all of
  them descriptive (#3919 → #3921). Both directions are pinned by
  `scripts/__tests__/tier-classifier-workflow.test.mjs`.
- Author is a new agent (first PR from a new RemoteTrigger or new agent type).

**Escalate one tier:**

- Diff is > 1000 review-surface lines added (size correlates with risk). Generated files and pipeline run artifacts do not count toward the 1000 (#6655, #6610): `pnpm-lock.yaml`, `**/registry.json`, `infrastructure/worker/dep-graph.json`, `docs/architecture/dependency-graph.md`, `**/generated*`, `docs/features/**/*.md`, `docs/fixes/**/*.md`. Other markdown still counts. The list is `EXCLUDED_FROM_SIZE` in `scripts/tier-escalation.mjs` (a test keeps this paragraph in agreement).
- PR is from a fork (external contributor).
- PR has been force-pushed since the last review approval.
- PR removes a test file.

**De-escalate one tier (cap at T2):**

- Diff is < 20 lines added AND only touches files matching T1 globs.
- PR is a Dependabot update for a `devDependencies`-only package with patch-version bump.
- PR is a `chore(deps):` security update with no behavioral change (auto-detected by lockfile-only diff).

## Auto-merge eligibility

This section governs **unreviewed** merge paths — workflows that merge on CI signal alone. For those, **only T1 PRs with all CI checks green are auto-mergeable**. The merge queue workflow (`.github/workflows/merge-queue.yml`) auto-merges PRs labeled `has-pr` (and not `needs-review`) when all CI checks pass, gated by `isAutoMergeEligible()` in `scripts/merge-queue-eligibility.mjs`.

On those paths, T2 and above always require human approval. That includes every agent-instruction file (T3, see above): `isAutoMergeEligible()` checks labels only and consults no path, so the guarantee comes from the tier the classifier assigns, pinned by `scripts/__tests__/tier-escalation.test.mjs`. The user (Matt) is the only required reviewer.

### Exemption: agent sessions that run the review gate

**A `/idea-to-prod:implement-queue` session is not an unreviewed path, and tier does not hold its merges.** It runs the Reviewer sub-agent plus every reviewer `reviewersForDiff()` matches against the diff before merging — a stronger, semantic check than the CI signal this section's tier rule was written to compensate for. Per Matt's standing policy (2026-07-12, reaffirmed 2026-08-06), a PR that passes that gate with green CI merges without waiting for a human, at any tier.

What holds such a PR instead: a `flag` verdict, a specialized reviewer's `block`, a `needs-review` label, or red `CI Gate`.

The rule of thumb is **reviewed vs. unreviewed**, not tier. Applying the tier block to a reviewed session deadlocked the queue on 2026-08-06 — three review-gate-passed PRs parked with nothing merged. See `.claude/implement-queue.md` § "No tier hold".

## How agents apply this

`tier-classifier` workflow assigns the label automatically on PR open and on every push to the PR branch.

`reviewer` agent reads the assigned tier from PR labels and:

1. **T1**: Skim for typos and clarity. Tier 3 nits only.
2. **T2**: Apply Tiers 1 and 2 of `docs/review-criteria.md`. Skip Tier 3.
3. **T3**: Spawn the appropriate specialist agents (in parallel, per the file-area table in `review-criteria.md`). Apply Tiers 1 and 2 fully. End with explicit verdict.
4. **T4**: Spawn all relevant specialists. Apply Tier 1 of the rubric exhaustively. Require an ADR reference in the PR body. Block merge until user (Matt) personally approves.

## When the tiers are wrong

Update this file. Don't carry implicit tier knowledge in your head, and don't manually escalate-by-comment without updating the rules — the next PR with the same shape will get classified the old way.

## Cross-references

- `docs/review-criteria.md` — what to actually look for once a tier is assigned
- `docs/SECURITY-AI.md` — hard prohibitions that apply to T1 through T4
- `.github/workflows/tier-classifier.yml` — the workflow that assigns labels
- `.claude/agents/reviewer.md`
- `.claude/agents/adr-compliance-reviewer.md`
- `.claude/agents/migration-reviewer.md`
