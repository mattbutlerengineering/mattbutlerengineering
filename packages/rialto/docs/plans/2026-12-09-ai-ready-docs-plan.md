# Plan: AI-ready Rialto docs

Issue: #11581. Plan only; no implementation. Source article: "How To Make Design System Documentation AI-Ready" (Murphy, zeroheight, 2026-12-08; partly sponsored).

Goal: an agent building venue- or guest-facing UI picks the right Rialto component and uses it correctly the first time, so there is less rework.

## Measured facts (2026-12-09, on `main` at a581846ca)

Counted with a scratch script over `registry.json`, `specs/`, `src/components/` and `docs/ai-usage.md`.

| Fact                                                              | Value                                                                                                                                                |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Registry entries (components and sub-components)                  | 207                                                                                                                                                  |
| Component directories in `src/components/`                        | 112                                                                                                                                                  |
| Registry props                                                    | 721                                                                                                                                                  |
| Props with a description                                          | 478 (66%)                                                                                                                                            |
| Props typed as an inline string-literal union                     | 73 (10%)                                                                                                                                             |
| Registry fields per entry                                         | `name`, `description`, `importPath`, `props`, `slots`, `characterLimits`. No defaults, no keyboard, no rules.                                        |
| Registry entries with a description under 40 characters (or none) | 45                                                                                                                                                   |
| Spec files (`specs/*.spec.md`)                                    | 20 of 112 directories (18%)                                                                                                                          |
| Specs with a Keyboard line                                        | 20 of 20                                                                                                                                             |
| Specs using must/never/always wording                             | 2 of 20                                                                                                                                              |
| `docs/ai-usage.md` components listed                              | 51, all in the registry except `Toast` (registry has `ToastProvider`-style names). Text says "~50 components" while the library has 112 directories. |
| Decision guides                                                   | `docs/quick-reference/` has 6 files, including `master-decision-tree.md`                                                                             |
| llms.txt                                                          | The llms regen tooling was removed in #9057 (see `docs/backlog.md`); #8881 is about the other workspace packages. Rialto has no `llms.txt`.          |

## Baseline against the article's 8 jobs

This is a static proxy: for each job, does a text source answer it without reading component source? A real agent trial is the first follow-up (below), because the issue asks how an agent scores, and a doc scan cannot show that.

| #   | Job                        | Today                                                                                                                       | Verdict                                                            |
| --- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| 1   | Choose a component         | `ai-usage.md` category table; `master-decision-tree.md`                                                                     | Pass for the ~50 listed; the other ~60 directories have no pointer |
| 2   | Choose between two         | Decision trees and 5 quick-reference guides (feedback routing, selection, navigation, form validation)                      | Partial: covers common pairs, no coverage check                    |
| 3   | Tell look-alikes apart     | Same guides; registry descriptions mostly say what, not "not this, use X"                                                   | Partial                                                            |
| 4   | List props                 | `registry.json`, generated from code                                                                                        | Pass; 34% of props lack a description                              |
| 5   | List allowed values        | Only the 10% of props whose type is an inline union show values; the registry has no `default`                              | Partial                                                            |
| 6   | Find a token               | `ai-usage.md` lists about 8 colour tokens; full inventory in `docs/reference.md`; per-component tokens only in the 20 specs | Partial                                                            |
| 7   | Name keyboard interactions | Specs for 20 components; nothing for the other 92                                                                           | Fail for most components                                           |
| 8   | Handle a missing component | No guidance: nothing says to compose from primitives, stop, or file an issue                                                | Fail                                                               |

Not measured: invalid prop combinations (no source lists them; a grep for "cannot be combined" style text is the first thing the trial should try) and rule strength (2 of 20 specs use must/never wording).

## Gaps to fix (only these)

1. Keyboard behaviour for 92 components (job 7).
2. No missing-component rule (job 8).
3. Look-alike guidance exists for a few families but is not tied to the registry (jobs 2, 3).
4. Props lack defaults and, in 34% of cases, descriptions; allowed values are hidden behind type aliases (jobs 4, 5).
5. Rule strength and invalid combinations are not written anywhere (article items 2 and 3).
6. `ai-usage.md` count and `Toast` entry are stale, and nothing checks them.

Not gaps: finding components in the 51 listed ones, and prop lists. Do not restructure these.

## Decisions

**Where each kind of fact lives** (article: code generates, humans write when/why/what-not).

| Fact                                               | Home                                                                                                                                        | Why                                                                                                              |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Prop types, allowed values, defaults               | Registry, generated from the TypeScript types and JSDoc `@default`                                                                          | The registry generator (`scripts/generate-registry.ts`) already reads JSDoc. Code stays the source, so no drift. |
| Prop descriptions                                  | JSDoc on the prop                                                                                                                           | Already the source for 66%.                                                                                      |
| Invalid combinations                               | JSDoc `@invalid` tag on the component or prop, emitted into the registry as `invalidCombinations: string[]`                                 | Sits next to the code that enforces it; a developer changing the prop sees it.                                   |
| Keyboard keys and focus target                     | Registry field `keyboard: [{ key, action }]` plus `focus`, authored as a JSDoc `@keyboard` tag; the existing a11y tests are the cross-check | 92 components cannot each get a hand-written spec.                                                               |
| Rule strength (must, must-not, should, should-not) | Spec files, prefixed on each guideline, plus a short rules block in `ai-usage.md`                                                           | Guidelines are human judgement about when and why, which the registry cannot generate.                           |
| When to use, what not to do, look-alikes           | Spec files for the 20 that have them; quick-reference guides for families. A new `Not for` line per component, with the alternative named   | Human-written by definition.                                                                                     |
| Missing-component rule                             | One section in `ai-usage.md`                                                                                                                | Single place, applies to all.                                                                                    |

Specs will not be written for all 112 components. Add a spec only where the trial shows an agent chose wrongly; otherwise the registry covers it.

**DSDS (designsystemdocspec.org): do not adopt now.** It is a community draft; the article says to fill missing answers before restructuring or adopting a schema. Revisit when the registry fields above exist, as an export format rather than a rewrite.
**zeroheight DS ARC: not usable as-is.** Rialto's docs are markdown and a generated registry in the repo, not a zeroheight site; the tool is made by the article's vendor and the article is partly sponsored. Write our own check (next section). Confirm by reading the tool's input requirements when the trial runs; do not block on it.

**llms.txt / MCP:** out of scope. The article gives no recipe, and the repo removed llms tooling in #9057. The registry is already machine-readable.

## Drift checks

Add to the existing generated-artifact and vitest suites in `packages/rialto/scripts/` (next to `generate-registry.test.ts`), so they run in `pnpm test`:

1. Every name in the `ai-usage.md` category table exists in the registry (catches the `Toast` mismatch). Also replace "~50 components" with a count the test derives.
2. Every `specs/*.spec.md` maps to a registry entry, and its Props table matches the registry prop names.
3. Every component directory has a registry entry with a non-empty description (45 short ones to fix first), and a `keyboard` field if the component is interactive.
4. Ratchet, not wall: a checked-in count of components with a `keyboard` field and of props with a description may only go up.

Design-to-code drift (the article's "flag drift for review") needs Figma tokens compared with CSS; `figma-tokens.json` is already generated and covered by `all-artifacts.drift.test.ts`, so no new work.

## Follow-up issues to file (not filed by this PR)

Priority is low (`priority:low`, `area:rialto`); order is by how much agent rework each saves.

1. **Run the baseline trial.** Give an agent 8 to 10 real developer tasks (a booking form, a confirm-delete, a table with filters) against the docs only. Ask each question 5 times and record disagreements. Output: scored table, and the list of components where it chose wrongly. Done when the table is committed under `docs/audits/`.
2. **Add `default`, allowed values and `keyboard` to the registry generator.** Parse JSDoc `@default` and `@keyboard`, expand type aliases to literal unions, emit both. Tests first in `generate-registry.test.ts`.
3. **Document keyboard and focus for the interactive components** (overlays, menus, tabs, comboboxes, calendars first), using the new tag.
4. **Add the missing-component rule and fix `ai-usage.md`** (count, `Toast`, rule-strength block).
5. **Add the four drift checks above.**
6. **Backfill short registry descriptions** (45) and add a `Not for` line plus invalid combinations to the look-alike families (dialogs, popovers and tooltips, alerts and toasts, selects).

Order: 1 first; 4 can go in parallel since it needs no trial. 2 before 3 and 5.

## Done-when mapping

- Baseline results: the static table above. The agent trial is follow-up 1; this is stated, not hidden.
- Chosen changes: "Decisions" and "Gaps".
- Follow-up issues: listed above, to be filed from this plan.
