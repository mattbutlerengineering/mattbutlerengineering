# Rialto Design System

Philosophy, token tables, file maps, motion/localization/overlay details: [docs/reference.md](./docs/reference.md).

## Token Usage Rules

- **Colors:** never hardcode — use `var(--rialto-*)`. Gold `--rialto-accent` fill ONLY for focus rings, active/selected states, primary action fills (as light: `--rialto-accent-glow`, `--rialto-shadow-ambient`, `--rialto-shadow-luminous`, [ADR-033](../../docs/adr/ADR-033-expressive-motion-and-atmosphere-repo-wide.md)). Never flat gold background/text (except gold-filled buttons).
- **Typography:** body/UI `var(--rialto-font-sans)` (DM Sans); display `var(--rialto-font-display)` (Bricolage Grotesque — hero, `PageHeader`, `Text variant="display"`). Scale `--rialto-text-xs..4xl`; max 3 weights (300/400/500); headings `--rialto-tracking-tight`.
- **Spacing/radius/shadows:** 4px base (`--rialto-space-*`); `--rialto-radius-sharp|default|soft|round`; `--rialto-shadow-*` tiers ([reference](./docs/reference.md#token-inventory)).
- **Control heights:** `--rialto-control-{sm,md,lg}-height` (32/40/48). Same size, same rendered box for fields and buttons ([ADR-108](../../docs/adr/ADR-108-form-controls-and-buttons-share-control-height-tokens.md)).
- **Easing:** never raw `cubic-bezier()` — use `--rialto-ease-precision` (crisp) or `--rialto-ease-smooth` (gentle).
- **RTL:** always CSS logical properties (`margin-inline-*`, `padding-inline-*`, `inset-inline-*`, `border-inline-*`, `text-align: start|end`). Exceptions: `transform-origin` (add `[dir='rtl']` override), centering `translateX(-50%)` (directional animations need RTL keyframes).

`pnpm lint:css` (repo root) enforces these in every `.css` file under `src/` ([ADR-090](../../docs/adr/ADR-090-stylesheets-are-linted-with-stylelint.md)).

## Motion Rules

Policy: [docs/motion.md](./docs/motion.md). Details: [docs/reference.md § Motion details](./docs/reference.md#motion-details).

- On 100+/day paths: no motion or opacity-only fade; hover ≤ `--rialto-duration-fast` opacity/color; never scale from < 0.9; animate only `transform` and `opacity`; pause loops > 5s and offscreen; nothing flashes > 3/s; no ambient loops beside form inputs. CSS durations: `fast|standard|slow|scene|cinematic|ambient`.
- **Always resolve via `useMotionPreset()`** ([ADR-025](../../docs/adr/ADR-025-motion-presets-through-context.md)) — never import statics inside components and never call framer's `useReducedMotion()`. Use `motionPreset.precision` / `spring` / `springGentle` / `reduced` / `boop` (already reduced-motion aware).
- CSS Modules + `@starting-style` + tokens allowed for non-spring reveals/hover/shimmers/View Transitions; never animate `filter: blur()` or SVG gooey filters; never animate layout properties directly (use Framer `layout`); gate pointer-hover behind `@media (hover: hover) and (pointer: fine)`; disabled elements have no motion.

## Component Authoring Patterns

One folder `src/components/ComponentName/` (`.tsx`, `.module.css`, `.test.tsx`, `index.ts`).

- **Wire up:** export from `src/components/index.ts`; add axe test in `src/test/accessibility/*.accessibility.test.tsx`; add showcase page + `apps/rialto-web/src/data/page-registry.ts` entry; run `pnpm build` before typechecking `apps/rialto-web` ([details](./docs/reference.md#component-authoring--overlay-focus-details)).
- **Props:** extend native HTML props, `React.forwardRef`, export `ComponentNameProps`, use `variant`, `size`, `disabled`, `loading`.
- **Styles:** CSS Modules, tokens only, `composes` from `surfaces.module.css`, cover hover/active/focus/disabled states.
- **A11y:** keyboard accessible, `--rialto-shadow-focus` ring, WCAG AA contrast (4.5:1), reduced motion. Shift focus via `useEffect` + mount-guard ref (never `requestAnimationFrame`). Never read `ref.current` in JSX (`react-hooks/refs`).
- **Overlays/popups with a trigger must call `useReturnFocus(open)`** (`src/hooks/useReturnFocus.ts`, captures in `useLayoutEffect` — #5618) and add a matching test in `src/test/accessibility/focus-management.accessibility.test.tsx` (enforced by coverage-guard test).

## AI Assistant Reference

- Consuming components: `docs/ai-usage.md` and `registry.json` (this file covers authoring).
- Component choice: [decision tree](./docs/decision-tree/index.md) (`scripts/decision-tree.test.ts`).
- UI copy: [content design guide](./docs/content/index.md) (`docs/content/vocabulary.json`).
- Screen composition: [design patterns](./docs/patterns/index.md) (`docs/patterns/best-practices.md`, `TEMPLATE.md`, `scripts/patterns-structure.test.ts`).
- Per-component docs: [component guidance](./docs/components/index.md) (`TEMPLATE.md`, `scripts/component-guidance.test.ts`).
- **Before writing page UI, read `.claude/rules/ui-quality.md`** — daily ui-quality tells paired with token rules above.

## Commands

- `pnpm storybook` — Storybook on :6006 (no `dev` script)
- `pnpm build` — Build + regenerate `registry.json`, manifest, and `package.json` `exports`
- `pnpm test` / `pnpm typecheck` / `pnpm exports` / `pnpm exports:check`

## Localization

Typed dictionary `RialtoMessages` (`src/i18n/messages.ts`, en-US default) + `src/i18n/locales/{en-GB,es-MX,fr-CA}.ts` via `RialtoLocaleProvider` / `useRialtoLocale()` ([ADR-028](../../docs/adr/ADR-028-rialto-localization-through-context.md); details: [docs/reference.md § Localization details](./docs/reference.md#localization-details)).

- Add new keys to `RialtoMessages` and every locale in the same change (consumer-owned text is an optional prop, not a key).
- `mbe-local/no-literal-ui-strings` errors in JSX across `src/**` (review + `*-locale.test.tsx` cover non-JSX strings).
- Any rialto source change (incl. message keys/locales) needs a **patch** changeset (`.changeset/*.md`).

## Publishing & Exports

- **Exports map:** auto-generated by `pnpm build` (`pnpm exports` standalone; `pnpm exports:check` validates drift).
- **Not published to any registry** (#9698); every consumer uses `workspace:*`. Keep non-private so changesets still versions it (`release.yml` opens "Version Packages" PR; `publishConfig` prevents accidental npm publish).

## Gotchas

- Headings: use `<Heading level={1-6} size={1-6}>` (sizes 1–4 display, 5–6 sans); don't hand-roll `<h1>..<h6>`. `Text` variants: `"body" | "caption" | "detail" | "label" | "display"`.
- `src/test/setup.ts` defaults to `prefers-reduced-motion: reduce` and makes `framer-motion.useReducedMotion` throw; use `stubMatchMedia([])` (`src/test/match-media.ts`) and `recordingFramerMotion()` (`src/test/record-motion.ts`) to test motion ([details](./docs/reference.md#test-setup-details)).
- `Stack` `wrap` prop is `boolean`. Showcase uses `<ComponentPageLayout name=... />` and `<PropsTable props={[...PropDef]} />`.
- jsdom axe tests must disable `color-contrast` (`token-contrast.test.ts` checks tokens).
- ARIA: `role="columnheader"` needs `role="row"` parent; `role="list"` children must be `role="listitem"`.
- `noUncheckedIndexedAccess` is on — guard array indexes before `Date.UTC(...)` (e.g. `Number(parts[0] ?? 0)`).
- An input the component clears after each entry (tags, uploads) must not get a bare native `required`: it stays invalid for good. Require it only while the field is empty, and add every field with a `required` prop to `src/test/required-when-filled.test.tsx`.
- An `onPaste` that calls `preventDefault` must splice at `selectionStart`/`selectionEnd`, not append (`TagsInput`).
