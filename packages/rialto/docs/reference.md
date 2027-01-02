# Rialto reference

Design philosophy, token inventories, file maps and background detail, moved out of [CLAUDE.md](../CLAUDE.md) so they don't load into context every time a rialto file is read. The rules an agent must obey on every edit stay in CLAUDE.md; the source of truth for token values is `src/tokens/`.

## Design Philosophy

This component library embodies a design language of material honesty, precision surfaces, restrained luxury, and tactile contrast — inspired by premium industrial design.

### Core Principles

1. **Material honesty** — Every surface communicates what it is. Aluminum looks machined. Glass looks translucent. Recessed inputs feel carved.
2. **Surgical color** — The palette is warm neutral aluminum. Gold/amber is the single jewel accent, used only for focus, active states, and primary actions. Never decorative.
3. **Tactile interaction** — Buttons feel like physical controls. Press states show depth change. Toggles have spring-physics detent feel.
4. **Precision restraint** — Less is more. Three font weights maximum. Tight spacing. Small radii for small elements, larger for containers.
5. **Warmth over coldness** — Despite the precision, everything has warm undertones. No blue-grays. No pure black. No pure white.

## Token inventory

### Colors

- Background surfaces: `--rialto-surface`, `--rialto-surface-elevated`, `--rialto-surface-recessed`
- Text: `--rialto-text-primary`, `--rialto-text-secondary`, `--rialto-text-tertiary`
- Borders: `--rialto-border`, `--rialto-border-strong`
- Semantic: `--rialto-error`, `--rialto-warning`, `--rialto-success` + their `*-muted` variants
- Warning is warm amber (#b8862a light / #d4a030 dark) — distinct from gold accent

### Control heights

- `--rialto-control-sm-height` 32px, `--rialto-control-md-height` 40px, `--rialto-control-lg-height` 48px ([ADR-108](../../../docs/adr/ADR-108-form-controls-and-buttons-share-control-height-tokens.md))
- Touch floor: `--rialto-control-touch-min` 44px
- `--rialto-button-{md,lg}-height` and `--rialto-input-sm-height` alias the same scale

### Spacing

- Component internal padding: typically `--rialto-space-sm` to `--rialto-space-md`
- Between components: `--rialto-space-lg` to `--rialto-space-xl`
- Section spacing: `--rialto-space-2xl` to `--rialto-space-3xl`

### Radius (hierarchy-based)

- Small elements (badges, chips): `--rialto-radius-sharp` (2px)
- Standard interactive (buttons, inputs): `--rialto-radius-default` (6px)
- Containers (cards, panels): `--rialto-radius-soft` (10px)
- Pills/avatars: `--rialto-radius-round` (9999px)

### Shadows

- Elevation tiers: `--rialto-shadow-xs` → `--rialto-shadow-sm` → `--rialto-shadow-md` → `--rialto-shadow-lg`
- Use `xs` for resting buttons/tags, `sm` for cards, `md` for hovered cards, `lg` for modals/floating panels
- Back-compat alias: `--rialto-shadow-elevated` = `--rialto-shadow-sm`
- Pressed/active states: `--rialto-shadow-pressed` (inset)
- Focus states: `--rialto-shadow-focus` (gold glow)
- Glass panels: `--rialto-shadow-glass`

## Component file structure

```
src/components/ComponentName/
├── ComponentName.tsx          # Component + props interface
├── ComponentName.module.css   # Styles using token variables
├── ComponentName.test.tsx     # Unit tests
└── index.ts                   # Re-exports the component + public types
```

## File Organization

```
src/
├── tokens/          # Design tokens (CSS custom properties + motion TS)
├── styles/          # Surface materials, reset, global styles
├── components/      # Component library (one folder per component)
└── showcase/        # Showcase application
```

## Why `useReturnFocus` captures in a layout effect

That hook captures `document.activeElement` in a `useLayoutEffect`, not a plain `useEffect` — layout effects always flush before passive effects regardless of hook-declaration order, so this is what lets the capture win the race against a component's own layout effect that moves focus into its panel on open (getting this backwards is how `DropdownMenu` silently "restored" focus to its own first menu item instead of the real trigger — #5618).

## Exports Map generation

The `exports` field in `package.json` is auto-generated. `pnpm build` runs `vite build && tsx scripts/generate-all.ts` — the latter parses components once and writes `registry.json`, `dist/manifest.json`, and the `package.json` exports map in a single pass.

## Motion details

- **Precision easing:** standard UI transitions (hover, color, opacity), small movements (< 4px), instant/crisp state changes ("rotary click"). Resolve via `useMotionPreset().precision`.
- **Spring physics:** toggle switches, sliders, AI/generative elements, larger movements (dialogs, expanding cards), organic/physical feel. Resolve via `motionPreset.spring` / `motionPreset.springGentle`.
- **Reduced motion & boop:** `useMotionPreset()` returns instant transitions under `prefers-reduced-motion`; pass `motionPreset.spring` straight to `transition` (no manual `shouldReduceMotion ? { duration: 0 } : ...` fallback). Read `motionPreset.reduced` to drop slide offsets from `initial`; never call framer's `useReducedMotion()`. Hover boop: `whileHover={disabled ? undefined : motionPreset.boop}`.
- **Why `useMotionPreset()` instead of importing statics:** direct imports from `tokens/motion.ts` cannot be retimed by a vibe ([ADR-025](../../../docs/adr/ADR-025-motion-presets-through-context.md)). Only import statics directly outside components (e.g., module-scope variant objects).
- Use Framer Motion for springs, coordinated mount/unmount exits (`AnimatePresence`, `precisionExit`), tap feedback, SVG `pathLength` draws, and `layout` animations.
- CSS Modules + `@starting-style` + duration/easing tokens ([ADR-074](../../../docs/adr/ADR-074-css-starting-style-and-asymmetric-transition-primitives.md)) are allowed for non-spring entry reveals, hover color transitions, calm running-step shimmers, compositor `scaleX` connector fills, and progressive root View Transitions ([ADR-075](../../../docs/adr/ADR-075-progressive-view-transitions-for-route-continuity.md)). Never animate `filter: blur()` or use SVG gooey filters.
- Gate pointer-hover transitions behind `@media (hover: hover) and (pointer: fine)` where appropriate. Never animate layout properties directly (use Framer `layout`). Disabled elements have no motion.

## Localization details

Every string rialto renders on its own (accessible names, default button labels, live-region announcements) comes from one typed dictionary provided through context ([ADR-028](../../../docs/adr/ADR-028-rialto-localization-through-context.md)).

- **Dictionary:** `RialtoMessages` in `src/i18n/messages.ts` (en-US inline default). Other locales: `src/i18n/locales/{en-GB,es-MX,fr-CA}.ts`, published as `@mattbutlerengineering/rialto/locales/<tag>` subpaths typed `RialtoMessages` (missing keys fail typecheck). Interpolated entries are functions (e.g. `pageNumber: (page: number) => string`). Count-dependent entries encode each locale's plural rule inside the function (e.g. `resultsAvailable`; French singular for 0 and 1). TapeChart defaults live under `tapeChart`.
- **Provider:** `RialtoLocaleProvider` / `useRialtoLocale()` (`src/i18n/RialtoLocaleProvider.tsx`, exported from `@mattbutlerengineering/rialto/providers`); falls back to en-US with no provider.
- **Adding a key:** update `RialtoMessages` and every locale module in the same change. Consumer-owned text (e.g. `GlobalNav` link names) enters as an optional prop defaulting to the built-in label.
- **Lint rule:** `mbe-local/no-literal-ui-strings` errors across `src/**` (`LOCALIZED_FILES` in `eslint.config.js`). It checks JSX text and UI attributes (`aria-label`, `title`, `placeholder`, `label`…), including ternary / `&&` / `||` / `??` branches. Literals in variables, object properties, or return values (like live-region announcements) escape it and rely on review + locale tests.
- **Tests:** `src/components/*-locale.test.tsx` render under es-MX/fr-CA providers.
- **Changesets:** any change to rialto source (including message keys or locale APIs) needs a **patch** changeset (`.changeset/*.md`).

## Component authoring & overlay focus details

- **Showcase wiring:** add `apps/rialto-web/src/pages/<category>/<PascalCase label>Page.tsx` and register it in `apps/rialto-web/src/data/page-registry.ts` (routes/nav derive from registry; new `category` = new sidebar section + `page-registry.test.ts` case). Rebuild (`pnpm build`) before typechecking `apps/rialto-web`.
- **Overlay focus return:** `useReturnFocus(open)` (`src/hooks/useReturnFocus.ts`) must capture in `useLayoutEffect` (#5618). Add a matching `it("<Name> returns focus to trigger on close", ...)` test to `src/test/accessibility/focus-management.accessibility.test.tsx` (its coverage-guard test greps for direct `useReturnFocus(` calls). Exceptions: Combobox/Autocomplete (input never loses focus per APG) and Tooltip/HoverCard (never take focus) use documented assertions instead.

## Test setup details

- `src/test/setup.ts` matches `prefers-reduced-motion: reduce` by default and mocks `framer-motion.useReducedMotion` to throw (guarded by `src/test/motion/no-framer-reduced-motion.test.tsx`). To test animated paths, call `stubMatchMedia([])` from `src/test/match-media.ts` at file top level (and `setMatchingMedia([...])` per test); use `recordingFramerMotion()` from `src/test/record-motion.ts` to assert transitions.
