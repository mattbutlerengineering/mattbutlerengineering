# Tooltip

Short extra text for a control, shown on hover or keyboard focus.

## When to use

A name for an icon-only control, or a one-line hint on an enabled control. Anything the user must read to proceed belongs on the screen, not in a Tooltip. A reason a control is disabled: [DisabledTooltip](DisabledTooltip.md). Interactive content: Popover. A rich preview: HoverCard. See the [decision tree](../decision-tree/index.md).

## Content

Plain text, a few words, no full stops, no links or buttons. Do not repeat the visible label ([component text](../content/component-text.md)).

## States

Hidden by default; shown after `delay` (default 400 ms) on hover, and on focus when `showOnFocus` is true (default). It hides at once on mouse leave, blur or Escape. `placement` `top` (default), `bottom`, `left`, `right`; it shifts to stay inside the viewport. Disabled, loading, error and empty do not apply.

## Accessibility

- The bubble is `role="tooltip"`. While the bubble is open the trigger gets `aria-describedby` pointing at it, merged with any id you already set.
- Keyboard: Tab to the trigger shows it, Escape hides it, and focus stays on the trigger.
- A tooltip is a description, not a name: an icon-only control still needs its own `aria-label`.
- Touch has no hover: do not hide required information here. Show on focus does not help touch users.
- Reduced motion follows the motion preset.
- Touch target: none; the trigger owns it.

## Consistency

Use the default `delay` unless a screen has a dense toolbar. One Tooltip per trigger. Do not wrap a non-focusable element; put it on a button, link or input.

## Do and don't

| Do                                                                   | Don't                                  |
| -------------------------------------------------------------------- | -------------------------------------- |
| `<Tooltip content="Copy"><IconButton aria-label="Copy" /></Tooltip>` | Put the only instructions in a Tooltip |
| Keep it to a few words                                               | Add a link or a button inside it       |

## Gaps

- No way to open it on touch (long press); touch users never see it.
