# Claude Code Reference — Continuous Improvement Loop

Back to [docs/claude-reference.md](../claude-reference.md).

## Cross-Session Memory

- **claude-mem** (`/mem-search`, `/smart-explore`, `/make-plan`, `/do`, `/timeline-report`, `/babysit`): Persistent cross-session memory of code patterns, architecture decisions, debugging outcomes. **Unavailable by default** — not installed in this repo or in fresh checkouts; run `npx claude-mem install` first to make these commands resolve.

## Continuous Improvement Loop

Moved from the root [CLAUDE.md § Continuous Improvement Loop](../../CLAUDE.md#continuous-improvement-loop), which keeps the rules (Conductor consent, RemoteTrigger editing, "trust live output").

| Mode                             | How                                       | Pushes to                         | Best for                                 |
| -------------------------------- | ----------------------------------------- | --------------------------------- | ---------------------------------------- |
| **Scheduled** (conservative)     | RemoteTriggers on claude.ai               | PRs for review                    | Background maintenance                   |
| **Implement Queue** (aggressive) | `/loop 30m /idea-to-prod:implement-queue` | Auto-merges green PRs             | Active development sprints               |
| **Conductor** (Owner-attended)   | `/idea-to-prod:conduct #N...` locally     | Merges only on the Owner's answer | A named batch of issues, priced up front |

- **Conductor** is stamped here as tools only (#6364): `python3 tools/factory/conductor.py <plan|open|next|answer|run|merge|close>`, config in `.github/factory.json` → `conductor` (gate `scripts/conductor-gate.sh`; `standing_consent` off, so every merge needs the Owner's in-session answer). Batch state: `docs/factory/batches/<batch>/ledger.jsonl` on `conductor/<batch>`; resuming a batch is `next` again. Local only.
- **Conductor upgrades (stamped at idea-to-prod 0.31.0):** `python3 <plugin>/tools/factory_init.py update .`, where `<plugin>` is `~/.claude/plugins/cache/skills/idea-to-prod/<version>`. It refreshes only what `factory/manifest.json` lists (`"install": "tools-only"`) and keeps `.github/factory.json` (ours; reconcile by hand if the payload's changes are wanted). Verify with `python3 tools/factory/gates.py --selftest` and check `gates.py` reports no `E:` line. Never edit `.github/factory.json` or `docs/factory/` as part of an upgrade, and update the version recorded here.
- **Assembly line** (the factory as an animated page, from the plugin's `assembly-line` skill): published at <https://mattbutlerengineering.github.io/mattbutlerengineering/assembly-line/> by `storybook.yml`, which copies `docs/assembly-line/index.html` into the Pages artifact. The marketing site's Shipped page frames that URL on request (`FactoryFloor.tsx`, allowed by `frame-src` in `infrastructure/worker/csp.js`), so refreshing the file refreshes the site. It is a snapshot of every run in this repo as of its `generated` date. Refresh it from a checkout whose directory is named `mattbutlerengineering` (the page's repo label is the checkout directory's name): `python3 <plugin>/tools/assembly_line.py --out docs/assembly-line/index.html .`, check the diff holds nothing that should not be public, then commit.
- **Skills, plugins and subagents:** see [Skills](./skills.md) and [Subagents](./subagents.md) above. Generic lifecycle skills come from the `idea-to-prod` plugin (local sessions only — cloud routines and Actions don't load it, #6332). The implement-queue's repo-specific behaviour lives in its profile [`.claude/implement-queue.md`](../../.claude/implement-queue.md). `/caveman`, `/tdd`, `/diagnose`, `/reflect` and the other retired user-level skills resolve nowhere; caveman _mode_ in CLAUDE.md's Communication section is a standing instruction, not a skill call.
