# Claude Code Reference — Session Learning & Feedback Loop

Back to [docs/claude-reference.md](../claude-reference.md).

## Session Learning & Feedback Loop

Four `.claude/` directories work together to capture agent learning across sessions, distinguish between human-driven and loop-discovered insights, and feed them back into project guidance: `.claude/memory/`, `.claude/reflections/`, `.claude/improvement-loop/`, and `.claude/sessions/`. See `.claude/memory/README.md`, `.claude/reflections/README.md`, and `.claude/sessions/README.md` for local documentation.

(`.claude/agent-spend/` and `.claude/state/` also live under `.claude/` but are plain data caches — agent spend telemetry and a Dependabot cache respectively, neither read nor written as part of the learning loop — so they're deliberately out of scope here.)

### `.claude/memory/` — Corrections and Reinforcements

**Holds:**

- `corrections/` — capture files when the agent makes mistakes
- `reinforcements/` — capture files when the agent succeeds

**What writes to it:**

- A human (or an agent at the human's request) writing the capture file directly — see [Capturing a correction by hand](#capturing-a-correction-by-hand) below. **There is no `/reflect` skill**: these docs named one for months and it has never existed in this repo's history or in `~/.claude/skills/` (measured, https://github.com/mattbutlerengineering/mattbutlerengineering/issues/5586)
- Manual session notes captured by the user

**What reads it:**

- No hook loads it at session start; lessons reach sessions once promoted into `gotchas.md`

**Structure:**
Each file is named `YYYY-MM-DD-<slug>.md` with frontmatter:

- `date`, `session`, `trigger` (what went wrong), `correction` (fix), `root_cause` (why), `prevention` (how to avoid)
- For reinforcements: `action`, `context`, `pattern`
- Corrections include `feeds_back_into:` field linking to where they were promoted (e.g. `.claude/rules/gotchas.md#releases-changesets--rialto`)

**Examples of promoted entries:** every file currently in `.claude/memory/corrections/`
carries a `feeds_back_into:` field, i.e. all of it has been promoted (verify with
`grep -L feeds_back_into .claude/memory/corrections/*.md`, which should print nothing):

- **2026-03-27** CDN-cache/Workers constraint → `gotchas.md § Deploy / static sites` ("Static sites must deploy as Cloudflare Workers...") — correction file itself has since been pruned from the corpus
- **2026-04-23** changesets push-ordering rule → `gotchas.md § Releases` ("Push before you version...") — correction file itself has since been pruned from the corpus
- **2026-04-25** zsh `$status` reserved-variable trap → `gotchas.md § Shell (zsh)` ("Never use `status` as a shell variable name...")
- **2026-09-21** ACMM human-touch-ratio gate reading the repo's own attribution trailer as a human touch → `gotchas-ci-authoring.md` ("A gate that grades the automation must not read a signal the automation itself emits...")
- **2026-09-21** stale local checkout misread as current source → `gotchas.md § CI` ("A stale primary checkout reads clean and plausible...")
- **2026-12-19** routine marker fence outside the live prompt block → `scripts/__tests__/automation-marker-coverage.test.mjs`
- Rialto setState-in-useEffect (advisory lint warn) → `gotchas-ui.md` ("Rialto components should not call `setState`...") — moved out of `gotchas.md` into this path-scoped sibling by #11034

This list is illustrative, not authoritative — it will go stale again the moment a
new correction is promoted and nobody updates it. Trust `grep -L feeds_back_into` and
each entry's own `feeds_back_into:` field over this prose.

### `.claude/reflections/` — Session Summaries and Root-Cause Analysis

**Holds:**

- `README.md` — format documentation
- `YYYY-MM-DD-<slug>.md` — individual reflections captured after sessions or multi-retry debugging

**What writes to it:**

- A human writing the reflection file at session end, synthesizing corrections and reinforcements into actionable insights (same hand-written path as `corrections/` — no `/reflect` skill exists)
- `scripts/revert-rca.mjs` (run by hand via `/revert-rca-loop`) tasks an agent to write RCA documents after PRs are reverted (e.g. `RCA-PR-5949.md`)

**What reads it:**

- Manual review to understand past debugging paths and architecture decisions

**Distinction from memory:** Reflections are the analytical layer. A memory correction is raw ("user said X was wrong"). The reflection synthesizes it ("why that happened, what changed, what prevents recurrence").

### `.claude/improvement-loop/` — Autonomous Loop Telemetry

**Holds:**

- `log.md` — append-only daily run log of autonomous loop sensors (ACMM score, CI health, issue feedback, etc.)
- `revert-log.md` — historical log of detected PR reversions (no live writer)

**What writes to it:**

- Scheduled loops (`/learning-loop`, `/ideate`, etc.) append a dated entry with sensor state, regressions detected, and verification results

**What reads it:**

- `/claude-md-improver` scans `log.md` for recurring gotcha-discovery patterns (e.g. the ten separate entries on "missing `gh` in cloud sessions" before it earned a gotchas bullet)

**Purpose:** Append-only record of autonomous-loop health and sensor trends. Used to detect regressions, discover repeat problems, and bootstrap new gotchas. The log does **not** contain detailed reasoning (that goes to reflections); it's a summary of facts and thresholds.

### `.claude/sessions/` — Per-Session Summaries

**Holds:** one archived summary per session, named `YYYY-MM-DD-<slug>.md`.

**What writes to it:** during a session, the agent maintains `.claude/session-summary.md` as a scratchpad (started from `.claude/session-summary.template.md`). At session end, the `session-archive.sh` Stop hook copies it here as `YYYY-MM-DD-HHMMSS.md` unless it's still byte-identical to the template; renaming to the slug convention is a manual step the hook can't do for you.

**What reads it:** `plugins/acmm/scripts/substance.js`, for the `acmm:session-summary` and `acmm:session-continuity` criteria — both read the frontmatter `date:` only (never a body date) and require an entry within the last 90 days.

**Distinct from `.claude/session-logs/`** — a similarly-named but unrelated directory holding JSON session transcripts written by the `session-logger.sh` hook and pruned by the `session-log-rotate.sh` SessionStart hook (90-day/500-file cap). Nothing cross-references the two.

Full mechanics, including a guard bug that silently disabled the archive hook for most of its life (#910 → #5598): [`.claude/sessions/README.md`](../../.claude/sessions/README.md).

### Promotion Path: Corrections → Gotchas

The `.claude/rules/gotchas.md` file is the canonical source for project-specific traps. Entries come from two sources:

| Source                                                           | How it lands in gotchas                                                                                | Approval gate                                      | Example                                                                       |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------- | ----------------------------------------------------------------------------- |
| **Human error** (hand-written correction)                        | Manual PR to CLAUDE.md after user says "this should be documented"                                     | User review during PR                              | Rialto setState-in-useEffect ban                                              |
| **Loop discovery** (from `/idea-to-prod:knowledge-base` harvest) | The harvest mines session transcripts for failed-then-fixed arcs, proposes entries, user reviews in PR | The harvest proposes (human approves in PR review) | Missing `gh` CLI in cloud sessions (discovered 10 times in logs before entry) |

`gotchas.md` restates this in its own header — read it there rather than from a copy here. This paragraph used to quote that header verbatim and drifted from it twice (it still named `/ship-loop`, removed in #5592, and `/reflect`, which never existed), so the quote is deliberately gone: a duplicated sentence that must be kept in sync is a drift generator, not documentation.

**Why the distinction?** Hand-written corrections are interactive — the human has the transcript and is capturing intentional feedback. The knowledge-base harvest (`/idea-to-prod:knowledge-base`) runs after a session ends and discovers patterns the human never said out loud. Hand-written corrections land in `corrections/`; harvested lessons land in `gotchas.md` as project traps.

### Capturing a correction by hand

`.claude/memory/corrections/` is written with an ordinary file write — no tooling stands between you and it, so growing the corpus depends entirely on someone remembering to do it. [#5585](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/5585) found the corpus had sat frozen for four months while `plugins/acmm/scripts/substance.js`'s `acmm:correction-capture` check kept scoring it as healthy; the fix (#5593) made that check require a qualifying entry within the last 90 days, not merely one that exists — it does not make the writing itself automatic. Verify the corpus's actual freshness with `ls .claude/memory/corrections/ | sort | tail -3` rather than trusting a date pinned here, since any date in this sentence goes stale the day after the next entry lands. Create `YYYY-MM-DD-<slug>.md` with the `date` / `session` / `trigger` / `correction` / `root_cause` / `prevention` frontmatter that [`.claude/memory/README.md`](../../.claude/memory/README.md) specifies, and add `feeds_back_into:` once the lesson is promoted into `gotchas.md`. `plugins/acmm/scripts/substance.js` reads those frontmatter dates, so an entry with a body date but no frontmatter date does not count.
