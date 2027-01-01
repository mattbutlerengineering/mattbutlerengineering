---
"@mbe/agent-core": patch
---

Let a root eval session run `pnpm install`, so a dep-bump task can regenerate the lockfile
instead of hand-editing it, and pin every eval task's declared commands to the allowlist.
