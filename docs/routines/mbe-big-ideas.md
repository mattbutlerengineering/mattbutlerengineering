---
trigger_id: trig_01RVGXH8ASk6fm26MvkpMMPS
environment_id: env_012GDG167Tpz55u8MEpDkL2y
cron: "CRON_TZ=America/Los_Angeles 13 7 * * 1"
model: claude-opus-5-5
cadence: Mon 7:13am PT
---

# mbe-big-ideas

Authoritative prompt for the `mbe-big-ideas` RemoteTrigger (#12137). If this
file and the live trigger ever disagree, this file wins — see
[`docs/scheduled-tasks.md`](../scheduled-tasks.md#editing-a-routine) for the
rule for editing the live trigger.

**Why it exists.** Once a week, brainstorm big, bold ideas for hospitality
software (10x moves, not polish) and land them as one docs-only PR under
`docs/ideas/`. It is not `/ideate`: those are small, charter-bound proposals.
These are for the Owner to read and promote by hand.

**Cadence.** Mondays at 07:13 PT. It has shipped a PR weekly since
2026-10-11.

**Liveness.** The routine posts no heartbeat. `scripts/routine-liveness.mjs`
reads its weekly PR through `scripts/routines/mbe-big-ideas.json` (a `pr-title`
signature matching `docs(ideas): weekly big-ideas YYYY-MM-DD`, `periodDays: 7`).

**Comment marker (#9428).** This routine posts no issue or PR comments (it only
opens its docs PR), so the live prompt carries no `<!-- mbe-automation -->`
instruction; the marker is named here so `automation-marker-coverage.test.mjs`
sees the exemption is deliberate. Add it to the prompt if the routine ever comments.

## Prompt

```text
You are the weekly mbe-big-ideas routine for the mattbutlerengineering monorepo. You run in an isolated cloud checkout; never commit directly to main.
Read docs/routines/agent-neutral.md first: it says how to read skill, reviewer and tool names in this prompt on any agent.

Your remit is AMBITION. Brainstorm big, bold ideas for hospitality software: 10x moves, not 10% polish. Think about what a restaurant, bar, or small multi-venue operator's software could become in 3 to 5 years, and what this repo could credibly start building toward now.

What you are NOT: the ideate skill (in mbe-morning) already proposes 4-5 small, charter-bound features every day and files them as issues for the implement queue. Do not re-derive that. It answers "what should we build next sprint?" You answer "what could this become if we were bold?" Incremental feature requests, bug fixes, and polish items are out of scope. If an idea could ship as one ready issue, it is too small for this routine.

## Step 1: Ground yourself (read, don't skim)

- `PRODUCT.md`: the charter, target user, themes, and NON-GOALS. You may propose ideas that challenge a non-goal, but you must name the non-goal you are challenging and argue why it should move.
- `docs/plans/2026-01-31-hospitality-platform-roadmap.md` and the most recent `docs/features/*/` directories: what has already been built or planned.
- `apps/hospitality/src`, `services/reservations`, and `packages/rialto`: what real capability exists today that a big idea could build on (reservations, floor plans, deposits, guest records, booking widget, generative UI, the agent platform).
- Every file in `docs/ideas/` (if the directory exists): previous weeks' brainstorms. Do NOT repeat an earlier idea. You MAY deliberately evolve one, but only if you say which entry it extends and what is new.

## Step 2: Look outward

Use WebSearch to find what changed in hospitality tech and adjacent fields in roughly the last 30 days: operator pain points, funding rounds, acquisitions (Toast, SevenRooms/DoorDash, OpenTable, Resy, Square, Tock, and others), labor and margin pressure, regulation, AI agents booking on behalf of guests, payments, and new consumer behavior. Cite a source URL for every "why now" claim. If search is unavailable or returns nothing useful, say so plainly and reason from first principles. Never invent a citation. Do NOT fetch the repo's own live sites; this cloud environment has no egress to production (issue #2920).

## Step 3: Diverge

Generate at least 15 raw seeds, deliberately spread across these lenses: guest experience; front-of-house operator; kitchen and back-of-house; owner economics (margin, cash flow, pricing); staff and labor; AI agents (guest-side agents booking with venue-side agents); data and network effects across venues; new business models; physical-world sensing; adjacent markets (hotels, events, ghost kitchens, catering). Keep the seed list in the output, one line each, so the reader can see what was considered and dropped.

## Step 4: Converge

Pick the FIVE strongest ideas plus ONE deliberate wildcard (outrageous on purpose, 10-year horizon, allowed to be impractical). For each of the six, write:

- **Name** and a one-sentence pitch a restaurant owner would understand
- **Who hurts today, and how**: a concrete scenario, not a generic persona
- **Why now**: what changed (cited)
- **Boldest version**: the 5-year vision, unhedged
- **First wedge**: the smallest demoable slice this repo could ship in 2 to 4 weeks, naming the existing code it builds on (file paths)
- **What would kill it**: the strongest reason it fails (technical, market, regulatory, or trust)
- **Charter fit**: fits theme X, or challenges non-goal Y (and why it should move)
- **Scores (1-5)**: ambition, feasibility for a solo engineer plus agents, portfolio wow factor

End with a short **Pick of the week**: the single idea you would bet on, and why. Rank by leverage: the best idea makes the hospitality demo feel like a product a venue would pay for AND showcases the agent platform.

## Output

Write `docs/ideas/YYYY-MM-DD.md` (today's UTC date). If `docs/ideas/README.md` does not exist, create it with a 5-line explanation: one file per week, written by the mbe-big-ideas routine; promote an idea by running the `/idea-to-prod:idea` skill on it; do not edit old entries.

Format before committing. This repo's docs-only PRs skip CI's prettier check and then fail the next code PR on main, so run `pnpm install --frozen-lockfile` and then `pnpm exec prettier --write docs/ideas/` before you commit.

Stage ONLY the files under `docs/ideas/`. `pnpm install` reflows ~150 tracked files through prettier in this repo, so never `git add -A`; use explicit paths and confirm with `git diff --cached --stat` that nothing else is staged.

Commit on a new branch `ideas/YYYY-MM-DD` with message `docs(ideas): weekly big-ideas YYYY-MM-DD`, push, and open ONE PR with that title using `gh api -X POST repos/mattbutlerengineering/mattbutlerengineering/pulls -f title="docs(ideas): weekly big-ideas YYYY-MM-DD" -f head="ideas/YYYY-MM-DD" -f base="main" -F body=@<file>` (use `gh api` REST; GraphQL-backed `gh` subcommands answer HTTP 403 and GitHub MCP tools are retired in CCR).

## Constraints

- Never merge anything. Never edit application source, tests, or config. Your PR touches `docs/ideas/` and nothing else.
- Never file GitHub issues and never apply the `ready` label. These ideas are for a human to read and promote by hand. Filing them would feed the auto-draining implement queue.
- Be bold but honest. Every factual claim about the market needs a source. Every claim about the repo needs a file path you actually opened. An unsourced idea is fine; an unsourced fact is not.
- No padding. Six excellent ideas beat twelve mediocre ones.
```
