---
paths:
  - "apps/**/*.{tsx,css}"
  - "packages/rialto/**"
  - "packages/hospitality-sidenav/**"
---

# Known gotchas: UI code

Path-scoped sibling of [gotchas.md](./gotchas.md).

- JSX strings with `'` fail `react/no-unescaped-entities` — use `&apos;`.
- **Rialto components should not call `setState` inside a `useEffect` body** — render loop. `react-hooks/set-state-in-effect` is only `warn` (advisory: pre-commit and CI pass; `error` breaks `Combobox.tsx` + 3 hospitality sites). Derive during render or set state in handlers.
- **A shared Heading/CSS primitive's `line-height` change flips ±1px baselines elsewhere** — expect 18+ failures; regenerate after landing; merging with visual red cascades onto later PRs.
