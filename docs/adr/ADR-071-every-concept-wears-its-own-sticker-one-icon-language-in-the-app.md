---
id: ADR-071
title: Every Concept Wears Its Own Sticker, One Icon Language in the App
status: active
provisional: true
date: 2026-12-15
---

# ADR-071: Every Concept Wears Its Own Sticker, One Icon Language in the App

> **Status: provisional** (`status: active` with `provisional: true`, because the ADR structural check accepts only `active`, `superseded` and `deprecated`). One question is still open and awaits the Owner: which items are controls rather than concepts (see [Open decision](#open-decision-awaiting-the-owner)). Rules 1 to 4, 6 and 7 stand now. Drop `provisional` when the Owner answers and this ADR records the decision.

Amends [ADR-045](ADR-045-resource-icons-are-hand-drawn-stickers-painted-from-tokens.md) in scope only: stickers are no longer for resources alone but for every term or concept the app names (#12472). ADR-045's drawing, meaning and process rules stay in force as written.

## Context

The hospitality sidebar shows two icon styles side by side (Owner screenshot, 2026-12-15). Reservations, Waitlist, Guests and Availability wear ADR-045 stickers. Dashboard, Tonight's Service, Timeline, Host stand and The night in numbers wear plain one-colour line icons. The footer language switcher is a coloured globe, a third look. The nav reads as two products.

The cause is a scope line. ADR-045 governs "resources", so `NavMark` in `DashboardSidebar.tsx` gives a nav item with `item.resource` a `ResourceChip` and gives every other item `UtilityIcon`. `CONCEPT_BY_NAV_ID` in `apps/hospitality/src/resource-identity/UtilityIcon.tsx` maps nav ids to lucide glyphs, with one colour and no identity slot. The same term can therefore wear a sticker in one place and a line icon in another.

The Owner's words settle the direction:

1. "Use the same type of icons everywhere." The mix of sticker and line icons among sibling items is wrong.
2. "Remember that we are attributing custom icons to each term or concept in our app." Each term or concept has its own custom icon, and that icon is the one shown wherever the term appears.

## Decision

**Every term or concept the app names has one hand-drawn sticker. It is defined in one place and shown wherever that term appears. Sibling items never mix sticker and line icons.**

1. **Concepts, not only resources, get stickers.** ADR-045 rule 1 ("one per resource") widens to "one per concept". A concept is a term the app names for a thing a venue would point at: Dashboard, Tonight's Service, Timeline, Host stand, The night in numbers, Menus, Chat, Settings, Profile and the like, as well as the 21 resources. The drawing, grid, line, shadow, token and meaning rules (ADR-045 rules 2 to 11) apply to them unchanged.
2. **One source of truth per concept.** A concept's sticker is keyed by the concept, in one registry that is exhaustive over a concept id type, so a missing sticker fails `tsc` (the shape `STICKERS: Record<ResourceId, …>` already has). No call site picks its own glyph.
3. **The same icon everywhere the term appears.** The sidebar, breadcrumbs, page headers, the command palette, chat chips, Host Stand and dashboard cards all read the concept's sticker from that registry. A term never wears a sticker in one place and a line icon in another.
4. **No mixing among siblings.** Items in one list, group or bar wear one icon language. A concept item that falls back to `UtilityIcon` is a defect.
5. **`UtilityIcon` is not the icon of a concept.** `UtilityIcon` and `CONCEPT_BY_NAV_ID` may no longer serve a concept nav item. They shrink to control glyphs only (see Open decision). Entries for concepts move to stickers.
6. **Decorative beside a label.** As in ADR-045 rule 7, a concept sticker is `aria-hidden` and stands beside the term's name. It never replaces the label.
7. **New sticker sets use ADR-045's process.** Before a set of concept stickers is drawn, mock at least three directions for four concepts on `/dev/identity-sheet`, light and dark, at 32px and 20px, and the Owner picks from the sheet (ADR-045 rule 12). The full set is not drawn before that pick. The set is reviewed at chip sizes 32, 24 and 20 in both themes and shown to the Owner before the first push (rule 14).

## Open decision (awaiting the Owner)

**Which items are controls rather than concepts?** Candidates: sign out, the theme toggle, collapse chevrons, the footer language switcher and "Send feedback".

**Recommended answer, not yet decided:** concepts get stickers, and controls keep quiet UI glyphs in ONE consistent line style (one stroke weight, one set, one colour), so no control looks like a half-drawn sticker and no sticker looks like a control.

Until the Owner answers, rule 5's word "controls" is **provisional**. Rules 1 to 4, 6 and 7 do not depend on the answer and stand. The first implementation PR may start with the clear concepts and must not move any of the five candidates to stickers, or fix their line style, before the Owner answers. When the Owner answers, this ADR is edited in place to record the decision and this section is replaced by a rule.

## Consequences

- A new concept costs one hand-drawn sticker and one registry entry. Nothing falls back to a library glyph.
- The sidebar, the page headers and the rest of the app read as one product. The cost is a set of new drawings (about nine for the sidebar alone) and an Owner pick before they are drawn.
- Resource and concept stickers share one palette and one chip. A change to `--rialto-neon-*` repaints both, as ADR-045 already records.
- The registry type widens from `ResourceId` to a concept id. Call sites that read an icon by nav id move to read it by concept.
- Learned recall of the stickers without labels is still unmeasured (#10697).

## The checks

None of these exist yet for concepts. The implementation of #12472 adds them in the same PR as the drawings:

- A sticker index test: every concept id has a drawing, all differ, and none carries a literal colour (extends `stickers/index.test.tsx`).
- A sidebar test that fails when a concept nav item renders `UtilityIcon`.
- The registry's exhaustive record type, checked by `tsc`.

Rules 3, 4, 6 and 7 have no automated check beyond these. A reviewer applies them from the identity sheet. A `prohibited_patterns` entry was considered and not added: `check-adr` scans all `.ts` and `.tsx` files, and `UtilityIcon` is legitimately used for control glyphs (and defined and tested) in the same tree, so a pattern for `UtilityIcon` would flag legal uses, and a pattern that ignored them would be a flaky regex. A concept-aware check (a test over the sidebar nav items) is the follow-up, tracked in #12474.

## Alternatives Considered

- **Keep stickers for resources only, restyle the utility glyphs to look close.** Rejected by the Owner: "use the same type of icons everywhere". Similar is not the same.
- **Make every sidebar item a sticker, controls included.** Not chosen as the recommendation: a chevron or a sign-out door drawn as a sticker competes with the concepts. Left to the Owner under Open decision.
- **Supersede ADR-045.** Rejected. Its drawing, meaning and process rules are right and unchanged; only the scope grows. An amendment keeps both visible, as ADR-070 did for ADR-058.
- **Draw the whole set now.** Rejected. ADR-045 rule 12 requires a three-direction sheet and the Owner's pick first.

## See Also

- #12472 (the implementation), #12474 (the sidebar check), #10729 (the sticker set), #10697 (recall pass)
- [ADR-045](ADR-045-resource-icons-are-hand-drawn-stickers-painted-from-tokens.md) (amended in scope by this ADR), [ADR-048](ADR-048-breadcrumb-labels-match-sidebar-and-page-titles.md) (labels match across sidebar, breadcrumbs and titles; icons now do too), [ADR-070](ADR-070-the-landing-hero-may-play-its-own-night-with-safeguards.md) (how an amendment is recorded)
- `apps/hospitality/src/resource-identity/` (`stickers/`, `ResourceChip.tsx`, `UtilityIcon.tsx`) and `apps/hospitality/src/components/DashboardSidebar.tsx`
