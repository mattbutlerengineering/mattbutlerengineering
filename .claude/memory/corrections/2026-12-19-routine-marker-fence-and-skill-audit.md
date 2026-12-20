---
date: 2026-12-19
session: skills-workflow-audit
trigger: Seven active docs/routines/mbe-*.md files placed the `<!-- mbe-automation -->` instruction outside their fenced ` ```text ` live prompt block while automation-marker-coverage.test.mjs passed by scanning the whole file; additionally, an undocumented untracked `neon` skill broke table drift and violated skill-source checks.
correction: Tighten `scripts/__tests__/automation-marker-coverage.test.mjs` to assert the marker inside the `## Prompt` fenced `text` block, move the marker inside the fence for all 7 active routines, remove `.claude/skills/neon/`, and harden side-effecting skills with `disable-model-invocation: true`.
root_cause: "The coverage test checked `read(file).includes(AUTOMATION_MARKER)` across the whole markdown document, so prose footers outside the live prompt block satisfied CI while cloud triggers never saw the rule. Separately, a third-party skill (`neon`) was installed locally without passing the AI Tooling Adoption Gate or `docs/claude-reference.md` table registration."
prevention: "Tests guarding prompt contracts in `docs/routines/*.md` must parse only the fenced `## Prompt` block (the text actually executed by cloud triggers and `scripts/routines/run.mjs`), never surrounding documentation prose. Side-effecting repo skills must carry `disable-model-invocation: true`."
feeds_back_into: scripts/__tests__/automation-marker-coverage.test.mjs, docs/routines/, .claude/skills/
---

## Summary

A documentation-only footer outside a routine's fenced prompt block looks covered to a naive substring test, yet cloud routines never receive it. Parsing only the fenced `## Prompt` block in `automation-marker-coverage.test.mjs` closes the gap permanently across all active `mbe-*` routines.
