---
stage: ux
run: feature:resource-icons
date: 2026-11-29
assumptions:
  - "Unattended run: no interview. The brief, idea.md and prd.md are the only source of answers; the scenario list below was not confirmed with the Owner (taken from the idea's demo, the PRD stories and its open questions)."
  - "The PRD names the demo 'click Floor Plan in the sidebar', but the sidebar has no Floor Plan item; floor plans are a node in the Availability rail, which, since #10677 and #10688 (2026-11-29), opens as a drill-in panel that replaces the main nav while an Availability page is open (a "Main menu" button returns to the full nav). Read 'sidebar item' as 'the deepest active node of the sidebar and its Availability rail'. A rail node that names a resource tints the page; one that names none (Overview, Calendar, History, Explain, guide) inherits the Availability tint."
  - "Resource families (7 families of 3) and their hue anchors are a proposal for the Owner to iterate; the PRD fixes the 21 resources, not their grouping. No skill default exists for grouping, so this is logged, not asserted."
  - "Frame shapes (circle, rounded square, hexagon) carry identity beyond hue; pattern is held in reserve as the escalation when the hide-the-text test finds a confused pair."
  - "Hide-the-text test stimulus: the chip alone (icon, frame, hue), labels hidden, shown with the list of 21 names to pick from, after two minutes on the labelled chips (learned recall, Owner decision 2026-11-29; a cold attempt is informational only); 5 testers, pass at 4 of 5 per resource (PRD), light and dark."
  - "Icon glyphs are chosen at the spike from the rialto icon registry; this doc fixes each resource's metaphor, not a glyph name. No glyph name was verified against the registry."
  - "Tint fallbacks for routes with no nav node (nearest ancestor path; top-level /floor-plans declared as Floor Plan; chat and Menus neutral) and the utility mapping of Briefing, Night, Timeline are mine, not the Owner's; the PRD names only Menus and the six listed items."
---

# UX: Resource identity (icon and color per resource)

## Scenario walkthroughs

### 1. The demo: Floor Plan versus Service

- Actor and goal: a first-time Manager who has not read the headings wants to know which page they are on.
- Steps: open the Availability item in the sidebar; the sidebar drills into the Availability panel (its title carries the Availability chip) and the rail sits in that panel. Choose Floor plan in the rail's "sit" group. The page header shows the Floor Plan chip (icon in its frame) and the title; the header's inline-start edge and the cards below take the Floor Plan hue. Choose a service (for example Dinner) under Regular hours: the header now shows the Service chip and the Service hue.
- Result: completes. Both pages differ in chip shape, icon and hue, and the title and labels stay.

### 2. A page that shows many resources (the Owner's second concern)

- Actor and goal: a Manager on the Availability overview wants the page to say "Availability" while the cards inside still say what each one is.
- Steps: open Availability. Header takes the Availability chip and hue. Cards for Regular hours, Seasonal hours, Special dates, Closures and Booking rules each carry their own chip and hue on the card's top-start corner and edge. Click a card; the page that opens takes that card's resource tint, by scenario 1's rule.
- Result: completes. The rule has one sentence: the page takes the hue of the deepest active sidebar/rail node; everything inside keeps its own.

### 3. Seeing the difference without hue

- Actor and goal: a staff member with red-green color vision deficiency, or on a washed-out screen, tells a Reservation row from a Waitlist row from a Guest row in a table.
- Steps: open a list that mixes resources (Timeline, whose rows show a Reservation, its Guest and a Waitlist entry). Each row's cell for another resource begins with that resource's chip. Reservation is a rounded square, Guest a circle, Waitlist a circle in a different family and hue; the glyphs also differ. In a grayscale view the frame shape and glyph still separate them, and the label is always beside the chip.
- Result: completes, but only because the chip carries shape; hue alone would gap (recorded in Palette strategy).

### 4. Command palette

- Actor and goal: a Host presses the palette shortcut and types "walk" to record a walk-in.
- Steps: the result list shows "Walk-in guest" with the Walk-in chip before the label; "Waitlist" shows the Waitlist chip. Actions that create a resource show that resource's chip (the action itself still gets no identity of its own); Toggle theme and Sign out show a plain utility icon and no hue.
- Result: completes.

### 5. The hide-the-text test

- Actor and goal: the Owner runs the PRD's kill test.
- Steps: open the test sheet (a dev-only route or story that ships to no user, not a Terminology page feature): 21 chips, labels hidden, order shuffled, light then dark. Each of five testers first spends two minutes on the labelled chips (the Terminology page once built, the labelled sheet during the spike), then picks each hidden chip's name from the list of 21. A cold attempt with no learning step is recorded for information and never fails the run. Record picks per chip.
- Result: completes. Pass: at least 4 of 5 name each chip correctly. Any pair confused by 2 or more testers gets the reserve escalation (a fill pattern on one chip of the pair) and the pair is retested.

### 6. A page with no resource

- Actor and goal: a Manager opens Menus, Settings or the Dashboard.
- Steps: the sidebar item shows a plain utility icon with no hue; the page header has no chip and no tint; cards are unchanged.
- Result: completes. Neutral is the signal that this is not a resource.

### 6b. Host, empty venue and routes with no node

- Actor and goal: a Host (the rail hides Regular hours, Seasonal hours and floor plans from a Host), or a Manager at a venue with no floor plans or services yet, still lands on a coherent page.
- Steps: open Availability: Availability chip and tint, rail without the hidden nodes. Open a route that matches no node (`/floor-plans`, `/availability/floor-plans`, `/availability/map`, `explain/walk`, `seasonal/new`, `seasonal/compare`, `/chat`, `/menus/:menuId`): the tint falls back to the nearest ancestor path's node; a top-level `/floor-plans` route is declared as Floor Plan; `/chat` and Menus pages are neutral. Rail record nodes appear once loaded; until then the page tints by its route, not by a missing record.
- Result: completes. The Floor Plan demo needs a Manager with a plan; for a Host the Floor Plan tint is reachable through `/floor-plans`, which is a recorded gap in the rail, not in the tint rule.

### 6c. Dark theme and high contrast

- Actor and goal: staff switch to dark theme, or have `prefers-contrast: more`, and still tell the chips apart.
- Steps: toggle theme (existing control in the palette). Each chip swaps to its dark-theme token set; frame, glyph and edge keep the same shapes.
- Result: completes; checked by the contrast test in Palette strategy.

### 7. A phone

- Actor and goal: a Host on a 375px screen opens Waitlist from the drawer.
- Steps: open the drawer (280px wide, max 80vw); items show chip and label, label wraps rather than truncates; choose Waitlist. The header shows the 28px Waitlist chip beside the title; the title wraps beneath no extra row.
- Result: completes.

## Code facts

- Sidebar — `apps/hospitality/src/components/DashboardSidebar.tsx`: each item renders only `item.label` (plus an optional badge) in a button; no icon slot. `NavItem` in `apps/hospitality/src/nav-sections.ts` has `id`, `label`, `action`, `badge` and no icon or resource field.
- Nav items — `nav-sections.ts`: operational nav is Tonight's Service, The night in numbers, Timeline, Reservations, Waitlist, Guests, Dashboard; Manage: Availability, Menus, Booking Widget; Account: Profile, Settings, Terminology; Admin: Users. Setup-state nav is Availability, Profile, Settings, Terminology. There is no Floor Plan, Service or Closure sidebar item.
- Availability rail — `components/availability/rail/availability-rail.ts`: a tree of fixed nodes (Overview, Regular hours, Seasonal hours, Special dates, Closures, Booking rules, Calendar, History, Explain, guide) plus record nodes (a service under Regular hours, a schedule, a floor plan). It is injected into the Availability sidebar item through a slot (`DashboardSidebar` `subnavHost`, `subnav-slot.ts`). The PRD's Floor Plan demo is reachable only here.
- Routes — `apps/hospitality/src/main.tsx`: `/floor-plans` and `/floor-plans/:id` also exist at top level, with no sidebar item.
- Page header — `components/PageHeader.tsx`: an h1 (display text) with optional description and aside; no icon slot. On phones the aside drops to its own row unless `asideBesideTitle`. Title takes script focus (`tabIndex -1`); a chip must not change that.
- Command palette — `hooks/use-command-palette.ts` builds items from the nav sections plus hard-coded English action items ("New Reservation", "Walk-in guest"); rialto's `CommandItem` already has `icon?: ReactNode`, which none of them set.
- Terminology page — `pages/TerminologyPage.tsx`: a `dl` per glossary group, each term a `dt` (label text) and `dd` (definition), plus the diagram. `components/terminology/TerminologyDiagram.tsx` draws the 20 resource nodes in SVG (Availability is not a node) that scrolls sideways under its natural width, with a screen-reader list of the same relations.
- Terms — `i18n/terminology.ts`: glossary groups are availability, venueSetup, reservations; `TERM_POSITIONS` holds 21 entries, the 20 resource nodes plus `pause`, an action the PRD excludes. Availability is in the venueSetup glossary group and has no diagram node, so its chip appears in the term list only.
- Tokens — `packages/rialto/src/tokens/colors.css`: semantic `--rialto-error`, `-warning`, `-success` (each with a `-muted` form) and `--rialto-accent` exist per theme; `contrast.css` raises text and border under `prefers-contrast: more`. `packages/rialto/CLAUDE.md`: no hardcoded colors; accent (gold) only for focus, active and selected states; logical properties only; duration and easing tokens only. Icons come from `packages/rialto/src/tokens/icons.ts`, a curated lucide registry.
- No `docs/ux-patterns.md` exists; the `ux-patterns` skill was not run (suggestion, not a gate).

## Flows

### Primary: know where you are

1. The user opens a sidebar item (or a rail node under Availability).
2. The page header shows the item's chip and, when the item names a resource, tints its inline-start edge and the page's cards' accent edges in that resource's hue.
3. The user reads the title to confirm; the glance has already told them.

### Find by glance

1. The user looks down the sidebar: each resource item starts with its chip, each other item with a plain utility icon.
2. The user opens the command palette; results carry the same chips.

### Learn the vocabulary

1. The user opens Terminology (Account section; utility icon).
2. Each resource term shows its chip beside the term and its definition; action and relation terms show a blank slot for alignment.
3. In the diagram each of the 20 nodes carries its chip and takes its hue on the node's stroke.

## Page tint rules

- The page takes the hue of the deepest active node of the sidebar and its rail. A node naming no resource inherits its parent's tint (Calendar, History, Explain, the guide, Overview-level views take Availability). A route with no node uses its nearest ancestor path's node.
- Resource mapping of nav items: Reservations, Waitlist, Guests, Availability, Booking Widget name their resource. Briefing (Tonight's Service), Night, Timeline, Dashboard, Menus, Chat, Profile, Settings, Terminology, Users are utility: plain icon, no tint (they show several resources at once or none). The setup-state sidebar (Availability with its 3/3 badge, Profile, Settings, Terminology) follows the same mapping.
- Rail nodes: Regular hours, Seasonal hours (and a schedule record), Special dates (Special date), Closures (Closure), Booking rules, a service record (Service), a floor plan record (Floor Plan). Others as above.
- Booking Widget: the manager page takes the Booking widget chip and tint; the embedded widget preview inside it stays untinted and unchipped (guest-facing, PRD out of scope).

## Palette strategy (the main risk)

Twenty-one hues cannot be told apart at a glance, so hue is not asked to do that. Identity is three layers, and no surface shows hue without the other two:

1. **Glyph** — the primary discriminator. One concrete metaphor per resource, never reused (for example Table is a table, Guest a person, Deposit a coin, No-show an empty seat, Closure a closed door). Chosen at the spike from the rialto registry.
2. **Frame shape** — secondary. Each resource sits in a family of three; the three members use circle, rounded square and hexagon, so within a family shape always separates them.
3. **Hue** — tertiary, by family: seven hue anchors, each with three close variants. Family gives a coarse glance ("this is a time resource"); the variants only nudge.

| Family          | Resources (circle, rounded square, hexagon)  | Hue anchor |
| --------------- | -------------------------------------------- | ---------- |
| Place           | Venue group, Venue, Floor Plan               | terracotta |
| Seating         | Section, Table, Party size                   | rose       |
| Hours           | Regular hours, Seasonal hours, Special hours | plum       |
| Dates and rules | Special date, Closure, Booking rules         | indigo     |
| Guest flow      | Guest, Reservation, Walk-in                  | azure      |
| Queue and money | Waitlist, Deposit, No-show                   | teal       |
| Offering        | Service, Availability, Booking widget        | sea green  |

Rules:

- Anchors stay off the semantic hues (error red, warning amber, success olive) and off the accent gold, so an identity color never reads as status or as "selected".
- Every identity color is a rialto token with a value per theme; the frame stroke and the glyph each meet 3:1 against the chip fill and the surface behind it, in light and dark, and the page tint carries no text (text stays on the primary text tokens).
- Where hue tints a larger area (page header edge, card edge, table row marker), it is a 4px inline-start border plus the `-muted` fill at low strength, never a flat background; the chip sits inside that area, so shape travels with it.
- Only rialto `Card` draws the 4px identity edge. Plain elements (services editor cards, Hub rows) keep the chip and `data-identity` and get no edge.
- Under `prefers-contrast: more` the frame stroke thickens and the muted fill drops; under forced colors the frame keeps its shape in system colors, which is why shape is part of identity.
- Escalation, if the hide-the-text test confirms a pair (2 or more testers): a fill pattern inside the chip (hatch or dots) for one of the pair. Not used otherwise.

## Screens

### Resource chip (shared piece)

```
 circle        rounded square      hexagon
  (  o  )         [  o  ]           < o >
 icon in a muted-fill frame, stroke in the resource hue
 sizes: 20 sidebar/palette/rows, 24 cards/Terminology, 32 page header (28 on a phone)
```

- Purpose: show one resource. Always paired with its label in text; marked decorative (hidden from assistive tech) because the label beside it names the resource.
- Empty/loading/error: none of its own; a resource with no registry entry renders no chip (never a placeholder hue), and a test fails on the gap.

### Sidebar

```
 [o] Reservations          resource item: chip + label
 [o] Waitlist
 [o] Guests
 [u] Dashboard             utility icon, no hue
 MANAGE
 [o] Availability   3/3    badge stays after the label
   (rail nodes, indented: chip + label for resource nodes, utility icon for the rest)
 [u] Menus
 [o] Booking Widget
```

- Purpose: find a page by chip and label together. The active item keeps the existing active style (gold accent); the chip keeps its own hue and does not turn gold.
- Empty/loading/error: unchanged; while the rail loads, rail resource nodes show chips for fixed nodes and none for records not yet loaded.

### Page header

```
 ┃ [ o ]  Floor plans                       [aside]
 ┃        description
```

- Purpose: say which resource the page is about before reading. The 4px edge and chip take the tint; the title stays primary text.
- No-resource pages: no chip, no edge.
- Mobile: chip beside the title; aside wraps as it does today.

### Cards and tables

```
 ┃ [o] Dinner                 card: edge + chip in the card's own resource
 ┃ Regular hours · 5–10 pm

 Table:  [o] Anna Lee   | Fri 7:30 | 4     chip leads the name cell; no extra column
```

- Purpose: tell what a card or row is. A card shows its own resource's identity, not the page's.
- A row that is the page's own resource (every row on Reservations) shows the chip once in the header, not on each row, to avoid a column of identical marks; rows of a different resource inside it (the guest in a reservation row) show that resource's chip.
- Mobile: chip stays, text wraps; no truncating the label to fit the chip.

### Command palette

```
 > walk
   [o] Walk-in guest        group: Actions
   [o] Waitlist             group: Get Started / navigation
```

- Purpose: tell a result by glance. Today the palette lists only nav pages and four actions (no Floor Plan or Section records), so the purpose is restated: a nav result for a resource page and an action that creates a resource carry that resource's chip in the `icon` slot (New Reservation: Reservation; Walk-in guest: Walk-in; New Floor Plan: Floor Plan). Actions that name no resource (Toggle theme, Sign out) and utility pages get a utility icon. Searching resource records is not designed here.

### Terminology page

```
 AVAILABILITY
 [o] Closure        definition text...
 [ ] Close early    (action: blank slot, no identity)
 ...
 DIAGRAM  node boxes: stroke in hue, chip inside, label as today
```

- Purpose: the visual vocabulary key. Resource terms show their chip beside the label; action and relation terms show nothing, with the slot kept for alignment.
- Mobile: chip above-left of the term when the row is narrower than the definition column; diagram keeps its sideways scroll.

## Conventions to match

- Rialto tokens only; logical properties for every edge and inset; gold accent stays reserved for focus and selection; no decorative gradients (`no-decorative-gradient.test.ts`).
- Labels and catalogs unchanged; the chip is decorative and adds no catalog key.
- Motion: none added; chips do not animate (palette is a 100+/day surface).
- Test-first; one resource registry the surfaces read, and a test that fails on a duplicate color, duplicate glyph, duplicate (family, shape) or a missing entry.

## Dependencies surfaced for Architect

- `NavItem` has no resource field, and the sidebar, page header and command palette all need one source for "which resource does this nav node name". Record nodes in the rail (a service, a schedule, a floor plan) map to Service, Seasonal hours or Regular hours, and Floor Plan.
- Top-level `/floor-plans` routes have no nav item; how the page learns its tint there (route lookup, or the page declaring it) is a technical choice.
- `PageHeader` needs a way to receive a resource; shared cards and tables need one too (props or context).
- Palette values need a script check for contrast (3:1 non-text, light, dark, `prefers-contrast: more`) and for pairwise color distance, as a test.
- The hide-the-text sheet needs a place to live that ships to no user (dev route or story).
- `TERM_POSITIONS` includes `pause`; the registry must exclude it.
- Visual baselines change on most pages; regenerate on the Linux runner only.

## Deliberately not designed

- Final hex values, glyph names and the exact variant nudge inside a family (spike, with the contrast check).
- Pattern fills (reserve only, until the test says so).
- Per-venue icon or color; guest-facing surfaces; showing relations through color (PRD out of scope).
- Showing a chip on every row of a single-resource list.
- Pre-existing English-only action labels in the palette (not this run's change).

## Review

- Review: independent (fresh reviewer, given the files). No Critical findings; 8 High, all addressed:
- Scenario 3 shapes contradicted the table and assumed chips on single-resource rows — fixed: scenario now uses a mixed list (Timeline) with the table's shapes.
- Nav items with no mapping (Briefing, Night, Timeline, setup sidebar) — fixed: Page tint rules section.
- Routes with no node (`/floor-plans`, `/availability/floor-plans`, map, explain/walk, seasonal/new, `/chat`, `/menus/:menuId`) — fixed: nearest-ancestor and route-declared fallback in Page tint rules and scenario 6b.
- Host, role-hidden rail nodes and empty venue — fixed: scenario 6b; the Floor Plan demo is Manager-with-a-plan only, recorded.
- Diagram node count misstated, Availability has no node, test-sheet location disagreed — fixed in Code facts, Flow and scenario 5.
- Dark theme and high contrast had no flow — fixed: scenario 6c.
- Guest-facing exclusion for the Booking Widget page — fixed: preview stays untinted (Page tint rules).
- Palette purpose could not occur with current items — fixed: purpose restated, action chips named.
- Walkthroughs re-walked after the fixes using only controls defined here.
