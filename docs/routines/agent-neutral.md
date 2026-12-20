# Agent-neutral routine conventions

Every `mbe-*` routine prompt in this directory runs on Antigravity (`agy`),
Claude Code, Codex, Gemini CLI or omp. The prompt of record is the fenced block under `## Prompt` in
`docs/routines/<name>.md`; schedulers send only a stub that names the routine
(`scripts/routines/run.mjs`, `buildStub`). An edit here takes effect on the next
fire with no change to any live trigger. Pinned by
`scripts/__tests__/routine-prompts-neutral.test.mjs`.

Read these rules once, before step 1 of the prompt.

## Skills

A prompt that says "follow the skill `<x>`" means: read `.claude/skills/<x>/SKILL.md`
in this checkout and do what it says. Do not depend on a slash command or on a
skill loader. Plugin skills that are not in this repo (`implement-queue`) are
cloned from the URL the prompt names.

## Reviewer and specialist sub-agents

A prompt that says "run the reviewer" or "run the specialist `<s>`" means: apply
the agent definition in `.claude/agents/<name>.md` to the diff and report its
verdict in the format the prompt gives.

- If your agent can start an isolated read-only sub-agent, use it.
- If not, review in a separate pass of your own, after you have stopped editing,
  and say in the verdict comment that the review was done inline.
- A reviewer never edits. Snapshot `git status --porcelain` before and compare
  after; a change invalidates the verdict.

## Isolation

Work in a git worktree off `origin/main`, never in the primary checkout. Start
with `pnpm bootstrap:worktree` when `node_modules` is missing. Never commit to
`main`. Open one pull request, as the prompt says.

## GitHub and shell

Use `gh api` (REST). The GraphQL-backed `gh issue|pr|label|search|repo`
subcommands fail in some cloud sessions (#5958); use them only when they work.
Do not use `status` as a shell variable name (read-only in zsh).

## Heartbeat

Where a prompt ends with a heartbeat step, run it on every fire, including a
failed one. A routine that exits without it reads as dark to
`scripts/routine-liveness.mjs`.
