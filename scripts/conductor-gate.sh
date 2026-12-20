#!/usr/bin/env bash
# The idea-to-prod Conductor's gate (.github/factory.json conductor.gate_command).
# It has to be one command, with no shell operators, because it is also the
# headless Worker's only Bash permission. So it installs dependencies itself:
# a fresh Conductor worktree has no node_modules or built workspace dist/.
# Not --frozen-lockfile when dependencies changed: a Worker that updates a dep
# needs the gate to refresh the lockfile, while CI still installs frozen.
set -euo pipefail
if [[ ! -d node_modules ]]; then
  pnpm bootstrap:worktree
else
  pnpm install --prefer-offline
fi
pnpm exec turbo run lint typecheck test --affected --filter='!@mbe/scripts' --concurrency=2 --output-logs=errors-only
