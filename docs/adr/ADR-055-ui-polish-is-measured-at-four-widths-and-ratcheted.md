---
id: ADR-055
title: UI Polish Is Measured at Four Widths and Ratcheted
status: active
date: 2026-12-12
---

# ADR-055: UI Polish Is Measured at Four Widths and Ratcheted

Part of the 2026-12-12 hospitality polish pass (#11923). Companion to [ADR-054](ADR-054-controls-in-a-row-share-a-height-from-the-size-tokens.md).

## Context

The existing gates miss responsive polish. `visual.spec.ts` baselines 1280 and 375 only, needs Auth0 credentials, and compares pixels, so it cannot say a row is uneven. The daily `mbe-ui-quality` routine judges screenshots by taste. `style-scales.test.ts` reads CSS declarations, not rendered layout. Nothing measured tablet widths, control heights or tap targets on the page.

Research on popular design skills (Impeccable, Anthropic `frontend-design`, Vercel Web Interface Guidelines, UI/UX Pro Max, Taste Skill) shows the same split: a critique pass that names concrete defects, plus project context that defines what "good" means here. This repo already has the context (rialto tokens, `docs/ui-quality/rubric.md`) and the `polish` skill in the skills repo. What it lacked was a measured layout check.

## Decision

1. **A responsive audit measures rendered layout.** `apps/hospitality/e2e/responsive-audit.spec.ts` visits every ledger route at 375, 768, 1024 and 1440 and runs `responsive-probe.ts` in the page. The probe reports page overflow, off-screen elements, clipped text, controls under 44px at 1024 and below, controls on one row with heights 4px or more apart, and text under 12px. It signs in with a fake OIDC session and mocked API, so it needs no credentials.
2. **A budget ratchets it.** `apps/hospitality/e2e/responsive-budget.json` holds the allowed count per finding type. `pnpm --dir apps/hospitality responsive:check` fails when a count rises and tells you to lower the budget when one falls. Budgets only shrink.
3. **The rules are written where agents read them.** `.claude/rules/ui-quality.md` points at `docs/ui-quality/responsive.md`, the Layout and responsive checklist that cites ADR-054 and the audit. The `polish` skill is the critique pass for a screen; run it against screenshots from the audit.
4. **Run it before UI PRs.** The audit runs locally (about 5 minutes). It is not a CI job: Actions are paid, and the budget plus the rialto unit test catch the regressions that matter. Revisit if the budget drifts.

## Consequences

- A PR that makes rows less even or adds small tap targets fails `responsive:check` locally, with the route, width and element named.
- The probe uses heuristics. A flagged row can be intentional (a hero button beside a chip); the budget absorbs those, and a probe change that hides real defects needs a reviewer.
- 161 captures at about 2s each is slow, so the check is a pre-PR step, not a pre-commit hook.

## Alternatives Considered

- **Add 768 and 1024 to `visual.spec.ts`.** Doubles baseline storage and CI cost and still cannot see uneven rows.
- **Stylelint.** Cannot read rendered heights.
- **A CI job on every PR.** Paid minutes for a signal the local run gives.

## See Also

- [ADR-050](ADR-050-hospitality-styles-use-tokens-for-every-scale.md), [ADR-054](ADR-054-controls-in-a-row-share-a-height-from-the-size-tokens.md), `docs/ui-quality/rubric.md`, `.claude/rules/ui-quality.md`.
