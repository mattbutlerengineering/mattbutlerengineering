# Stat

One headline number with a label and an optional change since last time.

## When to use

A single figure a manager reads at a glance: covers tonight, no-show rate, average spend. Several rows of figures: [DataTable](DataTable.md) or `Table`. A level inside a range: [Meter](Meter.md). A task finishing: [Progress](Progress.md). See the [decision tree](../decision-tree/index.md).

## Content

`label` is a short noun phrase: "Covers tonight" ([component text](../content/component-text.md)). `value` is the figure already formatted, in the venue's locale and units. `delta` is a short signed change such as "+12" or "-3.1%"; say the period in the label or nearby, since the component does not.

## States

Default only. There is no loading, error or empty state: the caller shows a [Skeleton](Skeleton.md) or a dash while data loads. `size` is `sm`, `md` (default) or `lg`. `trend` is `up`, `down` or `neutral`; `neutral` hides the arrow.

## Accessibility

- The root is `role="group"` named by `label`, so the label is read once as the group name and again as text.
- The trend arrow is `aria-hidden`; the `delta` text carries the change.
- Direction is shown by arrow and by colour, so colour is not the only cue. Whether up is good or bad is not shown: put that in the `delta` text or the label.
- Not interactive: no focus stop or keyboard map.
- Reduced motion, touch target: none.
- Announcements: silent by default so static dashboard cards stay quiet; pass `announce` to set `aria-live="polite"` and `aria-atomic="true"` on the group so changing values and deltas are announced.

## Consistency

- Use one `size` across a row of Stats.
- `trend` colour follows the up and down tokens, not good and bad: a rising no-show rate still shows `up`. Do not read the colour as a verdict.
- Do not nest Stats inside a [Card](Card.md) title; place them in the card body.

## Do and don't

| Do                                       | Don't                                |
| ---------------------------------------- | ------------------------------------ |
| `delta="-3.1%"` with `trend="down"`      | Set `trend` without a `delta`        |
| Format `value` for the locale first      | Pass raw numbers like `0.03142`      |
| Name the period: "No-shows, last 7 days" | Leave the comparison period unstated |
| Show a dash while data loads             | Show `0` before the data arrives     |

## Gaps

- No loading or error state.
- Colour does not say whether a change is good or bad.
