# Progress

A bar for work with a known end, and a Spinner for work with an unknown end. Both are exported from `Progress/Progress.tsx`.

## When to use

`Progress` with a `value` for an upload, an import or a multi-step job where you know the percentage. Omit `value` for a looping bar. `Spinner` for a short wait on one control or region with no measurable end. A measured level that is not a task ("capacity 80%"): [Meter](Meter.md). Page-shaped loading: [Skeleton](Skeleton.md). See [ADR-057](../../../../docs/adr/ADR-057-loading-success-and-failure-have-one-pattern-each.md) for which pattern fits which load.

## Content

`label` names the work ("Uploading menu"), not the state. `showValue` adds the rounded percentage beside it. A Spinner with a `label` shows the text; without one it uses the locale's "Loading" as its accessible name only ([component text](../content/component-text.md)).

## States

Determinate (`value` 0-100, clamped) and indeterminate (no `value`). Sizes `sm`, `md`, `lg`. Hover, focus, disabled, error and empty do not apply; show failure with an [Alert](Alert.md), not a red bar.

## Accessibility

- Progress renders `role="progressbar"` with `aria-valuemin` 0, `aria-valuemax` 100 and `aria-valuenow` only when determinate. Its name is `aria-label` or `label`.
- Spinner renders `role="status"` with `aria-live="polite"` and `aria-label`; the ring is `aria-hidden`.
- Progress does not announce value changes; a screen reader reads the value only when the bar is focused or browsed. Announce completion yourself (a status message or toast).
- Reduced motion: the determinate fill follows the motion preset; the indeterminate bar and the Spinner trace stop through a `prefers-reduced-motion` CSS rule.
- Keyboard and touch target: none, neither is interactive.

## Consistency

Size names match [Meter](Meter.md) where they overlap (`sm`, `md`). Pass a number, not a string percent. Do not stack a Spinner and a Progress for the same job. A loading control uses Button `isLoading`, not a Spinner beside the Button.

## Do and don't

| Do                                                        | Don't                                          |
| --------------------------------------------------------- | ---------------------------------------------- |
| `<Progress value={65} label="Uploading menu" showValue>`  | Animate a fake percentage to look busy         |
| `<Progress label="Processing" />` when the end is unknown | Use Progress for a level such as stock or fill |
| Announce completion in a status message                   | Rely on the bar alone to say the job finished  |

## Gaps

- Value changes are not announced; only the initial focus read exposes the percentage.
- The Spinner SVG gradient uses a fixed id (`rialto-trace-gradient`), so two Spinners share one definition. Harmless today; fragile if the gradient ever varies per instance.
