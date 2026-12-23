# SegmentedControl

A pill of two to five exclusive options that switch a view or a setting in place.

## When to use

A small set of mutually exclusive options that are always visible (Day or Week, Table or List). Switching content panels: Tabs. Many options: [Select](Select.md). An on or off setting: [Toggle](Toggle.md). See the [decision tree](../decision-tree/index.md).

## Content

Each `label` is one short word or two, parallel across segments. When a label is shortened to fit, set `ariaLabel` to the full wording and keep the visible label inside it (WCAG 2.5.3). See [component text](../content/component-text.md).

## States

Default, hover, focus, selected (a sliding indicator), per-segment `disabled`. Always controlled: `value` and `onChange` are required. When many segments overflow, the track scrolls horizontally. Pass `wrap` to stack the segments instead when they cannot fit on one row, so every option stays visible in a narrow column.

## Accessibility

- The inner track is `role="radiogroup"` and each segment a `role="radio"` button with `aria-checked`. Pass `aria-label` or `aria-labelledby` on the control; it is routed to the radiogroup.
- Keyboard (from JSDoc): arrow keys move to and select the next or previous segment, wrapping; Home and End select the first or last; the control is one tab stop (roving tabindex).
- If `value` matches no segment, the first enabled segment becomes the tab stop.
- A disabled segment has `aria-disabled` and ignores clicks.
- Reduced motion: the indicator layout animation is off under reduced motion.
- Touch: the `sm` size gets a 44px minimum block size under `(pointer: coarse), (max-width: 1024px)` (`SegmentedControl.touch-target.test.ts`).

## Consistency

Sizes `sm` and `md`. Use the same size as neighbouring controls in a row (ADR-054). Keep the labels' order stable.

## Do and don't

| Do                                                                                       | Don't                                  |
| ---------------------------------------------------------------------------------------- | -------------------------------------- |
| `<SegmentedControl aria-label="View" segments={segs} value={view} onChange={setView} />` | Six or more segments                   |
| `<SegmentedControl wrap … />` when a narrow card cannot fit the labels                   | A scrolling track that hides an option |
| `{ id: "wk", label: "Wk", ariaLabel: "Week" }`                                           | A shortened label with no `ariaLabel`  |

## Gaps

- No hint or error slot, so it cannot show a validation message by itself.
- Nothing requires a group name; without `aria-label` the radiogroup is unnamed.
