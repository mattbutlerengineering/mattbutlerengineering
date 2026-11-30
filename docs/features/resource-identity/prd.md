---
stage: prd
run: feature:resource-identity
date: 2026-11-29
ux: required
assumptions:
  - "Actors are not named in the brief; taken from idea.md: signed-in venue staff (first-time and occasional users weighted most) and the Owner as product owner of the palette."
  - "Working resource set = the 20 non-action nodes of the Terminology diagram (TERM_POSITIONS minus pause). Availability, Booking and Calendar are glossary terms that sit outside that diagram; they are left out of the baseline and raised under Open questions (no skill default exists, so not guessed)."
  - "Nav items with no matching resource (Profile, Settings, Terminology, Users, Dashboard, Menus) get a plain utility icon and no resource color, per the idea's solution hunch."
  - "Owner decision 2026-11-29: the hide-the-text test measures learned recall, not cold recognition. The Owner's own cold attempt on the spike sheet could not identify the chips, which exposed that no abstract glyph set passes a cold test for terms like Booking rules. Cold results are informational only."
  - "Success is checked with the hide-the-text test named in the brief; the number of testers and the pass bar are left open, not invented."
  - "Delegated by the Owner (do what you think is best, iterate later): Menus gets a plain utility icon; hide-the-text test uses 5 testers, pass at 4 of 5 correct, pairs confused by 2 or more testers gain extra styling."
---

# PRD: Resource identity (icon and color per resource)

## Problem statement

Pages and resources in the hospitality app look alike, so a person reads labels and headings to learn what a screen is about. First-time and occasional users have no learned habit of where things are and gain the most. Evidence is the Owner's judgement only: no user comment, support question or measurement backs it, and no outside research was run. Icon and color reinforce the text and never replace it.

## Solution

Every resource has one fixed icon and one unique color, drawn from a single source and shown the same way wherever the resource appears in the hospitality app, in light and dark themes. Components that display a resource take on its color. Clicking Floor Plan in the sidebar turns the page header and cards the Floor Plan color and shows its icon, so the person knows where they are before reading. All text labels stay unchanged in en-US, es-MX and fr-CA.

Surfaces in scope: Terminology page, sidebar, page headers, tables, cards, command palette.

Resource set. Of the 31 terms under `terminology.terms`, 20 are resources in the Terminology diagram: Venue group, Venue, Floor Plan, Section, Table, Service, Booking rules, Regular hours, Seasonal hours, Special date, Special hours, Closure, Booking widget, Guest, Reservation, Party size, Deposit, No-show, Walk-in, Waitlist. Six are actions (Close early, Pause, Reopen, Resume, Undo, Check a date) and two are relation labels (Booked by, Applies to); these get no identity. Owner decision 2026-11-29: Availability is a resource, giving 21; Booking (same meaning as Reservation) and Calendar (a view of other resources) get no identity. Twenty-one colors is above the roughly dozen people tell apart at a glance, so where colors look too similar the design adds other styling (shape, pattern, border treatment). Color is never the only signal; the icon always pairs with it.

A page that shows several resources (Availability is the known case) needs one rule for which resource's color tints it; the rule is an open design question.

## Actors

- **Venue staff** — signed-in dashboard users (host, manager). First-time and occasional users benefit most.
- **Owner** — product owner who accepts the palette and the multi-resource rule.

## User stories

1. As venue staff, I want a resource to show the same icon and color everywhere it appears, so that I can recognize it without reading.
2. As a first-time user, I want the page I opened to take on its resource's color and icon, so that I know where I am before reading the heading.
3. As venue staff, I want the sidebar items to show the resource icon and color beside their labels, so that I can find a page by glance.
4. As venue staff, I want the command palette results to carry the resource icon and color, so that I can tell a Floor Plan result from a Section result.
5. As venue staff, I want tables and cards that list a resource to use its color, so that I can tell which resource a row or card is.
6. As venue staff, I want the Terminology page to show each term with its icon and color, so that I can learn the vocabulary and the visual identity together.
7. As venue staff who uses dark theme, I want the colors to stay distinct and readable, so that identity does not depend on the theme.
8. As the Owner, I want a page that shows several resources to follow one stated rule, so that the tint is predictable.

## Success criteria

- [ ] The demo runs as written: click Floor Plan in the sidebar and the header and cards turn its color and show its icon; Services shows a different color and icon. Before, the Floor Plan and Services pages look alike and the user reads the heading to tell them apart.
- [ ] Hide-the-text test (Owner skipped the spike's tester pass 2026-11-29; unproven until run, report NOT RUN) (learned recall, changed 2026-11-29 by the Owner): after two minutes on the labelled chips beside their terms, a person shown a chip with the label hidden can name the resource. A cold attempt with no learning step is recorded for information and never fails the run. Pass bar and sample size are set at UX Design (see Open questions); the idea's kill test applies: if many pairs are confused, color alone cannot carry identity and the design leans on icon shape or other styling.
- [ ] Each resource in the working set has exactly one icon and one color; no two resources share a color token or an icon. A test fails on a duplicate or a missing entry.
- [ ] The Terminology page, sidebar, page headers, tables, cards and command palette read identity from the one source; a test fails if a surface hard-codes a resource color or icon.
- [ ] Every identity color meets the contrast requirement the rialto tokens apply to its use (text and non-text) in light and dark themes; a test or audit proves it.
- [ ] Icon always accompanies color on every surface, and every label stays visible; no resource is identified by color alone.
- [ ] Labels in en-US, es-MX and fr-CA catalogs are unchanged.
- [ ] Sidebar items with no resource show a plain utility icon and no resource color.
- [ ] No identity styling reaches the guest-facing booking widget, marketing site or emails.
- [ ] Visual baselines changed by the work are regenerated on the Linux runner only; no macOS screenshot is committed.
- [ ] Pages that show several resources follow the rule decided at UX Design, and a test or screenshot per such page shows it.

## Out of scope

- Guest-facing booking widget, marketing site, emails.
- Per-venue customization of icon or color (backlog seed already filed).
- Non-resource terms: pause, reopen, resume, undo, and the other action and relation terms.
- Showing how resources relate through color or icon. The success sentence's "how everything fits together" half is served by the existing Terminology diagram; this run does not prove it and the hide-the-text check does not measure it.
- Renaming or rewording any label.

## Open questions

- Resolved 2026-11-29 by the Owner: Availability is a resource (21 total); Booking and Calendar are not. The Owner added: "do what you think is best, we can always iterate as needed."
- Resolved 2026-11-29 by the Owner: a page takes the color of the one resource its sidebar item names. Resources inside the page keep their own icon and color on cards and rows.
- Resolved by delegation (Owner: "do what you think is best, we can always iterate as needed"): Menus gets a plain utility icon and no color, as its sidebar item names no glossary term.
- Resolved by delegation, logged as an assumption: hide-the-text test (learned recall, after a two-minute look at the labelled chips) uses 5 testers and passes when each resource is named correctly by at least 4 of 5; any pair confused by 2 or more testers must gain extra styling (shape, pattern or border). Numbers are a starting point to iterate.
- Palette, icon set and how a tint reaches shared components are design questions — UX Design and Architect.
- Evidence is the Owner's judgement alone; there is no user signal to size success against — Owner (operate is skipped for the same reason).
