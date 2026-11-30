---
stage: decompose
run: feature:resource-icons
date: 2026-11-29
assumptions:
  - "Unattended run: the cut lines were not reviewed live. Items follow architecture.md components one to one, with the spike first as the brief asks."
  - "Skill default taken: no tracker export. The brief says no tracker interaction, so no issues are created and no (tracker: #N) references appear."
  - "Skill default taken: vertical slices over layers where the design allows. The tokens, registry and chip are necessarily foundation items; every later item is an end-to-end slice (a surface a person can see)."
  - "PR batching is a suggestion, not a requirement: the project prefers batched PRs and at most 3 open at once, so the Notes section proposes three batches. Implement may merge or split them."
  - "Thresholds the spike must set (OKLab distance floor, hide-the-text confusion list) are not invented here; the items that consume them accept 'the value recorded by the spike'."
---

# Breakdown: Resource identity (icon and color per resource)

> **Superseded in part by [ADR-045](../../adr/ADR-045-resource-icons-are-hand-drawn-stickers-painted-from-tokens.md).** The chip is now a frameless, hand-drawn sticker. Frame shapes, lucide glyphs, the `identity` icon category and `--rialto-identity-stroke-width` / `--rialto-identity-glyph` described below no longer exist. Slots, page tint and the `Card` edge are unchanged.

Progress lives in the checkboxes below. Implement checks items off as their
acceptance criteria are met. Every item is test-first: the named failing test is
written and seen RED before any implementation. Every item that touches code
ends with `pnpm typecheck` green in the affected packages (worktree agents run
`pnpm bootstrap:worktree` first).

## Milestone 1: The palette is proven or the run goes back to the Owner

Demonstrable: a written spike result says whether 21 identities can be told
apart, with thresholds and glyphs fixed. No production code lands from this milestone.

- [x] **Spike: palette, glyphs and hide-the-text pass** (tester pass skipped by Owner decision 2026-11-29; criterion (d) NOT RUN, see spike.md) — on a throwaway branch, author candidate `colors.identity.json` (21 slots, light and dark), a script that prints contrast and OKLab distance tables, `ResourceChip` with the three frames and 21 lucide glyphs on a throwaway sheet in both themes, and run the 5-tester hide-the-text pass (learned recall: two minutes on the labelled chips first, per the Owner's 2026-11-29 decision).
  - Accept: a spike note in the run directory (`docs/features/resource-icons/spike.md`) records (a) the contrast floor result for every slot in light, dark and `prefers-contrast: more`, (b) the chosen OKLab distance floor with the measured minimum pair distance, (c) the final 21-glyph list, (d) each resource scored by 5 testers after a two-minute look at the labelled chips, pass at 4 of 5 (a cold result is informational only), and every pair confused by 2 or more testers, with the pattern escalation sized if any exist, and (e) a check that the Card edge reuses the border width the element already has (no layout shift). Proven by the printed tables and the tester sheet being attached or quoted in the note.
  - Exit rule: if glyph shape cannot carry identity even with patterns, stop and take it back to the Owner (the idea's kill test); do not start Milestone 2.
  - Blocked by: —

## Milestone 2: One source of identity (tokens, registry, chip)

Demonstrable: the dev-only sheet shows all 21 chips in both themes, with uniqueness and contrast enforced by tests.

- [x] **Identity tokens in rialto** — add `src/tokens/colors.identity.json` (DTCG, 21 slots, `light` and `dark`: fill, stroke, glyph, edge) generated into `colors.css` as `[data-identity="<slot>"]` scopes plus `[data-identity="none"]`; `contrast.css` thickens `--rialto-identity-stroke-width` and drops the muted fill under `prefers-contrast: more`; add a changeset.
  - Accept: a new rialto test beside `token-contrast.test.ts` (RED first) passes for every slot in light, dark and `prefers-contrast: more`: stroke and glyph at least 3:1 against the chip fill and against `surface-default`, `surface-elevated` and the muted card fill; every different-family pair and every slot against the error, warning, success and accent hues stays above the spike's OKLab floor; every same-family trio uses three different shapes; a slot missing a theme fails the parity assertion in `lib/color-tokens.ts`. `pnpm --filter @mattbutlerengineering/rialto build` then `pnpm regen` (CLI built first) leaves no drift, and the `generate-figma-tokens.ts` drift test passes (either ignoring or exporting the new JSON). A `.changeset/*.md` file exists for the rialto change.
  - Blocked by: Spike: palette, glyphs and hide-the-text pass
- [x] **Identity glyph concepts in the rialto icon registry** — add an `identity` category to `icons.ts` with the spike's glyphs, named for the picture, never for a resource.
  - Accept: a rialto icon-registry test (RED first) asserts every glyph name resolves and none contains a hospitality term from `TERM_GROUPS`; `pnpm typecheck` green in rialto. Covered by the same changeset as the tokens item (updated if needed).
  - Blocked by: Spike: palette, glyphs and hide-the-text pass
- [x] **Identity registry and ResourceChip** — `apps/hospitality/src/resource-identity/registry.ts` (`RESOURCE_IDS`, `identityOf`, `identityForTerm`) and `ResourceChip.tsx` (SVG frame circle, rounded square or hexagon, plus glyph, `aria-hidden`, sizes 20, 24, 32 and 28 on a phone, renders nothing for an unknown id).
  - Accept: `registry.test.ts` (RED first) proves `RESOURCE_IDS` has length 21; every id has an entry; slots, glyphs and (family, shape) pairs are unique (a duplicate or missing entry fails); `RESOURCE_IDS` equals `TERM_POSITIONS` keys minus `pause` plus `availability`; `identityForTerm` is `null` for every other term in `TERM_GROUPS`. `ResourceChip.test.tsx` proves the three frames render, the SVG is `aria-hidden`, and an unknown id renders nothing.
  - Blocked by: Identity tokens in rialto; Identity glyph concepts in the rialto icon registry
- [x] **No-hardcoded-identity guard** — `no-hardcoded-identity.test.ts` in the style of `token-usage.test.ts` and `no-decorative-gradient.test.ts`.
  - Accept: the test scans `apps/hospitality/src/**/*.{ts,tsx,css}` and fails on a literal `data-identity=`, a `--rialto-identity` read, or an import of a registry glyph outside `resource-identity/` and `Card`'s own use; proven by a deliberate fixture violation going RED first, then removed.
  - Blocked by: Identity registry and ResourceChip
- [x] **Hide-the-text IdentitySheet (dev only)** — `resource-identity/IdentitySheet.tsx`: 21 unlabeled chips in shuffled order, light and dark, registered in `main.tsx` only under `import.meta.env.DEV` behind a lazy import.
  - Accept: a route test (RED first) with `DEV` false has no sheet route; with `DEV` true the sheet renders 21 chips; a production build contains no sheet chunk (checked by `pnpm build` output listing for the hospitality app).
  - Blocked by: Identity registry and ResourceChip

## Milestone 3: The page tells you where you are (demo slice)

Demonstrable: the Owner's demo. Click Floor Plan in the sidebar, then Services; the header, edge and cards change color and icon, with the sidebar showing chips.

- [x] **Route resolver** — `resource-identity/resource-for-path.ts`, pure `resourceForPath(pathname, search)` using an ordered route table and `parseAvailabilityEntry`, deepest match then nearest ancestor then `null`.
  - Accept: `resource-for-path.test.ts` (RED first) covers every address in ux.md's tint rules, including `hours?service=` (Service), bare hours (Regular hours), a schedule address (Seasonal hours), `/floor-plans`, `/floor-plans/:id` and `availability/floor-plans` (Floor Plan), Overview, Calendar, History, Explain and the guide (Availability), the no-node fallbacks (`/floor-plans`, `explain/walk`, `seasonal/new`, `/chat`, `/menus/:menuId`) and Host-hidden nodes; an unparseable address returns `null` without throwing; and a coverage check that every route in `main.tsx` is either mapped or in an explicit neutral list.
  - Blocked by: Identity registry and ResourceChip
- [x] **Sidebar and rail chips with utility icons** — `NavItem.resource` set inside `buildNavSections` and `RailNode.resource` set by `buildAvailabilityRail`, both by calling `resourceForPath`; `DashboardSidebar` draws a `ResourceChip` beside each label and a plain utility icon for Profile, Settings, Terminology, Users, Dashboard and Menus.
  - Accept: a nav consistency test (RED first) proves every `NavItem` and `RailNode` has `resource` equal to `resourceForPath(its path)`; a sidebar component test proves a resource item shows its chip and a utility item shows no `[data-identity]` and no identity color; the label text beside each chip is unchanged.
  - Blocked by: Route resolver
- [x] **Page tint scope, PageHeader chip and Card identity edge** — `DashboardLayout` sets `data-identity` on the content wrapper around `<Outlet />` and provides `PageResourceContext`; `PageHeader` reads it for a chip beside the title and a 4px inline-start edge in `--rialto-identity-edge`; rialto `Card` gains optional `identity?: IdentitySlot` setting `data-identity` on its element, with the edge reusing the border width the element already has.
  - Accept: `DashboardLayout` test (RED first) proves navigating from Floor Plan to Services changes the wrapper's `data-identity` and the `PageHeader` chip; `PageHeader` renders no chip and no edge when context is `null` (existing tests with no provider stay green); a rialto `Card` test proves `identity` sets `data-identity` and a card without the prop inherits the page scope; the Availability overview test proves the page takes Availability's color while a card of another resource keeps its own chip and color (the multi-resource rule); the Booking Widget manager's embedded preview sits under `data-identity="none"`.
  - Blocked by: Sidebar and rail chips with utility icons
- [x] **Guest-surface isolation** — assert no identity styling reaches guest routes.
  - Accept: a test (RED first, written before the tint scope lands if possible) proves `GuestSurface` and the booking widget render no `[data-identity]` other than `none`, and that `book/:venueSlug` and `reservations/manage` render outside the page tint scope.
  - Blocked by: Page tint scope, PageHeader chip and Card identity edge

## Milestone 4: Every other surface speaks the same identity

Demonstrable: Terminology page, command palette, cards and tables show the same chip as the sidebar.

- [x] **Terminology page and diagram chips** — term list entries and diagram nodes draw `identityForTerm`; non-resource terms (actions, relations, `pause`) draw nothing; labels unchanged.
  - Accept: Terminology page test (RED first) proves each of the 21 resource terms renders its chip from `identityForTerm`, every other term renders none, and the diagram nodes carry the same slot as the list; `pnpm check:i18n-catalogs` stays green and no `src/i18n/catalogs/*.json` file is in the diff.
  - Blocked by: Identity registry and ResourceChip
- [x] **Command palette identity** — nav command items use `item.resource` via `CommandItem.icon`; the three resource-creating actions declare their resource explicitly.
  - Accept: `use-command-palette` test (RED first) proves a Floor Plan result and a Section result carry different chips, a utility item carries the plain utility icon, and each of the three creating actions carries its declared resource; result labels unchanged.
  - Blocked by: Sidebar and rail chips with utility icons
- [x] **Cards and table name cells** — resource cards pass `identity` to `Card`, and table name cells render a `ResourceChip` beside the name, across the surfaces that list a resource (floor plans, sections, tables, services, hours, closures, guests, reservations, waitlist).
  - Accept: per-surface component tests (RED first; one table-driven test over the list of surfaces is enough) prove each listed surface renders its resource's chip and `data-identity` on the card, using the registry rather than a literal; `no-hardcoded-identity.test.ts` stays green.
  - Blocked by: Page tint scope, PageHeader chip and Card identity edge

## Milestone 5: Ship-ready

Demonstrable: visuals regenerated on Linux, whole suite green.

- [x] **Visual baselines and final audit** — regenerate changed baselines with `gh workflow run visual-baseline-regen.yml -f app=hospitality` (and `-f app=rialto-web` if affected) and merge the resulting `needs-review` PNG PR by hand; never commit macOS screenshots.
  - Accept: the dispatched workflow run for each affected app is green and its PR contains only Linux PNGs; `git diff main...HEAD --name-only` shows no screenshot added from a local run; the hide-the-text check on the final sheet matches the spike's glyph list; `pnpm lint`, `pnpm typecheck`, `pnpm test` and the `/local-ci-precheck` steps pass; no `src/i18n/catalogs/*.json` file in the diff.
  - Blocked by: Cards and table name cells; Terminology page and diagram chips; Command palette identity; Guest-surface isolation; Hide-the-text IdentitySheet (dev only); No-hardcoded-identity guard

## Design gaps found

none. Open for Implement to watch, not gaps: the OKLab distance floor and the confused-pair list are produced by the spike; if the spike finds a confused pair, a pattern field joins the registry type and `ResourceChip` as an added item, not a redesign.

## Notes

- Suggested PR batching (project cap is 3 open PRs, one push per review round): batch A = Milestone 2 (rialto tokens, glyphs, registry, chip, guard, sheet; changeset included); batch B = Milestone 3 (resolver, sidebar, page tint, guest isolation); batch C = Milestone 4, then the visual regeneration PR. The spike branch is never merged.
- Order is by dependency: Spike, then tokens and glyphs (parallel), registry and chip, guard and sheet (parallel), resolver, sidebar, page tint, guest isolation, then Terminology, palette and cards (parallel), then visual baselines.
- Regeneration reminder for every rialto-touching item: build the CLI first, then `pnpm --filter @mattbutlerengineering/rialto build` and `pnpm regen`; stage generated files by path; `git checkout -- pnpm-lock.yaml` if only quote noise changed.
- 2026-11-29 Milestone 2 deviations from architecture.md (no ADR: all additive, behind modules we own):
  - The `prefers-contrast: more` colors (fill, stroke, glyph, edge) are DTCG modes `light-more` and `dark-more` of each slot in `colors.identity.json`, generated into a `@media (prefers-contrast: more)` block in `colors.css`; `contrast.css` only sets `--rialto-identity-stroke-width` (2.25). The muted fill drop is the `more` fill value (the surface color), not a `contrast.css` rule.
  - `assertIdentityScopeParity` (not `assertSurfaceScopeParity`) checks that every slot declares all four modes; `scripts/regen-manifest.mjs` `changedBy` also matches `colors.identity.json` so the hook-scoped regen runs.
  - "Same-family trio uses three different shapes" is asserted in the app's `registry.test.ts`, not rialto's contrast test: shapes live in the registry, rialto knows only slots.
  - The OKLab floor is 0.050 (spike.md (b)); the hide-the-text tester pass was skipped by the Owner, so the 21 identities are not proven recognisable with the text hidden.
  - Icon glyph test lists hospitality words locally (rialto cannot import the app's `TERM_GROUPS`); `registry.test.ts` checks every glyph resolves through `getIcon` and every slot exists in the rialto tokens JSON.
  - `no-hardcoded-identity.test.ts` exempts test files and `data-identity="none"` (the neutral reset Milestone 3 needs on the Booking Widget preview), and fails a registry glyph only when passed to `getIcon(...)` by name.
  - The dev route lives in `resource-identity/identity-sheet-route.ts` (`identitySheetRoutes()`), spread into the router in `main.tsx` as `import.meta.env.DEV ? identitySheetRoutes() : []`, so the route table scan in `main.tsx` is unchanged and a production build drops the chunk (checked: no IdentitySheet text in `apps/hospitality/dist/assets/*.js`). The sheet title is a literal under a scoped eslint-disable (dev only; a catalog key would put a file under `src/i18n/catalogs`).
  - Card edge technique (spike.md (e): default Card has no border) is Milestone 3's Card item, not touched here.
- 2026-11-29 Milestone 3 deviations from architecture.md (no ADR: all additive, behind modules we own):
  - Spike (e) said the default rialto `Card` has no border. A real render (Playwright, Chromium, light and dark) shows `.card` composes `aluminumPolished`, which sets `border: 1px solid`. The edge is still a `::before` pseudo-element (4px, `inset-inline-start: 0`, `position: absolute`, `background: var(--rialto-identity-edge, transparent)`), not a border or inset shadow, so the body's offset from the card edge is 25px with and without identity (no layout shift) and it sits just inside the 1px border. It is on `elevated` and `flat`, not `glass`. Under forced colors the strip is not drawn (shape stays with the chip).
  - `Card` takes `identity?: CardIdentity` where `CardIdentity` is the 21 slot literals or `"none"` (rialto owns its own copy of the slot union; the app registry keeps its own). `packages/rialto/registry.json` gained the generated `identity` prop (additive).
  - The `PageHeader` edge CSS lives in `resource-identity/identity-edge.module.css`, not `PageHeader.module.css`: `no-hardcoded-identity.test.ts` forbids reading `--rialto-identity-*` outside `resource-identity/`. The page scope is `resource-identity/PageIdentityScope.tsx` (wrapper `display: contents`, `data-identity` = the slot, or `none` for a neutral page, plus `PageResourceContext`), opened by `DashboardLayout` around `<Outlet />`.
  - `ResourceChip` resolves glyph components on first render, not at import, so tests that mock rialto without `getIcon` can still import a page that holds a chip.
  - Utility icons are plain rialto icons keyed by nav id (`resource-identity/UtilityIcon.tsx`): Tonight's Service, Night and Timeline get one too (ux.md lists them as utility), not only the six the item names.
  - Rail nodes that name no resource of their own (Calendar, History, Explain, the guide, Overview) carry Availability, because the item's acceptance says `resource` equals `resourceForPath(path)` for every node; they draw Availability's chip.
  - The multi-resource rule (a card of another resource keeps its own chip and color on a page tinted by Availability) is proven at composition level (`PageIdentityScope.test.tsx`: Availability scope, `PageHeader`, a `Card identity="rules-2"`), not on the real Availability hub page, because no surface passes `identity` to its cards until Milestone 4's "Cards and table name cells".
  - Guest isolation has no honest RED before the scope exists (the guard passes trivially); RED was shown by a mutation (wrapping `GuestSurface` in `PageIdentityScope`, reverted).
- 2026-11-29 Milestone 4 deviations from architecture.md (no ADR: all additive, behind modules we own):
  - `resource-identity/IdentityGroup.tsx` (an SVG `<g>` that takes a term's slot) and `resource-identity/identity-props.ts` (`identityProps(resource)` returning `data-identity` for a plain element) exist because `no-hardcoded-identity.test.ts` bans any `data-identity=` outside `resource-identity/`, including `{slot}` forms. `ChipBeside.tsx` is the shared "chip leading a name" wrapper for card titles and name cells.
  - Commits `a21a097f2` (Terminology chips) and `b3eba9298` (palette) are individually red on `no-hardcoded-identity.test.ts`: I ran only part of the suite before committing, so the literal `data-identity` in `TerminologyDiagram` shipped. `362617dab` fixes it. Not rebased, to keep history honest.
  - Toggle Theme in the palette uses the utility concept `settings` (rialto has no theme icon concept); `UtilityIcon`'s map gained `"action-toggle-theme"`.
  - Tests that mock `@mattbutlerengineering/rialto` wholesale (GuestTable, GuestsPage, ReservationsPage, FloorPlansPage, FloorPlanEditorPage, WaitlistPage) gained `getIcon: () => undefined`, because a chip resolves its glyph through `getIcon`. WaitlistPage's mock `Card` now maps `identity` to `data-identity` as the real Card does.
  - Diagram geometry changed: a real render (Playwright, Chromium) showed six labels clipped or overlapping the chip at 94px. Nodes are now 122 wide, cells 138, labels centre in the room beside the 20px chip (`chipLabelCenterX`); a geometry test estimates label width at 6.6 units per character (measured 6.5). The width is an estimate, not a text measurement; a longer translated label could still overflow (not checked in other locales).
  - Surfaces without a Card use `identityProps` on their own element: hub rows (li), closure items (li), floor-plan cards (article, not a rialto Card), sections (li), reservation and guest rows (tr), services (fieldset), the guest mobile card (Button). Real `Card identity=` is used for reservation cards and waitlist entries.
  - Tables: no surface lists tables, but two surfaces show a table's name as text: the Reservations table's table column and the reservation cards. 2026-11-30 follow-up: both now lead the name with the Table chip (`ChipBeside resource="table"`), test-first (`ReservationsPage.test.tsx`, `surfaces.test.tsx`), which closes the clause. Party size, Walk-in and the other resources with no list surface draw no card chip (they are not listed in the item).
- 2026-11-30 Milestone 5: baselines regenerated by `visual-baseline-regen.yml` on the Linux runner and merged by hand (#10692, #10693), and again republished by main on merge; no screenshot was committed from a local run. Final audit on the merged result: `pnpm turbo run lint typecheck` 78 tasks green, hospitality, rialto and rialto-catalog tests green, `check-adr`, `check-deps`, knip and `regen:check` clean, no catalog file in the diff, CI Gate job `success`. The item's clause "the hide-the-text check on the final sheet matches the spike's glyph list" is covered only by `registry.test.ts` (every glyph resolves through `getIcon`); the 5-tester pass itself was skipped by the Owner (#10697).
