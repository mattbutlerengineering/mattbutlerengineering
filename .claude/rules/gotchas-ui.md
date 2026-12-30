---
paths:
  - "apps/**/*.{tsx,css}"
  - "packages/rialto/**"
  - "packages/hospitality-sidenav/**"
---

# Known gotchas: UI code

Path-scoped sibling of [gotchas.md](./gotchas.md).

- **Rialto components should not call `setState` inside a `useEffect` body** — render loop. `react-hooks/set-state-in-effect` is only `warn` (advisory: pre-commit and CI pass; `error` breaks `Combobox.tsx` + 3 hospitality sites). Derive during render or set state in handlers.
- **A shared Heading/CSS primitive's `line-height` change flips ±1px baselines elsewhere** — expect 18+ failures; read the PR diff comment, because merging approves the new baseline.
- **A booking-widget step's own error field can go unrendered on a sibling step** — `useBookingFlow`'s reducer sets `data.*Error`/`data.*Loading` pairs per concern (`holdError`, `slotsError`, `confirmError`, ...), but nothing enforces that every step component on screen while that field is non-null renders it. Before adding a `*Error` field, grep every step component `BookingWidget.tsx` can render in that FSM `state` and confirm each takes an `error` prop and renders an `Alert`, as `TimeSlotPicker` and `TableChoiceStep` do (#14900). No check: judgment.
- **A `render*()` helper that can return `null` must not be a branch's only content**: the screen goes blank. Add a fallback such as `renderEmpty()` (#15156), unless showing nothing is intended. No check: judgment.
