# HoverCard

A rich preview that opens when the pointer rests on a trigger or the trigger takes focus.

## When to use

A preview of something the trigger already links to: a guest's profile, a booking's details. Anything touch users must reach: [Popover](Popover.md). A short label: [Tooltip](Tooltip.md). See the [decision tree](../decision-tree/index.md).

## Content

Images, metadata and links are fine. The card is a preview: the trigger must link to the full detail. Do not put the only way to act in it.

## States

Hidden by default. It opens after `openDelay` (default 400 ms) on hover or focus and closes after `closeDelay` (default 200 ms) once the pointer and focus leave; it stays open while the pointer is over the card. `placement` picks the side, and the card shifts to stay inside the viewport. Disabled, loading, error and empty belong to the content.

## Accessibility

- The card is `role="dialog"` with a built-in "Preview" label.
- Tab to the trigger opens it; Escape closes it; focus stays on the trigger and does not move into the card.
- A trigger that is not focusable (`span`, `p`, Text) gets `tabIndex=0`; native buttons and links, and an explicit `tabIndex`, are left alone.
- Touch has no hover, so a touch user may never see the card.
- Reduced motion follows the motion preset.
- Touch target: the trigger owns it.

## Consistency

Use the default delays. One HoverCard per trigger. Put the trigger on a link or button so the same content is reachable by tapping through.

## Do and don't

| Do                                                              | Don't                           |
| --------------------------------------------------------------- | ------------------------------- |
| `<HoverCard content={<GuestPreview />}><a>Name</a></HoverCard>` | Hide required information in it |
| Link the trigger to the full detail                             | Put form controls in the card   |

## Gaps

- Content in the card cannot be reached by keyboard: focus stays on the trigger.
- No touch way to open it.
