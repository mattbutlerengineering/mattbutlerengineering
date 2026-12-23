# Motion Transitions Breakdown

Ordered vertical slices executed on branch `feat/motion-transitions`:

1. **Slice 1 — Audit, Research, ADRs & Policy Docs** _(docs only)_
   - `docs/features/motion-transitions/{audit,architecture,breakdown}.md`
   - `docs/adr/ADR-074-css-starting-style-and-asymmetric-transition-primitives.md`
   - `docs/adr/ADR-075-progressive-view-transitions-for-route-continuity.md`
   - `docs/adr/README.md`, `packages/rialto/docs/motion.md`, `packages/rialto/CLAUDE.md`
2. **Slice 2 — `packages/rialto` Foundation, Primitives & Component Upgrades**
   - `precisionExit` in `tokens/motion.ts` + `useMotionPreset.ts` (+ tests)
   - `tokens/transitions.css` imported from `tokens/index.css`
   - `hooks/useViewTransition.ts` (+ test)
   - `ContentReveal`, `AnimatedNumber`, `IconSwap` (+ colocated tests, CSS Modules, barrel exports)
   - Upgrades: `DropdownMenu`, `Dialog`, `Drawer`, `Popover`, `Checkbox`, `Steps`, `AgentActivity`, `Calendar`, `Sidebar`
   - Verify: Rialto `build`, `test` (all tripwires), `typecheck`
3. **Slice 3 — `apps/rialto-web` Showcase**
   - Update `MotionPage.tsx`, `MotionPage.module.css`, and `MotionPage.test.tsx` with live interactive demos for `precisionExit`, `ContentReveal`, `AnimatedNumber`, `IconSwap`, `Steps`, and `ADR-074`/`ADR-075` policy notes.
4. **Slice 4 — `apps/hospitality` Guest & Operator Integrations**
   - `PublicBookingPage` / booking flow: `ContentReveal` after skeletons, `AnimatedNumber` where counts change dynamically
   - `KpiStat`: `AnimatedNumber` for numeric values (preserving existing accessible text)
   - `BookingWidgetDemoPage`: `IconSwap` for embed-code copy feedback _(deferred follow-up)_
   - Verify: `rialto-token-references`, `style-scales`, `loading-state-ratchet`, `no-decorative-gradient`, `page-anatomy`
5. **Slice 5 — `apps/gen` & `apps/marketing` Integrations**
   - `apps/gen`: `ContentReveal` in `PreviewPane`, `IconSwap` in `JsonInspector`
   - `apps/marketing`: progressive `viewTransition` on top-level React Router `<Link>` navigation
6. **Slice 6 — Full Verification & Zero-Touch Audit**
   - `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm test`, responsive check attempt, conflict/token/reduced-motion scan
