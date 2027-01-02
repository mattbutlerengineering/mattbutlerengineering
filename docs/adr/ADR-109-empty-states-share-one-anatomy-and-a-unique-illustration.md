---
id: ADR-109
title: Empty States Share One Anatomy and a Unique Illustration
status: active
date: 2027-01-02
---

# ADR-109: Empty States Share One Anatomy and a Unique Illustration

Decides #15753. Builds on [ADR-049](ADR-049-hospitality-pages-share-one-body-state-and-overlay-pattern.md) (empty is rialto `EmptyState`), [ADR-057](ADR-057-loading-success-and-failure-have-one-pattern-each.md) (empty is not an error), [ADR-058](ADR-058-illustrated-scenes-are-paper-dioramas-cut-from-tokens.md) (token-painted illustration), [ADR-086](ADR-086-dashboard-pages-share-one-rhythm-and-three-widths.md) (page widths) and [ADR-107](ADR-107-list-pages-create-entries-in-a-header-triggered-dialog.md) (header-triggered create dialog).

## Context

Empty lists across Hospitality, the Rialto demos and Gen were a line of text, a generic open box, or a hand-built paragraph. A manager opening Reservations, Waitlist or Guests could not tell what the page was for or what to do next. Illustrations, when present, were a shared line icon. Copy and actions differed from page to page.

`main` now includes ADR-107 from merged PR #15740. Open PR #15746 adds ADR-108, so this record is ADR-109. `check-adr` requires a gap-free sequence. This branch carries the ADR-108 file from #15746 only so the sequence stays gap-free until that PR lands; merge #15746 first.

## Decision

**Every empty-capable list, table or page region uses rialto `EmptyState` with a unique illustration, a title, one sentence of reason, and a next step when one exists.**

### Anatomy

1. **Illustration.** A registered `illustration` id from `EMPTY_ILLUSTRATION_IDS`. One drawing per page or feature. Decorative: `aria-hidden`, no text in the SVG. The heading and description carry the meaning.
2. **Title.** `heading` names what is empty (`No reservations yet`).
3. **Reason.** `description` is one sentence: why the region is empty, or what belongs here.
4. **Primary action.** The same job as the page's create control, when the page has one. On an empty list the body is what the operator reads, so the empty state may repeat the header create action as a secondary Button (this amends [ADR-089](ADR-089-each-figure-and-action-has-one-home.md) rule 4 for an empty body only, and follows [ADR-107](ADR-107-list-pages-create-entries-in-a-header-triggered-dialog.md)). A page that already chose a single header button (Menus, #15349) keeps one button. When a create form is already visible in the body, the empty state does not repeat it.
5. **Secondary link.** Optional `secondaryAction` to a help or guide page. The link text names the destination.

`heading` and `illustration` are required for a complete empty state. Either `action` or `description` must be present.

### Variants

| `kind`          | When                                   | Action                                      |
| --------------- | -------------------------------------- | ------------------------------------------- |
| `first-use`     | The venue or person has never had data | Create, or the page's first-step action     |
| `no-results`    | Search or filters hid every row        | Clear filters                               |
| `cleared`       | The work is done (`All caught up`)     | None, unless a related page is the next job |
| `error`         | The record or route cannot be shown    | Retry, or a path back                       |
| `no-permission` | The person may not see this region     | Who can grant access, as the reason         |

A load failure that still has content stays `ErrorRetryBanner` (ADR-049). Timeline's first-load failure remains the headed `EmptyState` with Retry.

### Rules

6. **Artwork is original SVG**, drawn in the Rialto paper-and-token style. No licensed or third-party asset. Colours are `var(--rialto-*)` only.
7. **Light and dark.** The page theme paints the drawing. A drawing never sets `data-theme`.
8. **Motion.** A subtle bob or sway uses `--rialto-duration-scene` and ends within 5 seconds. Reduced motion zeroes the duration tokens; the stylesheet has no hand-built `prefers-reduced-motion` block.
9. **Budget.** Each illustration stays under 8 kB of source. The set ships with `EmptyState`, which consuming apps already load only on routes that use it.
10. **Layout.** The empty state sits in the content area that would hold the items. The illustration slot has a reserved height so the heading does not jump. Page width stays the ADR-086 width of that page.
11. **Mobile.** The stack works at 375px and 320px: illustration, title, reason, actions wrap, no horizontal scroll.
12. **Copy** follows the [content checklist](../../packages/rialto/docs/content/index.md#content-checklist-also-in-the-pr-template) and the empty-state row of [message templates](../../packages/rialto/docs/content/message-templates.md).
13. **Compact controls** (Autocomplete, Combobox, Listbox option lists) keep their own empty row. Page and list emptiness uses `EmptyState`.

### Enforcement

- `packages/rialto/src/components/EmptyState/empty-state-inventory.test.ts` maps every empty-capable route to an illustration, and fails when a registered illustration is unused.
- `packages/config/eslint/local-rules.js` rule `require-empty-state-anatomy` fails `EmptyState` without `illustration` and `heading`, or without `action` or `description`.
- Hospitality, Gen and rialto-web tests fail ad hoc empty markup on list and table surfaces.
- Visual tests capture each `kind` in light, dark and 375px.

## Consequences

- A new page copies one empty pattern. Skipping it fails CI.
- Existing EmptyState call sites gain an `illustration` id. Tests that mocked EmptyState keep working if they still render the heading.
- ADR-089 rule 4 no longer blocks the empty-state create action when the list body is empty.
- This ADR is numbered 109 because ADR-107 is on `main` and ADR-108 is claimed on open PR #15746. Merge #15746 first. This branch includes the ADR-108 file so `check-adr` stays gap-free until then.

## Alternatives Considered

- **Keep the shared open-box icon.** It does not tell Reservations from Waitlist.
- **Raster or Lottie.** They need a dark copy, weigh more, and cannot take tokens (ADR-058).
- **One illustration for every empty state.** Faster to ship, and the issue asks for a unique piece per page or feature.
- **Leave ad hoc empty paragraphs on dashboard widgets.** Those widgets are lists a manager reads every service.

## See Also

- `packages/rialto/src/components/EmptyState/`, `packages/rialto/docs/components/EmptyState.md`
- [ADR-025](ADR-025-motion-presets-through-context.md), [ADR-033](ADR-033-expressive-motion-and-atmosphere-repo-wide.md), [ADR-076](ADR-076-visual-regression-tests-follow-deterministic-best-practices.md)
