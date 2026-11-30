# Autorun brief: resource-identity

run: feature:resource-identity
date: 2026-11-29

## What and why

Give every resource a fixed icon and a unique color, and show them wherever a resource appears in the hospitality app, so a user can tell at a glance which resource a screen is about. Icon and color reinforce text and never replace it. Source of the problem, who, why now, evidence, rung, demo, spike, success and unknowns: `idea.md` in this directory. It is the brief's answer to every Idea-stage input.

## Scale

feature, slug `resource-identity`.

## Scope

In:
- One registry mapping each resource to an icon and a color token.
- Surfaces in the hospitality app: Terminology page, sidebar, page headers, tables, cards, command palette.
- Light and dark themes.

Out:
- Guest-facing booking widget, marketing site, emails.
- Per-venue customization (backlog seed already filed).
- Non-resource terms such as pause, reopen, resume and undo.

## Success criteria

The idea's sentence: "Our application makes it really obvious which resource is being modified and users can quickly learn how everything works and fits together." Checkable form: with text hidden, a person can name the resource from icon and color. All labels stay.

## Constraints

- Color is never the only signal. Icon always pairs with it.
- Colors come from rialto tokens and pass contrast in light and dark themes. Accessibility outranks the brand vibe.
- If colors look too similar, add other visual styling such as shape, pattern or border treatment. This is the Owner's stated fallback.
- Resource count is about 20, above roughly a dozen distinguishable colors. Treat as the main risk.
- A page showing several resources needs a rule for which color tints it. Owner's second biggest concern.
- Labels stay in en-US, es-MX and fr-CA catalogs unchanged.
- Visual baselines regenerate on the Linux runner only. Never commit macOS screenshots.
- Test-first per project rules.

## Tracker

No tracker interaction. No issues seed the run.

## User-facing surface

Yes. PRD sets `ux: required`.

## Release authorization

No. Prepare-and-stop: Ship writes `release.md` with `outcome: prepared` and the pull request it waits on. No deploy, merge, publish or tag.

## Operate

skip. The only evidence is the Owner's own judgement, so a retro would count zero users. The run stays active until feedback exists.

## Stop after

None.
