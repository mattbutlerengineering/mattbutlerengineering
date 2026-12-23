# Claude Code reference

Reference tables and mechanics moved out of the root [CLAUDE.md](../CLAUDE.md) so they do not load into every session. Each topic lives in its own focused file under `docs/claude-reference/`:

| Topic                                                                                                  | File                                                                                       |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| Skills (directory, plugin skills, repo skills, retired skills)                                         | [claude-reference/skills.md](./claude-reference/skills.md)                                 |
| Subagents (`.claude/agents/`)                                                                          | [claude-reference/subagents.md](./claude-reference/subagents.md)                           |
| `mbe` CLI commands                                                                                     | [claude-reference/cli-commands.md](./claude-reference/cli-commands.md)                     |
| GitHub labels — issue state                                                                            | [claude-reference/labels-issue-state.md](./claude-reference/labels-issue-state.md)         |
| GitHub labels — PR merge gates & provenance                                                            | [claude-reference/labels-merge-gates.md](./claude-reference/labels-merge-gates.md)         |
| Session learning & feedback loop (`.claude/memory/`, `reflections/`, `improvement-loop/`, `sessions/`) | [claude-reference/session-learning.md](./claude-reference/session-learning.md)             |
| Cross-session memory & Continuous Improvement Loop                                                     | [claude-reference/continuous-improvement.md](./claude-reference/continuous-improvement.md) |
| MCP servers & observability (Langfuse, Sentry, Semgrep, Playwright)                                    | [claude-reference/mcp-and-observability.md](./claude-reference/mcp-and-observability.md)   |

The Skills, Subagents and `mbe` CLI tables are guarded against drift from the repo tree by `scripts/check-claude-md-table-drift.mjs` (in `repo-audit`) — keep their headings exact.
