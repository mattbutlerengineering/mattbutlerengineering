---
paths:
  - "docs/routines/**"
  - "docs/scheduled-tasks.md"
  - ".claude/skills/**"
  - ".claude/agents/**"
  - ".claude/implement-queue.md"
  - ".claude/settings.json"
  - "scripts/cloud-session-bootstrap.mjs"
---

# Known gotchas: Claude Code Remote / cloud sessions

> Moved verbatim from `gotchas.md` to load only when matching files are read. Same entry format.

- **Cloud sessions self-bootstrap**: `SessionStart` hook `scripts/cloud-session-bootstrap.mjs` installs and builds `@mbe/cli...` when `CLAUDE_CODE_REMOTE=true` and `node_modules` is missing (#8169).
- **CCR sessions have `gh`, but GraphQL-backed subcommands are blocked; `gh api` REST works** (#5958). `gh auth status` reporting an invalid token is misleading.

  | Symptom                                                               | Meaning                                                                                  |
  | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
  | `HTTP 403: GitHub GraphQL is not available from Claude Code sessions` | Any `gh issue`/`pr`/`label`/`search`/`repo` metadata call, not a named few; use `gh api` |
  | `HTTP 403: Resource not accessible by integration`                    | No `actions: write`: cannot dispatch workflows by any path                               |
  | `401 Bad credentials` on `gh api`                                     | Different class: token scoped for git-over-HTTPS only (#3689/#3937)                      |

  `mbe check-model --issue` and `mbe issue transition` fail here likewise. **`gh api` REST is the only path; `mcp__github__*` is retired bar `subscribe_pr_activity`** (2026-12-01). CCR environments change without a repo diff: re-measure if symptoms differ.

  - **Large MCP results land on disk, not in context**: an over-cap result is written to a file and the tool returns its path; read it with `jq`, don't re-query.
  - **Pin error-shape detectors to a string captured verbatim from a real log** (#6312). `--search "label:a label:b"` ANDs labels (comma form ORs); REST `state_reason` is lowercase.

- **Auto mode's classifier denies PR merges (`[Merge Without Review]`, #6125).** Locally a `.claude/settings.json` allow rule matching one plain merge call passes; cloud routines ignore it (2026-11-07). Still denied: stop merging; routines use the `merge-queue.yml` reviewed-merge job (#13628).
