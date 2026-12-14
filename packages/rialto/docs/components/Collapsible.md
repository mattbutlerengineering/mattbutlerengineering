# Collapsible

One section that opens and closes to show or hide extra detail.

## When to use

Optional detail on one item: advanced booking options, a long note, a policy. Several sections where opening one should close the others: [Accordion](Accordion.md). Content a guest must see to act: show it, do not hide it. A small hint: [Tooltip](Tooltip.md). Content that needs a decision on its own: [Dialog](Dialog.md) or [Drawer](Drawer.md). See the [decision tree](../decision-tree/index.md).

## Content

`trigger` is a short noun phrase that names what is hidden: "Dietary notes", not "Click to expand". Do not change it when it opens; the chevron and state carry that ([component text](../content/component-text.md)). Content stays secondary: nothing a staff member must read to finish the task.

## States

Closed (default), open, hover, focus and disabled. Use `defaultOpen` to start open (uncontrolled), or `open` with `onOpenChange` to control it. A disabled trigger ignores clicks. Loading, error and empty belong to the content.

## Accessibility

- The trigger is a `button` with `aria-expanded`; when open it has `aria-controls` pointing at the content.
- The content is `role="region"` named by the trigger via `aria-labelledby`, and is only in the page while open.
- Set `headingTag` (`h2` to `h6`) to wrap the trigger in a heading, so the section shows in the page outline. Pick the level that fits the page.
- Keyboard: Enter or Space opens and closes. The trigger is one tab stop; focus stays on it.
- Disabled sets `aria-disabled` and keeps the button focusable, so it is still found by screen readers.
- The chevron is `aria-hidden`; the open state is carried by `aria-expanded`, so colour is not the only cue.
- Reduced motion: the spring on the chevron and height is dropped and the content fades without layout motion.
- Touch target: the whole trigger row is the button.
- Announcements: none beyond the expanded state.

## Consistency

- Chevron on the right, rotating 180 degrees when open.
- Use [Accordion](Accordion.md) for more than one related section instead of stacking Collapsibles.
- Do not nest a Collapsible inside a Collapsible; flatten the content.

## Do and don't

| Do                                      | Don't                                 |
| --------------------------------------- | ------------------------------------- |
| `trigger="Dietary notes"`               | `trigger="Click here"`                |
| `headingTag="h3"` where it is a section | Leave it a bare button in a long page |
| Keep the label the same open and closed | Swap "Show more" and "Show less"      |
| Put optional detail inside              | Hide the one thing a guest must read  |

## Gaps

- Content is unmounted when closed, so its state is lost; form fields inside reset on close.
- No built-in way to expand all sections on a page.
