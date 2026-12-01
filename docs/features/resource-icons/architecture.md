---
stage: architect
run: feature:resource-icons
date: 2026-11-29
assumptions:
  - "Unattended run: no interview. Brief, idea.md, prd.md and ux.md are the only source of answers; the four trade-offs under Decisions were not confirmed with the Owner."
  - "Skill default taken: the design reads like the codebase wrote it (CSS custom properties through a data attribute, as ADR-035's data-surface scopes do; DTCG JSON sources feeding a generated colors.css; app-owned pure modules with colocated tests)."
  - "Skill default taken: ADR written only on the three-leg test. None of this design is hard to reverse (a registry and additive tokens behind modules we own), so no ADR; one-line records below."
  - "Contrast and pairwise-distance thresholds (3:1 non-text per UX; a perceptual-distance floor in OKLab) are set at the spike from measured values, not invented here. The 3:1 figure is UX's; the distance floor is deliberately unset."
  - "docs/standards.json was not read: no such file exists in this worktree, so no standards slug is cited."
  - "Glyph names are not chosen here (UX defers them to the spike); this doc fixes only where glyphs live and how uniqueness is tested."
---

# Architecture: Resource identity (icon and color per resource)

> **Superseded in part by [ADR-045](../../adr/ADR-045-resource-icons-are-hand-drawn-stickers-painted-from-tokens.md).** The chip is now a frameless, hand-drawn sticker. Frame shapes, lucide glyphs, the `identity` icon category and `--rialto-identity-stroke-width` / `--rialto-identity-glyph` described below no longer exist. Slots, page tint and the `Card` edge are unchanged.

## Approach

One pure registry in the hospitality app says what each of the 21 resources looks like (family, frame shape, glyph). Rialto, which stays free of hospitality words, supplies the paint: 21 neutral identity slots (`place-1` ... `offering-3`), each a token scope that sets a handful of `--rialto-identity-*` custom properties for light and dark, switched on by a `data-identity` attribute, the way `data-surface` scopes work (ADR-035). A resource reaches a component two ways. A page's tint comes from the URL: a pure function maps the current address to a resource, the layout puts that resource's slot on the page's content wrapper and exposes it through context, and `PageHeader` reads the context, so none of its 40 call sites change. A card, row, palette item or Terminology term names its own resource and gets its own slot. Everything draws from one `ResourceChip` (SVG frame plus glyph), so chips look the same on every surface. Catalogs are untouched: the chip is decorative and the label beside it is always the existing text.

The alternative shape (tokens and glyph map keyed by resource name inside rialto, one source for everything) was rejected below. It has fewer files, but it makes the design system know "Floor Plan", and rialto is consumed by `apps/rialto-web` too.

## Components

### Identity slots (rialto tokens)

- Responsibility: the only place a hue exists. `src/tokens/colors.identity.json` (DTCG, per slot `light` and `dark`: fill, stroke, glyph, edge) generated into `colors.css` as `[data-identity="<slot>"]` scopes, with `[data-identity="none"]` resetting to unset. `contrast.css` thickens `--rialto-identity-stroke-width` and drops the muted fill under `prefers-contrast: more`.
- Collaborators: `generate-colors-css.ts` and `lib/color-tokens.ts` (extended with an identity block and a parity assertion that every slot declares light and dark, as `assertSurfaceScopeParity` does for surfaces); `token-contrast.test.ts` neighbours.

### Identity registry (app, policy)

- Responsibility: `apps/hospitality/src/resource-identity/registry.ts`. `RESOURCE_IDS` is an explicit list of the 21 ids (it is not derived from `TERM_POSITIONS`, so `pause` and every action or relation term are excluded by construction). `identityOf(id)` returns `{ family, shape, slot, glyph }`; `identityForTerm(termId)` returns the same or `null` for non-resources (the blank Terminology slot).
- Collaborators: `i18n/terminology.ts` (term ids; read-only), rialto icon registry (glyph concepts).

### Route resolver (app, policy)

- Responsibility: `resource-identity/resource-for-path.ts`, pure. `resourceForPath(pathname, search)` returns a `ResourceId` or `null`. It uses an ordered route table and `parseAvailabilityEntry` (existing) for Availability addresses, so a service address (`hours?service=`) is Service, bare hours is Regular hours, a schedule address is Seasonal hours, `/floor-plans` and `/floor-plans/:id` and `availability/floor-plans` are Floor Plan, and Overview, Calendar, History, Explain and the guide fall to Availability. No match walks up to the nearest ancestor path, then `null` (neutral). It never reads the rendered rail, so the tint exists before the rail's data loads.
- Collaborators: `availability-address.ts`.

### Nav wiring

- Responsibility: `NavItem` gains `resource?: ResourceId`, set inside `buildNavSections` by calling `resourceForPath` on the item's route, so nav never restates the mapping. `RailNode` gains the same field, set by `buildAvailabilityRail` the same way. Utility items stay `undefined`, and the sidebar draws a plain utility icon for them.
- Collaborators: `nav-sections.ts`, `availability-rail.ts`, `DashboardSidebar`, `use-command-palette`.

### ResourceChip (app)

- Responsibility: `resource-identity/ResourceChip.tsx`. Draws the frame (circle, rounded square, hexagon as SVG paths, so it survives forced colors) and the glyph, at the sizes in ux.md (20, 24, 32, 28 on a phone). `aria-hidden`. Renders nothing for an unknown id (never a placeholder hue). The pattern escalation is an extra fill inside this one SVG, added only if the test finds a confused pair; the registry type does not carry a pattern field until then.
- Collaborators: registry, rialto icon registry, identity tokens.

### Page tint scope

- Responsibility: `DashboardLayout` computes `resourceForPath(location.pathname, location.search)`, sets `data-identity` on the content wrapper around `<Outlet />`, and provides it in `PageResourceContext`. `PageHeader` reads the context: chip beside the title and a 4px inline-start edge in `--rialto-identity-edge`; context `null` renders no chip and no edge (so existing tests with no provider stay green). Guest routes (`book/:venueSlug`, `reservations/manage`) render outside `DashboardLayout`, so they never see a scope; the Booking Widget manager page wraps its embedded preview in `data-identity="none"`.
- Collaborators: `DashboardLayout`, `PageHeader`, route resolver.

### Surfaces that name their own resource

- Responsibility: sidebar and rail (`chip` beside the label), command palette (`CommandItem.icon` already exists; nav items use `item.resource`, and the three resource-creating actions declare theirs explicitly), Terminology term list and diagram nodes (`identityForTerm`), cards and table name cells (`ResourceChip` plus `data-identity` on the card). Rialto `Card` gains one optional prop, `identity?: IdentitySlot`, that sets `data-identity` on its element; its 4px inline-start edge reads `--rialto-identity-edge`, which a card with no prop inherits from the page scope (the tint rule), and which a card with its own prop overrides (the keep-own-chip rule).
- Collaborators: registry, rialto `Card` and `CommandItem`.

### Hide-the-text sheet

- Responsibility: `resource-identity/IdentitySheet.tsx`, 21 chips with no labels in shuffled order, light and dark. Registered in `main.tsx` only under `import.meta.env.DEV`, behind a lazy import, so a production build ships neither the route nor the chunk.
- Collaborators: registry, `ResourceChip`.

## Data model

No stored data, no migration, no API change, nothing in `packages/types`. The model is static:

- `ResourceId`: a union of 21 literals (venueGroup, venue, floorPlan, section, table, service, bookingRules, regularHours, seasonalHours, specialDate, specialHours, closure, bookingWidget, guest, reservation, partySize, deposit, noShow, walkIn, waitlist, availability). Ids match the existing `termId` spelling so `identityForTerm` is a lookup, not a mapping.
- `ResourceIdentity`: `{ family: Family; shape: "circle" | "square" | "hexagon"; slot: IdentitySlot; glyph: IconConcept }`. `IdentitySlot` is `${family}-${1|2|3}`, 21 values. Family and shape are fixed by ux.md (7 families of 3; shape separates the three inside a family).
- Access patterns it serves: look up by id (every surface), look up by term id (Terminology), look up by address (the page tint). Consistency: build-time constants, so a surface can never see a stale identity.
- Invariants and who owns them: the registry owns "one glyph and one slot per resource, one (family, shape) per resource"; rialto's tokens own "every slot has both themes".

## Interfaces & contracts

### `identityOf(id)` and `identityForTerm(termId)`

- Input: a `ResourceId`, or any term id string.
- Output: `ResourceIdentity`, or `null` for `identityForTerm` on a non-resource (action, relation, `pause`).
- Failure modes: `identityOf` cannot be called with an unknown id (type error). Synchronous and side-effect free; no timeout or retry applies.

### `resourceForPath(pathname, search)`

- Input: the router's location (basename already stripped, as `DashboardSidebar` already assumes for `activePath`).
- Output: `ResourceId | null`. Deepest match wins; ancestor fallback; `null` means neutral.
- Failure modes: an unparseable address or a query with no match falls to the ancestor, then `null`; it never throws and never returns a guess. A new route nobody added shows neutral, which is the safe failure (tested: every route in `main.tsx` is either mapped or listed in an explicit neutral list).

### `<ResourceChip resource | utility size />`

- Input: a `ResourceId` and a size, or a utility glyph concept for the no-resource case.
- Output: an `aria-hidden` SVG; nothing when the id is unknown.
- Failure modes: missing registry entry renders nothing, and the registry test fails first.

### Identity token scope (CSS contract)

- Input: any ancestor carrying `data-identity="<slot>"`.
- Output: `--rialto-identity-fill | -stroke | -glyph | -edge | -stroke-width` resolved for the active theme (`data-theme`, and the nested light island).
- Failure modes: a descendant with no scope above it gets the custom properties unset, so `var(--rialto-identity-edge, transparent)` falls back to no edge. Changing a slot's values never changes layout (paint only; the edge reuses the border width the element already has, a spike check).

### `Card identity` and `PageResourceContext`

- Input: an `IdentitySlot` on `Card`; a `ResourceId | null` from the layout.
- Output: `data-identity` on the card; chip and edge in `PageHeader`.
- Failure modes: no provider means `null` means neutral.

## Tests (how the criteria are enforced)

All test-first, each is the first RED of its slice.

- **One icon, one color, no gaps** (`registry.test.ts`): `RESOURCE_IDS` has length 21; every id has an entry; slots, glyphs and (family, shape) pairs are unique; `RESOURCE_IDS` equals `TERM_POSITIONS` keys minus `pause` plus `availability`; `identityForTerm` is `null` for every other term in `TERM_GROUPS`.
- **Contrast** (rialto, beside `token-contrast.test.ts`): for every slot, in light, dark and the `prefers-contrast: more` values, stroke and glyph meet 3:1 against the chip fill and against the surface behind it (`surface-default`, `surface-elevated`, and the muted card fill). Reads the DTCG JSON, as the existing test does, so it asserts the shipped values. It fails if a slot is missing a theme.
- **Pairwise distance** (same file): in OKLab, every pair of different-family slots, and every slot against the semantic error, warning and success hues and the accent, stays above a floor set at the spike. Same-family pairs are exempt by design (shape separates them); a test pins that every same-family trio uses three different shapes.
- **No hard-coded identity** (`no-hardcoded-identity.test.ts`, in the style of `token-usage.test.ts` and `no-decorative-gradient.test.ts`): scans `apps/hospitality/src/**/*.{ts,tsx,css}` and fails on a literal `data-identity=`, a `--rialto-identity` read, or an import of a registry glyph outside `resource-identity/` and `Card`'s own use. Hex colors are already barred by the existing token rules.
- **Route resolver** (`resource-for-path.test.ts`): a table of every address in ux.md's tint rules, including the no-node fallbacks (`/floor-plans`, `explain/walk`, `seasonal/new`, `/chat`, `/menus/:menuId`) and Host-hidden nodes; plus the coverage check that every route is mapped or explicitly neutral.
- **Nav consistency**: every `NavItem` and `RailNode` has `resource` equal to `resourceForPath(its path)`.
- **Guest surfaces**: `GuestSurface` and the booking widget render no `[data-identity]` other than `none`; the preview inside the Booking Widget page sits under `data-identity="none"`.
- **Catalogs unchanged**: no `src/i18n/catalogs/*.json` file is in the diff, and `pnpm check:i18n-catalogs` stays green (the chip adds no key).
- **Dev-only sheet**: a route test with `DEV` false has no sheet route.
- **Visual**: baselines regenerate with `gh workflow run visual-baseline-regen.yml -f app=hospitality` (and `rialto-web` if affected); no local screenshot is committed.

## Stack & dependencies

- Hand-written SVG frames plus lucide glyphs through rialto's icon registry — lucide is already a rialto dependency; new glyph concepts go into `icons.ts` (a new `identity` category, named for the picture, such as "armchair", never for the resource), so rialto still knows no hospitality term. A dependency whose cost is its interface, and this one already has the type spread (`LucideIcon`).
- CSS custom properties through `data-identity`, no JS runtime and no context re-render for hue — the pattern ADR-035 set; theme switches need no React work.
- No new package. Rialto is workspace-only (`workspace:*`, never published to a registry), so tokens, `Card.identity` and icons reach the app on merge; the change still needs a changeset because rialto is versioned (gotchas-releases).
- Regeneration: `pnpm --filter @mattbutlerengineering/rialto build` then `pnpm regen` (the generated `colors.css` joins the `rialto-color-tokens` drift family; run the CLI build first per gotchas). Check `generate-figma-tokens.ts` ignores or exports the new JSON, since its drift test is in the same family.

## Decisions & alternatives

- **Slots in rialto, registry in the app** over resource-named tokens in rialto — keeps the design system domain-free and gives the two-adapter test (the Terminology diagram and HTML chips both read the same scope); loses one lookup indirection.
- **Page tint from the address** over reading the active node out of the rendered rail or sidebar — the rail loads async and is role-filtered (Host sees fewer nodes), top-level `/floor-plans` has no node at all, and a pure function is testable without the DOM. It loses "exactly the node the user clicked" when two nodes share an address; none do today.
- **Context for the page tint, props for a surface's own resource** over props everywhere — 40 `PageHeader` call sites stay untouched, and no page can forget to pass it; a card's identity is data, so it is explicit.
- **Glyph and shape as the identity, hue by family** (UX's decision, kept) over 21 unrelated hues — hue alone cannot be told apart at this count.
- **Dev route for the hide-the-text sheet** over a Storybook story — the chip lives in the app, not rialto; a story would need app code in rialto's Storybook.
- **No ADR.** Every decision above is additive and behind a module we own (registry, resolver, one token file), so none is hard to reverse, and each reads naturally from ADR-035's precedent. ADR-022, ADR-034 and ADR-035 were checked for conflict: tokens are paint-only (no spacing, type or radius), so ADR-034's rule holds if its `PaintScope` lands, and the identity scope is a sibling of ADR-035's surface scopes, not a vibe preset.

## Requirement trace

| PRD                                                     | Where                                                                   |
| ------------------------------------------------------- | ----------------------------------------------------------------------- |
| Same icon and color everywhere (1)                      | Registry, `ResourceChip`, identity tokens                               |
| Page takes its resource's tint (2, demo)                | Route resolver, page tint scope, `PageHeader`                           |
| Sidebar chips and utility icons (3, criterion 8)        | Nav wiring, `DashboardSidebar`                                          |
| Palette results (4)                                     | Nav wiring, `use-command-palette` explicit action resources             |
| Tables and cards (5)                                    | `Card.identity`, name-cell chip                                         |
| Terminology page and diagram (6)                        | `identityForTerm`, `TerminologyDiagram` nodes                           |
| Dark theme, contrast (7, criterion 5)                   | Identity tokens plus contrast test                                      |
| Multi-resource rule (8, criterion 11)                   | Route resolver plus nested card scope; Availability overview test       |
| One icon and color each; duplicate fails                | `registry.test.ts`                                                      |
| No hard-coded identity                                  | `no-hardcoded-identity.test.ts`                                         |
| Icon always with color; labels stay; catalogs unchanged | `ResourceChip` is decorative beside existing labels; catalog diff check |
| Out of scope guest, marketing, email                    | Scope lives only under `DashboardLayout`; guest-surface test            |
| Baselines on Linux only                                 | Visual item above                                                       |
| Hide-the-text test                                      | `IdentitySheet`                                                         |

## Riskiest piece and spike

The palette: 21 identities in 7 hue families that all clear 3:1 in light, dark and high contrast, stay clear of the error, warning, success and accent hues, and still let a person name a chip with the text hidden. Nothing in this design carries it except the shape and glyph layers, and neither has been tried on screen.

Spike, about 2 days, throwaway branch: (1) author `colors.identity.json` with candidate values for all 21 slots, light and dark; (2) a script that prints the contrast and OKLab distance tables, which becomes the two tests above with real thresholds; (3) `ResourceChip` with the three frames and 21 glyphs picked from lucide, rendered on `IdentitySheet` in both themes; (4) run the 5-tester hide-the-text pass from the PRD and record which pairs 2 or more testers confuse. Exit: thresholds written down, glyph list fixed, and either no confused pair or the pattern escalation sized. If glyph shape cannot carry identity even with patterns, stop and take it back to the Owner (the idea's kill test).

## ADRs

none — no decision met the ADR bar (all additive, behind modules we own; see Decisions).
