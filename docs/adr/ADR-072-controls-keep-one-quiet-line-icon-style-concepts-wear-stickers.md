---
id: ADR-072
title: Controls Keep One Quiet Line-Icon Style; Concepts Wear Stickers
status: active
date: 2026-12-15
---

# ADR-072: Controls Keep One Quiet Line-Icon Style; Concepts Wear Stickers

Resolves the open decision in [ADR-071](ADR-071-every-concept-wears-its-own-sticker-one-icon-language-in-the-app.md): which items are controls rather than concepts (#12472, #12474). ADR-071 rules 1 to 4, 6 and 7 are unchanged; this ADR makes rule 5's word "controls" final.

## Context

ADR-071 gave every term or concept its own sticker and left one question for the Owner: are sign out, the theme toggle, collapse chevrons, the footer language switcher and "Send feedback" concepts (sticker) or controls (not)? It recommended that controls keep quiet UI glyphs in one consistent line style. The Owner has told the team three times to create ADRs as needed and not to wait, so the recommended answer is taken as decided.

Without a rule, the answer can drift two ways. A control drawn as a sticker (a door for sign out, a chevron as a paper cut-out) competes with the concepts it sits beside. A control left as a loose mix of line glyphs (one stroke width here, a coloured globe there) reads as a half-drawn sticker. Both break ADR-071's "one icon language".

## Decision

**A concept wears a sticker. A control wears a quiet line glyph, and every control uses the same line style. When in doubt, it is a concept.**

1. **What is a control.** A control is an item that does something. It does not name a thing in the venue's world. Sidebar links navigate, so a link to a page is a concept; "does something" means an action on the app or the session (sign out, switch theme, collapse), not a place or a term. When an item could be read either way, the tiebreaker is rule 4: it is a concept. Sign out, the theme toggle, collapse and expand chevrons, back, close, the language switcher, "Send feedback" and the command-palette trigger are controls.
2. **What is a concept.** A concept names a term the app attributes to a resource or an idea: Dashboard, Tonight's Service, Timeline, Host stand, The night in numbers, Menus, Chat, Profile, Settings, Guests, Reservations, Waitlist, Availability and the like. A concept gets a sticker under ADR-071.
3. **One line style for controls.** All controls share one stroke width, one colour (the label's, via `currentColor`), one size per context (for example one size in the sidebar, one in a toolbar), and one source: the rialto icon set through `getIcon`, or a single wrapper over it. No control carries a coloured glyph, a coloured globe or an emoji-like symbol.
4. **When in doubt, it is a concept.** An item that is hard to place is treated as a concept and gets a sticker. This keeps the line style small and keeps the sticker the default for anything the venue could name.
5. **A control can become a concept.** A control that gains its own page or term, (for example "Send feedback" growing into a feedback page with its own term), becomes a concept and gets a sticker. Its old line glyph is removed, not kept beside it.
6. **This ADR does not design any sticker.** The look of every new concept sticker is still decided by ADR-045 rule 12: a three-direction mock sheet on `/dev/identity-sheet`, and the Owner's pick before the set is drawn.
7. **`UtilityIcon` shrinks to controls.** ADR-071 rule 5 stands as final: `UtilityIcon` and `CONCEPT_BY_NAV_ID` serve controls only, in the one line style of rule 3. A concept that still reads from either is a defect.

## Consequences

- The sidebar and footer have a clear split. The nav concepts are stickers. The footer and chrome controls are quiet line glyphs in one style. The coloured globe on the language switcher becomes a line glyph.
- The implementation of #12472 may now move the clear concepts to stickers and restyle the five former candidates as controls in one pass. It no longer has to hold them back.
- The control line style needs one concrete pick (stroke width, sizes). That pick is an implementation detail recorded in the code and its test, not a design question for the Owner, because it is deliberately the quiet default.
- Rule 4 is a judgment call. A reviewer applies it; no tool can decide whether an item "does something" or "names a thing".

## Done means verified

What a check can enforce, and what it cannot:

- **Can enforce (#12474, not yet written):** a test over the sidebar and footer items that classifies each by an explicit `kind: "concept" | "control"` field, then asserts concepts render a sticker and never `UtilityIcon`, and that every control renders from the one source with the one stroke width and `currentColor`. A control with a literal colour fails. A missing `kind` fails `tsc`.
- **Cannot enforce:** that an item is tagged correctly. A concept tagged `control` to dodge a sticker passes every check. Rules 1, 2 and 4 stay a reviewer's call, applied from the sidebar and the identity sheet.
- **Not enforced by `check-adr`:** a `prohibited_patterns` entry was considered and not added, for the reason ADR-071 gives (`UtilityIcon` is legitimate for controls in the same tree, so any pattern would flag legal uses or be a flaky regex).
- Until #12474 lands, this ADR has no automated check. Nothing here claims otherwise.

## Alternatives Considered

- **Make every item a sticker, controls included.** Rejected: a chevron or a sign-out door drawn as a sticker competes with the concepts, and every control would need a three-direction sheet and an Owner pick.
- **Leave controls unstyled, one glyph each as needed.** Rejected: this is how the nav ended up with a line icon, a sticker and a coloured globe side by side.
- **Ask the Owner again.** Rejected: the Owner has said three times to decide ADRs as needed. The decision is recorded here and can be amended by a later ADR if the Owner disagrees.
- **A third "badge" tier between sticker and line glyph.** Rejected: more languages is the opposite of ADR-071.

## See Also

- #12472 (the implementation), #12474 (the sidebar check)
- [ADR-071](ADR-071-every-concept-wears-its-own-sticker-one-icon-language-in-the-app.md) (resolved by this ADR), [ADR-045](ADR-045-resource-icons-are-hand-drawn-stickers-painted-from-tokens.md) (sticker drawing and process rules), [ADR-054](ADR-054-controls-in-a-row-share-a-height-from-the-size-tokens.md) (controls in a row share a height)
- `apps/hospitality/src/resource-identity/UtilityIcon.tsx` and `apps/hospitality/src/components/DashboardSidebar.tsx`
