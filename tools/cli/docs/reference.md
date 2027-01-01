# @mbe/cli reference

File map and per-command usage, moved out of [CLAUDE.md](../CLAUDE.md) so they don't load into context every time a CLI file is read. The rules (adding a new command, package commands) stay in CLAUDE.md. The source of truth is `src/` — run `node tools/cli/dist/index.js <command> --help` for current flags.

## Structure

```
src/
├── index.ts           # Commander program setup
├── command-loaders.ts # Lazy per-command module loaders
├── config.ts          # CLI configuration (auth tokens, API URLs)
├── commands/
│   ├── agent.ts       # agent run/start/list/status/logs/cancel/delete/orchestrate/cost
│   ├── agent-eval.ts  # agent eval — run golden-task eval suite
│   ├── agent-frontmatter.ts  # agent frontmatter — parse yaml agent block from issue body
│   ├── adr.ts         # check-adr — validate Architecture Decision Records
│   ├── check-deps.ts  # check-deps — dependency version enforcement
│   ├── issue.ts       # issue transition — apply label-machine state transitions
│   ├── lanes.ts       # lanes start/status/resume/stop — parallel Herdr improvement lanes
│   ├── login.ts       # login — authenticate with Auth0
│   ├── logout.ts      # logout — clear local tokens
│   ├── loop.ts        # loop — run command repeatedly on interval
│   ├── sync-rules.ts  # sync-rules — sync Claude rules across packages
│   ├── users.ts       # users — API user management
│   └── whoami.ts      # whoami — show current user
└── __tests__/         # Test files
```

## Key Commands

### Agent (local mode — runs via @mbe/agent-core)

```bash
mbe agent run "Fix the login bug"    # Create worktree, run Claude, get PR
  --adapter <type>                   # auto, claude, claude-cli, opencode, grok, omp (default: claude)
  --model <model>                    # default: claude-sonnet-5-5
  --max-budget <usd>                 # default: 1.00
  --max-turns <n>                    # default: 50
  --no-pr                            # skip PR, keep worktree
  -v, --verbose                      # stream agent events
```

### Agent (API mode — requires agent service on :3003)

```bash
mbe agent start "task"     # Create session via API
mbe agent list             # List all sessions
mbe agent status <id>      # Get session details
mbe agent cost [id]        # Show the cost of one session, or a summary
mbe agent logs <id>        # Stream SSE events
mbe agent cancel <id>      # Cancel running session
mbe agent orchestrate "task"  # Decompose → parallel sessions → PRs
```

### Issue frontmatter

````bash
gh issue view <n> --json body -q .body | mbe agent frontmatter
# Parses the ```yaml agent block from an issue body into mbe agent run flags.
# Empty output = no usable overrides (fall back to model router).
# Warnings → stderr, always exits 0. Schema: docs/agents/issue-tracker.md
````

### Context Management

```bash
mbe sync-rules             # Sync Claude rules across packages
```

### Development

```bash
mbe check-adr --staged     # Validate staged changes against ADRs
mbe check-deps             # Enforce dependency version constraints
mbe issue transition <n>   # Apply a label-machine state transition to a GitHub issue
  --to <state>              # ready|in-progress|has-pr|agent-failed|agent-skip
```

### Model Governance

```bash
mbe check-model "<directive>"  # Verify recommended model tier for task complexity
  --issue <number>             # Fetch issue body as the directive
```

### Lanes (6 parallel Herdr improvement lanes)

```bash
mbe lanes start             # Launch missing lanes
  --kind <kind>              # agy|claude|codex (default: agy)
  --lanes <csv>               # Comma-separated lane IDs or short names
  --stagger-ms <ms>          # Delay between starting lanes (default: 60000)
  --dry-run                  # Print planned commands without side effects
mbe lanes status            # Show live status table for the 6 lanes
  --lanes <csv>
mbe lanes resume            # Re-prompt clean drained lanes
  --lanes <csv>
mbe lanes stop               # Stop running lane agents
  --lanes <csv>
  --close-workspaces          # Also close Herdr workspaces
```
