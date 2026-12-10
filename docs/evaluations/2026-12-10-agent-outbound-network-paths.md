# Outbound network paths of agent runs — December 2026

Evaluation for #11675 (part of #11602): which network calls can agent runs make, and which could carry repository contents to an unknown host? Nothing here changes code or config. Follow-up work is proposed on #11602.

Method: `origin/main` source read 2026-12-10. Nothing was run, and no live host was contacted. A claim without a file citation is marked **not verifiable from the repo**.

## Summary

| Runtime                                        | Outbound limit in this repo                                                                                       | Can carry repo contents to an unknown host?                                    |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Local session                                  | None in the repo. Bash allow-list is narrow but allows `gh api` (`.claude/settings.json`)                         | Not verifiable from the repo: depends on the Owner's machine and user settings |
| Cloud routine (claude.ai)                      | An environment network policy, set outside the repo. Documented as denying production (`docs/scheduled-tasks.md`) | Not verifiable from the repo: allow-list contents live in claude.ai settings   |
| GitHub Actions (`claude.yml`, implement-queue) | Runner has open egress. Token scope is set per workflow (`permissions:` blocks)                                   | Yes, in principle: no egress filter is configured (see gaps)                   |
| Agent service (`services/agent`)               | Fixed, code-defined hosts only                                                                                    | No arbitrary host found in the routes read                                     |

## Local session

- Skills come from the `skills` marketplace repo, pinned by name in `.claude/settings.json` (`extraKnownMarketplaces`, `enabledPlugins`). Project skills live in `.claude/skills/`.
- Permissions: the allow-list in `.claude/settings.json` auto-approves `gh pr/run/issue *` and a few read-only `git` and `node scripts/*` commands. It does not auto-approve `curl` or `WebFetch`, so those prompt, but whether a prompt is shown depends on the permission mode of the session, which is **not verifiable from the repo**.
- Hooks: `.claude/hooks/secret-scan.mjs` scans edits for secrets; it does not inspect outbound commands.
- No remote `/index.md` or skill fetch from an arbitrary host was found in repo scripts. Skill files are read from disk.

## Cloud routines (claude.ai)

- Routine prompts are repo files under `docs/routines/`, applied to live triggers by hand (`CLAUDE.md`, `docs/scheduled-tasks.md`).
- The environment's network policy is a claude.ai setting. The repo records one measured effect: production hosts are denied (`docs/scheduled-tasks.md`, issue #2920). The full allow-list is **not verifiable from the repo**.
- A routine can reach GitHub through the session proxy; GraphQL is refused and REST is used (`.claude/rules/gotchas.md`, "Claude Code Remote").

## GitHub Actions

- `.github/workflows/claude.yml` runs `anthropics/claude-code-action` pinned by commit SHA. It runs only when an `OWNER`, `MEMBER` or `COLLABORATOR` comments `@claude`, with `contents: write`, `pull-requests: write`, `issues: write` and `actions: write`.
- `.github/workflows/scheduled-issue-completion.yml` runs `git clone --depth 1 https://github.com/mattbutlerengineering/skills.git` and has the agent follow the skill at that path. The source is an Owner-controlled repo, but the clone is unpinned (it takes the default branch head).
- No step in `.github/workflows` configures an egress filter (no `harden-runner` or `egress-policy` match). Runners therefore have open outbound access.
- The agent step receives the repository checkout and the secrets passed to it in `claude.yml` (`ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`, `github.token`).

## Agent service (`services/agent`)

- GitHub webhooks route: fixed base `https://api.github.com` (`services/agent/src/routes/webhooks.ts`).
- Floor plan vision: Anthropic only, on the configured model (`services/agent/src/routes/floor-plan-vision-client.ts`).
- Chat tracing: spans go to Langfuse when `LANGFUSE_PUBLIC_KEY` is set, or to `OTEL_EXPORTER_OTLP_ENDPOINT` when set; prompt and response text is stripped before the OTLP path (`services/agent/src/routes/gen-telemetry.ts`).
- The service does not read repository contents; it handles venue data. Whether the host platform restricts egress is **not verifiable from the repo**.

## Gaps and recommended controls

1. **Actions runners have no egress filter.** A malicious skill or fetched page could post checkout contents anywhere. Recommend an egress allow-list step on agent-running workflows (GitHub, Anthropic, package registries).
2. **The skills repo is cloned unpinned in `scheduled-issue-completion.yml`.** Recommend pinning to a reviewed commit SHA, as other actions already are.
3. **No guard test or hook flags remote skill content.** Recommend a check that skill sources resolve only to the allow-listed repo; this is the existing #11602 item and the test in #11674.
4. **Local and cloud network policy is invisible to the repo.** Recommend the Owner record the intended allow-list in `docs/` so it can be reviewed, without values that are secrets.
5. **Outbound commands are not scanned.** `secret-scan.mjs` covers edits only. Recommend extending a pre-Bash hook to flag `curl`/`wget` to non-allow-listed hosts.

Nothing exploitable was found while writing this. No secrets or tokens appear in this document.
